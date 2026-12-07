"""Trips: where the driving data actually comes from.

The audit's sharpest finding was that the figures on the home health card came
from nowhere — there was no trip capture, no trip cards and no opt-in screen,
and the numbers kept showing after driving insights were switched off. This
router is the source: a trip list, a trip card, the weekly summary the home
card reads, an opt-in endpoint, and a deterministic drive simulator so a judge
can show the same thing twice.

Consent is enforced on every read, not asserted. With
`driving_insights_consent` false the list, the card and the summary return no
figures at all — not zeroes, not stale values, nothing.
"""
from __future__ import annotations

import random
import uuid
from datetime import date, datetime, time, timedelta, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import delete, desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_owner
from app.db.session import get_session
from app.models.ai import OwnerTwin
from app.models.engine import PushToken, Trip
from app.models.owner import Customer, OwnerAccount
from app.models.vehicle import Vehicle
from app.services import consent as consent_service
from app.services.clock import now as clock_now, today as clock_today
from app.services.decisions import log_decision

router = APIRouter(prefix="/api/v1/trips", tags=["trips"])

CONSENT_OFF_MESSAGE = (
    "Driving insights are off, so we are not holding or showing how you drive. "
    "Turn them on in Preferences and we will start again from today."
)

Profile = Literal["highway", "city_stop_go", "rough_road", "mixed"]

#: Each profile: trips per day, km range, highway-ratio range, the share of the
#: drive spent crawling, the rough-road score range, hard-braking range, and
#: the place names the cards show.
PROFILES: dict[str, dict] = {
    "highway": {
        "trips_per_day": 2,
        "km": (40.0, 85.0),
        "highway_ratio": (0.80, 0.95),
        "slow_share": (0.02, 0.08),
        "rough": (0.02, 0.10),
        "braking": (0, 2),
        "speed_kmh": (72.0, 88.0),
        "labels": [
            ("Home", "Gurugram Cyber Hub"),
            ("Gurugram Cyber Hub", "Home"),
            ("Home", "Jaipur Expressway toll"),
            ("Manesar plant", "Home"),
        ],
        "traffic_intensity": "low",
    },
    "city_stop_go": {
        "trips_per_day": 4,
        "km": (4.0, 14.0),
        "highway_ratio": (0.03, 0.15),
        "slow_share": (0.45, 0.70),
        "rough": (0.10, 0.25),
        "braking": (5, 14),
        "speed_kmh": (14.0, 22.0),
        "labels": [
            ("Home", "Office"),
            ("Office", "Market"),
            ("Market", "School"),
            ("School", "Home"),
            ("Home", "Metro station"),
        ],
        "traffic_intensity": "high",
    },
    "rough_road": {
        "trips_per_day": 2,
        "km": (10.0, 30.0),
        "highway_ratio": (0.18, 0.38),
        "slow_share": (0.18, 0.32),
        "rough": (0.60, 0.90),
        "braking": (3, 9),
        "speed_kmh": (26.0, 40.0),
        "labels": [
            ("Home", "Site access road"),
            ("Site access road", "Village road junction"),
            ("Village road junction", "Home"),
            ("Home", "Unpaved bypass"),
        ],
        "traffic_intensity": "medium",
    },
    "mixed": {
        "trips_per_day": 2,
        "km": (8.0, 32.0),
        "highway_ratio": (0.35, 0.60),
        "slow_share": (0.15, 0.30),
        "rough": (0.10, 0.30),
        "braking": (2, 6),
        "speed_kmh": (32.0, 52.0),
        "labels": [
            ("Home", "Office"),
            ("Office", "Ring Road"),
            ("Ring Road", "Home"),
            ("Home", "Airport"),
        ],
        "traffic_intensity": "medium",
    },
}

MAX_SIMULATION_DAYS = 90


class SimulateRequest(BaseModel):
    profile: Profile = "mixed"
    days: int = Field(default=7, ge=1, le=MAX_SIMULATION_DAYS)


class ConsentRequest(BaseModel):
    granted: bool


class PushTokenRequest(BaseModel):
    token: str = Field(min_length=8, max_length=255)
    platform: str = Field(default="android", max_length=20)


# ----------------------------------------------------------------- helpers


async def _customer_for(db: AsyncSession, owner: OwnerAccount) -> Customer:
    customer = (
        await db.execute(
            select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
        )
    ).scalar_one_or_none()
    if customer is None:
        raise HTTPException(status_code=404, detail="Customer profile not found")
    return customer


async def _primary_vehicle(db: AsyncSession, customer: Customer) -> Vehicle:
    vehicles = list(
        (
            await db.execute(select(Vehicle).where(Vehicle.customer_id == customer.id))
        ).scalars()
    )
    if not vehicles:
        raise HTTPException(status_code=404, detail="No vehicle on this account")
    vehicles.sort(key=lambda v: v.delivery_date or date(2000, 1, 1), reverse=True)
    return vehicles[0]


def _consent_off(extra: dict | None = None) -> dict:
    payload = {"consent": False, "message": CONSENT_OFF_MESSAGE}
    if extra:
        payload.update(extra)
    return payload


def _road_mix(highway_ratio: float, rough: float) -> dict:
    highway = round(max(0.0, min(1.0, highway_ratio)) * 100)
    return {
        "highway_pct": highway,
        "city_pct": 100 - highway,
        "rough_pct": round(max(0.0, min(1.0, rough)) * 100),
    }


def _trip_card(trip: Trip) -> dict:
    return {
        "id": str(trip.id),
        "vehicle_id": str(trip.vehicle_id),
        "started_at": trip.started_at.isoformat() if trip.started_at else None,
        "ended_at": trip.ended_at.isoformat() if trip.ended_at else None,
        "distance_km": round(trip.distance_km or 0.0, 1),
        "duration_min": trip.duration_min,
        "slow_traffic_min": trip.slow_traffic_min,
        "road_mix": _road_mix(trip.highway_ratio or 0.0, trip.rough_score or 0.0),
        "highway_ratio": round(trip.highway_ratio or 0.0, 3),
        "rough_score": round(trip.rough_score or 0.0, 3),
        "hard_braking_events": trip.hard_braking_events,
        "start_label": trip.start_label,
        "end_label": trip.end_label,
        "polyline": trip.polyline,
        "source": trip.source,
    }


def _rng(customer_id: uuid.UUID, day: date, profile: str, index: int) -> random.Random:
    """Seeded from the owner, the day, the profile and the trip number.

    Never `random.random()` — the same owner and the same day must produce the
    same week every time, or the demo cannot be shown twice.
    """
    return random.Random(f"{customer_id}:{day.isoformat()}:{profile}:{index}")


def _polyline(rng: random.Random, lat: float, lng: float, points: int) -> str:
    """A cheap map line: "lat,lng;lat,lng;…" walking away from the start point."""
    coords = []
    cur_lat, cur_lng = lat, lng
    for _ in range(points):
        cur_lat += rng.uniform(-0.006, 0.010)
        cur_lng += rng.uniform(-0.006, 0.010)
        coords.append(f"{cur_lat:.5f},{cur_lng:.5f}")
    return ";".join(coords)


# ------------------------------------------------------------- trip reads


@router.get("/")
async def list_trips(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
    limit: int = Query(default=50, ge=1, le=200),
) -> dict:
    """Newest first. Nothing at all when driving insights are off."""
    customer = await _customer_for(db, owner)
    if not customer.driving_insights_consent:
        return _consent_off({"trips": [], "count": 0})

    rows = list(
        (
            await db.execute(
                select(Trip)
                .where(Trip.customer_id == customer.id)
                .order_by(desc(Trip.started_at))
                .limit(limit)
            )
        ).scalars()
    )
    return {
        "consent": True,
        "trips": [_trip_card(t) for t in rows],
        "count": len(rows),
    }


@router.get("/summary")
async def trip_summary(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
    days: int = Query(default=7, ge=1, le=90),
) -> dict:
    """The figures the home health card reads. Nothing without consent."""
    customer = await _customer_for(db, owner)
    if not customer.driving_insights_consent:
        return _consent_off({"days": days})

    end = await clock_now(db, customer.tenant_id)
    start = end - timedelta(days=days)
    rows = list(
        (
            await db.execute(
                select(Trip).where(
                    Trip.customer_id == customer.id,
                    Trip.started_at >= start,
                )
            )
        ).scalars()
    )

    if not rows:
        return {
            "consent": True,
            "days": days,
            "from": start.date().isoformat(),
            "to": end.date().isoformat(),
            "trip_count": 0,
            "total_km": 0.0,
            "avg_daily_km": 0.0,
            "driving_minutes": 0,
            "slow_traffic_min": 0,
            "hard_braking_events": 0,
            "road_mix": {"highway_pct": 0, "city_pct": 0, "rough_pct": 0},
            "traffic_intensity": None,
            "message": "No drives recorded yet in this window.",
        }

    total_km = sum(t.distance_km or 0.0 for t in rows)
    minutes = sum(t.duration_min or 0 for t in rows)
    slow = sum(t.slow_traffic_min or 0 for t in rows)
    braking = sum(t.hard_braking_events or 0 for t in rows)
    weight = total_km or 1.0
    highway = sum((t.highway_ratio or 0.0) * (t.distance_km or 0.0) for t in rows) / weight
    rough = sum((t.rough_score or 0.0) * (t.distance_km or 0.0) for t in rows) / weight
    slow_share = (slow / minutes) if minutes else 0.0

    return {
        "consent": True,
        "days": days,
        "from": start.date().isoformat(),
        "to": end.date().isoformat(),
        "trip_count": len(rows),
        "total_km": round(total_km, 1),
        "avg_daily_km": round(total_km / days, 1),
        "driving_minutes": minutes,
        "slow_traffic_min": slow,
        "hard_braking_events": braking,
        "road_mix": _road_mix(highway, rough),
        "traffic_intensity": (
            "high" if slow_share >= 0.40 else "medium" if slow_share >= 0.15 else "low"
        ),
        "longest_trip_km": round(max(t.distance_km or 0.0 for t in rows), 1),
    }


@router.get("/{trip_id}")
async def trip_detail(
    trip_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """One trip card, with the polyline for the map."""
    customer = await _customer_for(db, owner)
    if not customer.driving_insights_consent:
        return _consent_off({"trip": None})

    trip = await db.get(Trip, trip_id)
    if trip is None or trip.customer_id != customer.id:
        raise HTTPException(status_code=404, detail="Trip not found")
    return {"consent": True, "trip": _trip_card(trip)}


# --------------------------------------------------------------- simulate


@router.post("/simulate")
async def simulate_trips(
    body: SimulateRequest,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The demo drive simulator: a deterministic week of drives, fed to the twin.

    The seed is the customer id plus the day plus the profile, so Owner A's
    highway week and Owner B's stop-and-go week are reproducible — which is how
    a judge shows one moving the service date out and the other pulling the
    brake check in.
    """
    customer = await _customer_for(db, owner)
    if not customer.driving_insights_consent:
        raise HTTPException(
            status_code=403,
            detail=(
                "Driving insights are off. Turn them on in Preferences (or POST "
                "/api/v1/trips/consent) before simulating drives."
            ),
        )

    vehicle = await _primary_vehicle(db, customer)
    spec = PROFILES[body.profile]
    days = body.days

    today = await clock_today(db, customer.tenant_id)
    window_start = today - timedelta(days=days - 1)
    window_start_dt = datetime.combine(window_start, time.min, tzinfo=timezone.utc)

    # Re-running the same simulation replaces its own window rather than
    # stacking a second week on top of the first.
    replaced = len(
        list(
            (
                await db.execute(
                    select(Trip.id).where(
                        Trip.customer_id == customer.id,
                        Trip.source == "simulated",
                        Trip.started_at >= window_start_dt,
                    )
                )
            ).scalars()
        )
    )
    await db.execute(
        delete(Trip).where(
            Trip.customer_id == customer.id,
            Trip.source == "simulated",
            Trip.started_at >= window_start_dt,
        )
    )

    base_lat = customer.latitude if customer.latitude is not None else 28.6139
    base_lng = customer.longitude if customer.longitude is not None else 77.2090

    created: list[Trip] = []
    per_day: list[dict] = []

    for offset in range(days):
        day = window_start + timedelta(days=offset)
        day_km = 0.0
        day_minutes = 0
        for index in range(spec["trips_per_day"]):
            rng = _rng(customer.id, day, body.profile, index)
            distance = round(rng.uniform(*spec["km"]), 1)
            speed = rng.uniform(*spec["speed_kmh"])
            duration = max(4, int(round(distance / speed * 60)))
            slow = int(round(duration * rng.uniform(*spec["slow_share"])))
            highway_ratio = round(rng.uniform(*spec["highway_ratio"]), 3)
            rough = round(rng.uniform(*spec["rough"]), 3)
            braking = rng.randint(*spec["braking"])
            start_label, end_label = spec["labels"][index % len(spec["labels"])]
            start_hour = (7 + index * 4 + rng.randint(0, 1)) % 24
            started = datetime.combine(
                day, time(hour=start_hour, minute=rng.randint(0, 59)), tzinfo=timezone.utc
            )

            trip = Trip(
                tenant_id=customer.tenant_id,
                customer_id=customer.id,
                vehicle_id=vehicle.id,
                started_at=started,
                ended_at=started + timedelta(minutes=duration),
                distance_km=distance,
                duration_min=duration,
                slow_traffic_min=slow,
                highway_ratio=highway_ratio,
                rough_score=rough,
                hard_braking_events=braking,
                start_label=start_label,
                end_label=end_label,
                polyline=_polyline(rng, base_lat, base_lng, 8),
                source="simulated",
            )
            db.add(trip)
            created.append(trip)
            day_km += distance
            day_minutes += duration
        per_day.append(
            {
                "date": day.isoformat(),
                "km": round(day_km, 1),
                "driving_minutes": day_minutes,
                "trips": spec["trips_per_day"],
            }
        )

    await db.flush()

    # ---- feed the twin
    total_km = sum(t.distance_km for t in created)
    total_minutes = sum(t.duration_min for t in created)
    total_slow = sum(t.slow_traffic_min for t in created)
    weight = total_km or 1.0
    highway_ratio = sum(t.highway_ratio * t.distance_km for t in created) / weight
    rough_exposure = sum(t.rough_score * t.distance_km for t in created) / weight
    slow_share = (total_slow / total_minutes) if total_minutes else 0.0

    twin = (
        await db.execute(select(OwnerTwin).where(OwnerTwin.customer_id == customer.id))
    ).scalar_one_or_none()
    if twin is None:
        twin = OwnerTwin(tenant_id=customer.tenant_id, customer_id=customer.id)
        db.add(twin)
        await db.flush()

    before = {
        "avg_daily_km": twin.avg_daily_km,
        "highway_ratio": twin.highway_ratio,
        "city_ratio": twin.city_ratio,
        "rough_road_exposure": twin.rough_road_exposure,
        "traffic_intensity": twin.traffic_intensity,
        "estimated_odometer_km": twin.estimated_odometer_km,
        "next_service_due_date": (
            twin.next_service_due_date.isoformat() if twin.next_service_due_date else None
        ),
        "next_service_due_km": twin.next_service_due_km,
        "service_trigger": twin.service_trigger,
    }

    # The odometer baseline is remembered, so re-running the simulator lands on
    # the same reading instead of drifting up every call.
    extended = dict(twin.extended_json or {})
    baseline = extended.get("odometer_baseline_km")
    if baseline is None:
        if twin.estimated_odometer_km is not None:
            baseline = int(twin.estimated_odometer_km)
        else:
            delivered = vehicle.delivery_date or today
            elapsed = max(0, (today - delivered).days)
            baseline = int(
                (vehicle.odometer_at_delivery or 0)
                + elapsed * (vehicle.estimated_daily_km or 20.0)
            )
        extended["odometer_baseline_km"] = baseline

    twin.avg_daily_km = round(total_km / days, 1)
    twin.highway_ratio = round(highway_ratio, 3)
    twin.city_ratio = round(1.0 - highway_ratio, 3)
    twin.rough_road_exposure = round(rough_exposure, 3)
    twin.traffic_intensity = (
        "high" if slow_share >= 0.40 else "medium" if slow_share >= 0.15 else "low"
    )
    twin.estimated_odometer_km = int(baseline + round(total_km))
    # Remembered so withdrawing consent can take these kilometres back out
    # again. Deleting the drives but keeping their distance is the kind of
    # half-deletion a privacy screen should never do.
    extended["simulated_km"] = round(total_km, 1)
    twin.odometer_updated_at = await clock_now(db, customer.tenant_id)
    extended["last_trip_simulation"] = {
        "profile": body.profile,
        "days": days,
        "total_km": round(total_km, 1),
    }
    twin.extended_json = extended

    after = {
        "avg_daily_km": twin.avg_daily_km,
        "highway_ratio": twin.highway_ratio,
        "city_ratio": twin.city_ratio,
        "rough_road_exposure": twin.rough_road_exposure,
        "traffic_intensity": twin.traffic_intensity,
        "estimated_odometer_km": twin.estimated_odometer_km,
        "next_service_due_date": before["next_service_due_date"],
        "next_service_due_km": before["next_service_due_km"],
        "service_trigger": before["service_trigger"],
    }

    decision = await log_decision(
        db,
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        decision="act",
        rule_ids=["consent.granted"],
        summary=(
            f"Recorded {len(created)} drives over {days} days on the "
            f"{body.profile.replace('_', ' ')} profile and updated how you drive."
        ),
        facts={
            "profile": body.profile,
            "days": days,
            "trips": len(created),
            "total_km": round(total_km, 1),
            "avg_daily_km": twin.avg_daily_km,
            "highway_ratio": twin.highway_ratio,
            "rough_road_exposure": twin.rough_road_exposure,
            "traffic_intensity": twin.traffic_intensity,
        },
    )

    # Recompute the service date from the new driving before anything is read
    # back. A highway week must visibly pull the next service earlier, and a
    # stop-and-go week must pull the brake check in — that is the whole point
    # of the simulator, and leaving the stored twin stale hides it.
    try:
        from app.services.owner_twin import refresh_twin

        await refresh_twin(db, customer_id=customer.id)
        await db.refresh(twin)
        after = {
            "avg_daily_km": twin.avg_daily_km,
            "highway_ratio": twin.highway_ratio,
            "city_ratio": twin.city_ratio,
            "rough_road_exposure": twin.rough_road_exposure,
            "traffic_intensity": twin.traffic_intensity,
            "estimated_odometer_km": twin.estimated_odometer_km,
            "next_service_due_date": (
                twin.next_service_due_date.isoformat() if twin.next_service_due_date else None
            ),
            "next_service_due_km": twin.next_service_due_km,
            "service_trigger": twin.service_trigger,
        }
    except Exception:
        # A twin that will not rebuild must not lose the drives we just stored.
        pass

    await db.commit()

    return {
        "profile": body.profile,
        "days": days,
        "trips_created": len(created),
        "trips_replaced": replaced,
        "total_km": round(total_km, 1),
        "avg_daily_km": round(total_km / days, 1),
        "per_day": per_day,
        "twin_before": before,
        "twin_after": after,
        "decision_id": str(decision.id),
        "note": (
            "Deterministic: the same owner, profile and day always produce the same "
            "drives. The service agent reads the twin, so recomputing the twin's "
            "service date will now move with this week's driving."
        ),
    }


# ----------------------------------------------------- opt-in / push token


@router.post("/consent")
async def set_driving_consent(
    body: ConsentRequest,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The opt-in screen. A withdrawal purges the trips and the twin's figures."""
    customer = await _customer_for(db, owner)

    row = await consent_service.record(
        db,
        customer=customer,
        purpose="driving_insights",
        granted=body.granted,
        source="trips_opt_in",
    )

    purged: dict | None = None
    if not body.granted:
        trips = await consent_service.purge_usage_data(db, customer_id=customer.id)
        purged = {"trips_deleted": trips, "twin_usage_cleared": True}

    await db.commit()

    return {
        "consent": bool(customer.driving_insights_consent),
        "purpose": "driving_insights",
        "ledger_entry_id": str(row.id),
        "notice_version": row.notice_version,
        "purged": purged,
        "message": (
            "Thanks — we will summarise your drives on the phone and only send the "
            "summary. Raw location never leaves your device."
            if body.granted
            else CONSENT_OFF_MESSAGE
        ),
    }


@router.post("/push-token")
async def register_push_token(
    body: PushTokenRequest,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Register an Expo push token. Idempotent on the token itself."""
    customer = await _customer_for(db, owner)

    existing = (
        await db.execute(select(PushToken).where(PushToken.token == body.token))
    ).scalar_one_or_none()

    if existing is not None:
        created = False
        existing.customer_id = customer.id
        existing.platform = body.platform
        row = existing
    else:
        created = True
        row = PushToken(
            customer_id=customer.id, token=body.token, platform=body.platform
        )
        db.add(row)

    await db.commit()
    return {
        "id": str(row.id),
        "token": row.token,
        "platform": row.platform,
        "created": created,
        "push_consent": bool(customer.consent_push),
    }
