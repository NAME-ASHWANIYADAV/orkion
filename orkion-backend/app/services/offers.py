"""Accessory offers: dealer-editable rules in, ONE live offer out.

The audit found three things wrong with offers. The fit rules lived in a Python
list, so no dealer could see or change them. The screen promised "at most three
at a time" while the spec says exactly one. And accepting an offer changed
nothing a test could see.

This module fixes all three. Rules are rows in `offer_rules`, editable from the
console. `refresh_offers` keeps at most ONE live offer per owner, behind the
policy gate, with a reason row for the allow and for every silence. Accepting
either adds a fitting line to the visit the owner already has booked, or mints a
mock payment link — both observable.

One hard rule, from the spec: offers are matched on WHERE and WHEN the car is
driven (road mix, season, forecast) and never on HOW it is driven. Hard braking
and speed belong to safety coaching; selling against them would be using a
driver's own mistakes as a sales lead.
"""
from __future__ import annotations

import uuid
from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai import OwnerTwin
from app.models.engine import Offer, OfferRule, TenantSetting, WeatherOutlook
from app.models.owner import Customer
from app.models.service import Appointment, AppointmentStatus
from app.models.vehicle import Vehicle
from app.services.clock import now as clock_now
from app.services.decisions import log_decision
from app.services.policy import evaluate

# ── seasons ───────────────────────────────────────────────────────────────────

SEASON_CALENDAR_KEY = "season_calendar"

# Months per season for an Indian metro. A dealer can override the whole map in
# `tenant_settings` under `season_calendar`, which is how a coastal store moves
# the monsoon a month earlier than an inland one.
DEFAULT_SEASON_CALENDAR: dict[str, list[int]] = {
    "monsoon": [6, 7, 8, 9],
    "heat": [3, 4, 5],
    "winter": [11, 12, 1],
}

# Matching thresholds, so the numbers are in one place and not buried in lambdas.
ROUGH_ROAD_MIN = 0.30
HIGHWAY_MIN = 0.55
HIGHWAY_LUGGAGE_MIN = 0.70
CITY_HIGHWAY_MAX = 0.40
RAIN_DAYS_MIN = 3
HOT_DAY_C = 38.0


class _SafeFacts(dict):
    """A reason template is dealer-written, so it may name a fact we lack."""

    def __missing__(self, key: str) -> str:  # pragma: no cover - defensive
        return "—"


# ── the rules the spec names ──────────────────────────────────────────────────

# Keyed by signal, exactly as the spec lists them. `seed_rules` writes these as
# editable rows; after the first seed the dealer's own wording wins, because the
# seed only ever inserts what is missing.
SEED_RULES: list[dict] = [
    # rough roads
    {
        "rule_code": "rough_underbody",
        "signal": "rough_roads",
        "accessory_name": "Underbody protection",
        "accessory_sku": "ACC-UND-01",
        "price": 6499,
        "priority": 80,
        "reason_template": (
            "About {rough_pct}% of your driving is on rough stretches, so the "
            "underbody takes more hits than usual."
        ),
    },
    {
        "rule_code": "rough_mats",
        "signal": "rough_roads",
        "accessory_name": "Heavy-duty floor mats",
        "accessory_sku": "ACC-MAT-HD",
        "price": 2999,
        "priority": 60,
        "reason_template": (
            "About {rough_pct}% of your routes are rough, which means more grit "
            "and dust carried into the cabin than standard mats hold."
        ),
    },
    # highway
    {
        "rule_code": "highway_tyres",
        "signal": "highway",
        "accessory_name": "Cruise-friendly tyres",
        "accessory_sku": "ACC-TYR-HW",
        "price": 23999,
        "priority": 75,
        "reason_template": (
            "Around {highway_pct}% of your distance is highway running, where a "
            "quieter, higher-speed-rated tyre makes the long drives easier."
        ),
    },
    {
        "rule_code": "highway_kit",
        "signal": "highway",
        "accessory_name": "Highway emergency kit",
        "accessory_sku": "ACC-KIT-HW",
        "price": 3299,
        "priority": 65,
        "reason_template": (
            "Around {highway_pct}% of your driving is on highways, often far from "
            "a workshop, so a kit in the boot is worth having."
        ),
    },
    # highway with luggage
    {
        "rule_code": "highway_roof_carrier",
        "signal": "highway_luggage",
        "accessory_name": "Roof carrier",
        "accessory_sku": "ACC-ROOF-01",
        "price": 7999,
        "priority": 55,
        "reason_template": (
            "You run {highway_pct}% of your distance on highways — long trips "
            "where a roof carrier frees up the boot."
        ),
    },
    # city parking
    {
        "rule_code": "city_parking_sensors",
        "signal": "city_parking",
        "accessory_name": "Parking sensors",
        "accessory_sku": "ACC-PRK-SEN",
        "price": 5499,
        "priority": 70,
        "reason_template": (
            "About {city_pct}% of your driving is in city traffic and tight "
            "parking, where sensors save the bumper corners."
        ),
    },
    {
        "rule_code": "city_reverse_camera",
        "signal": "city_parking",
        "accessory_name": "Reverse camera",
        "accessory_sku": "ACC-PRK-CAM",
        "price": 8999,
        "priority": 62,
        "reason_template": (
            "About {city_pct}% of your driving is city running, so you reverse "
            "into tight gaps often — a camera shows what the mirrors miss."
        ),
    },
    # monsoon
    {
        "rule_code": "monsoon_mats",
        "signal": "monsoon",
        "accessory_name": "All-weather mats",
        "accessory_sku": "ACC-MAT-AW",
        "price": 3499,
        "priority": 90,
        "reason_template": (
            "The monsoon is here, with {rain_days} wet days in the week ahead — "
            "all-weather mats keep the water off the carpet."
        ),
    },
    {
        "rule_code": "monsoon_wipers",
        "signal": "monsoon",
        "accessory_name": "Wiper blades",
        "accessory_sku": "ACC-WIP-01",
        "price": 1299,
        "priority": 88,
        "reason_template": (
            "Rain is forecast on {rain_days} of the next seven days, and blades "
            "that smear are the first thing you notice in a downpour."
        ),
    },
    {
        "rule_code": "monsoon_antifog",
        "signal": "monsoon",
        "accessory_name": "Anti-fog film",
        "accessory_sku": "ACC-FOG-01",
        "price": 2499,
        "priority": 72,
        "reason_template": (
            "With {rain_days} wet days ahead, the inside of the glass fogs up in "
            "traffic — anti-fog film keeps the view clear."
        ),
    },
    # heat
    {
        "rule_code": "heat_sunshades",
        "signal": "heat",
        "accessory_name": "Sunshades",
        "accessory_sku": "ACC-SUN-01",
        "price": 1499,
        "priority": 85,
        "reason_template": (
            "The hot months are here, around {max_temp_c}°C this week — shades "
            "keep the cabin liveable when the car is parked out."
        ),
    },
    {
        "rule_code": "heat_ceramic_film",
        "signal": "heat",
        "accessory_name": "Ceramic window film",
        "accessory_sku": "ACC-FLM-CER",
        "price": 11999,
        "priority": 68,
        "reason_template": (
            "At around {max_temp_c}°C this week, ceramic film cuts the heat "
            "coming through the glass without darkening the view."
        ),
    },
    # winter and fog
    #
    # These were missing, and the gap was not cosmetic: the matcher has always
    # understood a "winter" signal, but the dealer's table had no rule carrying
    # it. Through the whole fog season — and for any owner whose road mix is
    # unknown, which is every owner who has driving insights switched off — no
    # rule could fit, so the decision log filled with "no accessory rule fits
    # how and where this car is driven" and the owner was simply shown nothing.
    # Season rules need no usage data at all, which is the point of them.
    {
        "rule_code": "winter_fog_lamps",
        "signal": "winter",
        "accessory_name": "Auxiliary fog lamps",
        "accessory_sku": "ACC-FOG-01",
        "price": 4299,
        "priority": 78,
        "reason_template": (
            "It is {season} here, when morning visibility drops to a few car "
            "lengths on the roads out of the city."
        ),
    },
    {
        "rule_code": "winter_demister",
        "signal": "winter",
        "accessory_name": "Anti-fog screen treatment",
        "accessory_sku": "ACC-DEM-01",
        "price": 899,
        "priority": 62,
        "reason_template": (
            "Cold mornings in the {season} months mist the inside of the glass "
            "faster than the blower clears it."
        ),
    },
    {
        "rule_code": "winter_wipers",
        "signal": "winter",
        "accessory_name": "All-weather wiper blades",
        "accessory_sku": "ACC-WIP-AW",
        "price": 1499,
        "priority": 54,
        "reason_template": (
            "Dew and {season} grit together are what wear a blade out, and "
            "smeared glass at dawn is worse than none."
        ),
    },
]


async def seed_rules(db: AsyncSession, tenant_id: uuid.UUID) -> list[OfferRule]:
    """Create the spec's rules for a tenant, once. Safe to call on every read.

    The dealer owns these rows after the first seed: we never overwrite a name,
    price, priority or wording they have edited.
    """
    existing = {
        row.rule_code: row
        for row in (
            await db.execute(select(OfferRule).where(OfferRule.tenant_id == tenant_id))
        ).scalars()
    }
    created: list[OfferRule] = []
    for spec in SEED_RULES:
        if spec["rule_code"] in existing:
            continue
        row = OfferRule(
            tenant_id=tenant_id,
            rule_code=spec["rule_code"],
            signal=spec["signal"],
            accessory_name=spec["accessory_name"],
            accessory_sku=spec.get("accessory_sku"),
            price=spec.get("price"),
            reason_template=spec["reason_template"],
            priority=spec.get("priority", 50),
            active=True,
        )
        db.add(row)
        created.append(row)
    if created:
        await db.flush()
    return list(existing.values()) + created


# ── season and forecast ───────────────────────────────────────────────────────


async def season_for(db: AsyncSession, tenant_id: uuid.UUID | None, day: date) -> str:
    """Which season the dealer's calendar says it is on `day`."""
    calendar = dict(DEFAULT_SEASON_CALENDAR)
    if tenant_id is not None:
        row = (
            await db.execute(
                select(TenantSetting).where(
                    TenantSetting.tenant_id == tenant_id,
                    TenantSetting.key == SEASON_CALENDAR_KEY,
                )
            )
        ).scalar_one_or_none()
        if row and row.value_json:
            calendar.update(
                {k: list(v) for k, v in row.value_json.items() if isinstance(v, (list, tuple))}
            )
    for name, months in calendar.items():
        if day.month in months:
            return name
    return "normal"


async def forecast_for(
    db: AsyncSession, tenant_id: uuid.UUID | None, city: str | None
) -> dict:
    """The cached outlook for the owner's city, or an empty one.

    Nothing here is a promise: the forecast only nudges a rule that the season
    already allows, and the owner-facing reason says "forecast", never "will".
    """
    if not city:
        return {}
    row = (
        await db.execute(select(WeatherOutlook).where(WeatherOutlook.city == city))
    ).scalar_one_or_none()
    return dict(row.forecast_json or {}) if row else {}


def _rain_days(forecast: dict) -> int:
    for key in ("rain_days_next_7", "rain_days", "wet_days"):
        if key in forecast:
            try:
                return int(forecast[key])
            except (TypeError, ValueError):
                continue
    return 0


def _max_temp(forecast: dict) -> float | None:
    for key in ("max_temp_c", "high_temp_c", "max_temp"):
        if key in forecast:
            try:
                return float(forecast[key])
            except (TypeError, ValueError):
                continue
    return None


# ── matching ──────────────────────────────────────────────────────────────────


def _road_mix(twin: OwnerTwin | None) -> tuple[float, float, float]:
    highway = float(twin.highway_ratio) if twin and twin.highway_ratio is not None else 0.5
    city = float(twin.city_ratio) if twin and twin.city_ratio is not None else 1.0 - highway
    rough = (
        float(twin.rough_road_exposure)
        if twin and twin.rough_road_exposure is not None
        else 0.0
    )
    return highway, city, rough


async def match_rules(
    db: AsyncSession,
    *,
    tenant_id: uuid.UUID,
    vehicle: Vehicle | None,
    twin: OwnerTwin | None,
    season: str,
    forecast: dict | None = None,
) -> list[tuple[OfferRule, dict]]:
    """Every active rule whose signal fits, highest priority first.

    Matching reads ONLY road mix, season and forecast. It deliberately never
    looks at `twin`'s behavioural fields (hard braking, speed, harsh cornering):
    the spec forbids using how someone drives to sell them something, and a
    reason an owner would find creepy is a reason we do not write.
    """
    forecast = forecast or {}
    rules = list(
        (
            await db.execute(
                select(OfferRule)
                .where(OfferRule.tenant_id == tenant_id, OfferRule.active.is_(True))
                .order_by(OfferRule.priority.desc())
            )
        ).scalars()
    )

    highway, city, rough = _road_mix(twin)
    rain_days = _rain_days(forecast)
    max_temp = _max_temp(forecast)

    base_facts = {
        "rough_pct": int(round(rough * 100)),
        "highway_pct": int(round(highway * 100)),
        "city_pct": int(round(city * 100)),
        "season": season,
        "rain_days": rain_days,
        "max_temp_c": int(round(max_temp)) if max_temp is not None else 38,
        "make": getattr(getattr(vehicle, "vehicle_model", None), "make", None),
        "model": getattr(getattr(vehicle, "vehicle_model", None), "model", None),
    }

    fits: dict[str, bool] = {
        "rough_roads": rough >= ROUGH_ROAD_MIN,
        "highway": highway >= HIGHWAY_MIN,
        "highway_luggage": highway >= HIGHWAY_LUGGAGE_MIN,
        "city_parking": highway <= CITY_HIGHWAY_MAX or city >= (1 - CITY_HIGHWAY_MAX),
        "monsoon": season == "monsoon" or rain_days >= RAIN_DAYS_MIN,
        "heat": season == "heat" or (max_temp is not None and max_temp >= HOT_DAY_C),
        "winter": season == "winter",
    }

    matched: list[tuple[OfferRule, dict]] = []
    for rule in rules:
        if not fits.get(rule.signal, False):
            continue
        facts = dict(base_facts)
        facts["signal"] = rule.signal
        facts["rule_code"] = rule.rule_code
        matched.append((rule, facts))
    return matched


def render_reason(rule: OfferRule, facts: dict) -> str:
    try:
        return rule.reason_template.format_map(_SafeFacts(facts))
    except (KeyError, IndexError, ValueError):  # pragma: no cover - dealer typo
        return rule.reason_template


# ── the one live offer ────────────────────────────────────────────────────────


def supersede_key_for(customer_id: uuid.UUID, rule_code: str) -> str:
    return f"offer:{customer_id}:{rule_code}"


async def _live_offer_rows(db: AsyncSession, customer_id: uuid.UUID) -> list[Offer]:
    return list(
        (
            await db.execute(
                select(Offer)
                .where(Offer.customer_id == customer_id, Offer.status == "live")
                .order_by(Offer.created_at.desc())
            )
        ).scalars()
    )


async def _expire_other_live(
    db: AsyncSession, customer_id: uuid.UUID, keep_id: uuid.UUID | None
) -> int:
    """One live offer at a time. Everything else goes to `expired`."""
    n = 0
    for row in await _live_offer_rows(db, customer_id):
        if keep_id is not None and row.id == keep_id:
            continue
        row.status = "expired"
        n += 1
    if n:
        await db.flush()
    return n


async def refresh_offers(
    db: AsyncSession,
    *,
    customer: Customer,
    vehicle: Vehicle | None,
    twin: OwnerTwin | None,
    odometer_km: int,
    today: date,
) -> Offer | None:
    """Bring the owner's single live offer up to date, and say why either way.

    Allow: the highest-priority matched rule becomes the one live offer, every
    other live offer expires, and the decision row carries the rule's id.
    Block: nothing is created, and a `silence` row records the gate's rule ids
    so the app can tell the owner exactly why it has gone quiet.
    """
    gate = await evaluate(db, customer=customer, purpose="offer", twin=twin)
    if not gate.allowed:
        await log_decision(
            db,
            tenant_id=customer.tenant_id,
            customer_id=customer.id,
            decision="silence",
            rule_ids=gate.rule_ids,
            summary=f"No offer shown: {gate.reason}",
            facts={"purpose": "offer", "odometer_km": odometer_km, "as_of": today.isoformat()},
        )
        # Deliberately no expiry here. A hold is temporary — a complaint closes,
        # a car leaves the workshop, consent comes back on — and burning the
        # offer would mean it could never return once the hold lifts.
        return None

    season = await season_for(db, customer.tenant_id, today)
    forecast = await forecast_for(db, customer.tenant_id, customer.city)
    matched = await match_rules(
        db,
        tenant_id=customer.tenant_id,
        vehicle=vehicle,
        twin=twin,
        season=season,
        forecast=forecast,
    )

    if not matched:
        await log_decision(
            db,
            tenant_id=customer.tenant_id,
            customer_id=customer.id,
            decision="silence",
            rule_ids=["offer.no_rule_matched"],
            summary="No accessory rule fits how and where this car is driven.",
            facts={"season": season, "as_of": today.isoformat()},
        )
        return None

    stamp = await clock_now(db, customer.tenant_id)

    for rule, facts in matched:
        key = supersede_key_for(customer.id, rule.rule_code)
        existing = (
            await db.execute(select(Offer).where(Offer.supersede_key == key))
        ).scalar_one_or_none()

        if existing is not None:
            if existing.status in ("live", "expired"):
                # Never created twice: the row is reused. An expired one is
                # revived, which is how a monsoon offer comes back next June
                # instead of being lost because the season moved on once.
                existing.status = "live"
                existing.reason = render_reason(rule, facts)
                await _expire_other_live(db, customer.id, existing.id)
                await db.flush()
                return existing
            # The owner already said yes or no to this one. Try the next rule.
            continue

        reason = render_reason(rule, facts)
        decision = await log_decision(
            db,
            tenant_id=customer.tenant_id,
            customer_id=customer.id,
            decision="act",
            rule_ids=gate.rule_ids + ["offer.rule_matched", "offer.one_live_only"],
            summary=f"Offer shown: {rule.accessory_name}",
            facts={
                "rule_id": str(rule.id),
                "rule_code": rule.rule_code,
                "signal": rule.signal,
                "season": season,
                "forecast": forecast,
                "odometer_km": odometer_km,
                "as_of": today.isoformat(),
                **{k: v for k, v in facts.items() if k != "rule_code"},
            },
        )

        offer = Offer(
            tenant_id=customer.tenant_id,
            customer_id=customer.id,
            vehicle_id=vehicle.id if vehicle is not None else None,
            rule_id=rule.id,
            decision_id=decision.id,
            title=rule.accessory_name,
            body=(
                f"{rule.accessory_name} — fitted at your store, "
                "either at your next visit or on its own."
            ),
            reason=reason,
            price=rule.price,
            status="live",
            supersede_key=key,
            created_at=stamp,
        )
        db.add(offer)
        await db.flush()
        await _expire_other_live(db, customer.id, offer.id)
        return offer

    # Every matching rule has already been answered. Silence is the right answer.
    await log_decision(
        db,
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        decision="silence",
        rule_ids=["offer.already_answered"],
        summary="Every offer that fits has already been accepted or declined.",
        facts={"season": season, "as_of": today.isoformat()},
    )
    await _expire_other_live(db, customer.id, None)
    return None


def as_dict(offer: Offer) -> dict:
    return {
        "id": str(offer.id),
        "title": offer.title,
        "body": offer.body,
        "reason": offer.reason,
        "price": float(offer.price) if offer.price is not None else None,
        "rule_code": None,  # filled by live_offers, which has the rule in hand
        "status": offer.status,
        "decision_id": str(offer.decision_id) if offer.decision_id else None,
        "created_at": offer.created_at.isoformat() if offer.created_at else None,
    }


async def live_offers(
    db: AsyncSession,
    *,
    customer: Customer,
    vehicle: Vehicle | None,
    twin: OwnerTwin | None,
    odometer_km: int,
    today: date,
) -> list[dict]:
    """The owner's live offer as a one-item list, or an empty list.

    A list, not a single object, because the mobile screen renders a carousel —
    but the spec allows exactly one, so it is never longer than one item. When
    the policy gate is blocking we return nothing at all; the caller asks the
    gate separately for the sentence to show instead.
    """
    gate = await evaluate(db, customer=customer, purpose="offer", twin=twin)
    if not gate.allowed:
        return []

    rows = await _live_offer_rows(db, customer.id)
    if not rows:
        return []

    offer = rows[0]
    rule = None
    if offer.rule_id:
        rule = (
            await db.execute(select(OfferRule).where(OfferRule.id == offer.rule_id))
        ).scalar_one_or_none()

    payload = as_dict(offer)
    payload["rule_code"] = rule.rule_code if rule else None
    return [payload]


# ── accept and decline ───────────────────────────────────────────────────────


async def _next_appointment(
    db: AsyncSession, customer_id: uuid.UUID
) -> Appointment | None:
    return (
        await db.execute(
            select(Appointment)
            .where(
                Appointment.customer_id == customer_id,
                Appointment.status.in_(
                    (AppointmentStatus.pending, AppointmentStatus.confirmed)
                ),
            )
            .order_by(Appointment.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


async def accept_offer(
    db: AsyncSession,
    *,
    offer: Offer,
    customer: Customer,
    vehicle: Vehicle | None,
    today: date,
) -> dict:
    """A yes has to do something. Either it joins a booked visit, or it orders.

    This is the audit's "accepting an offer does nothing testable": now a yes
    either appends a fitting line to the appointment the owner already has — so
    the advisor sees it on the job card — or mints a mock payment link.
    """
    stamp = await clock_now(db, customer.tenant_id)
    appointment = await _next_appointment(db, customer.id)

    offer.status = "accepted"
    offer.responded_at = stamp

    if appointment is not None:
        line = {
            "offer_id": str(offer.id),
            "title": offer.title,
            "price": float(offer.price) if offer.price is not None else None,
            "reason": offer.reason,
            "source": "offer_accepted",
            "added_on": today.isoformat(),
        }
        # Reassign rather than mutate: a plain JSON column does not track
        # in-place list changes, and the audit's "nothing testable" was partly
        # this bug.
        lines = list(appointment.fitting_lines_json or [])
        if not any(str(existing.get("offer_id")) == str(offer.id) for existing in lines):
            lines.append(line)
        appointment.fitting_lines_json = lines
        offer.fitted_appointment_id = appointment.id
        outcome = {
            "outcome": "added_to_visit",
            "appointment_id": str(appointment.id),
            "offer_id": str(offer.id),
            "title": offer.title,
            "price": float(offer.price) if offer.price is not None else None,
            "message": "Added to your booked visit — the advisor will fit it then.",
        }
    else:
        link = f"https://pay.orkion.app/mock/{uuid.uuid4()}"
        offer.payment_link = link
        outcome = {
            "outcome": "order_created",
            "payment_link": link,
            "offer_id": str(offer.id),
            "title": offer.title,
            "price": float(offer.price) if offer.price is not None else None,
            "message": "Order created — pay on the link and we will book the fitting.",
        }

    await log_decision(
        db,
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        decision="act",
        rule_ids=["offer.accepted"],
        summary=f"Owner accepted: {offer.title}",
        facts={
            "offer_id": str(offer.id),
            "rule_id": str(offer.rule_id) if offer.rule_id else None,
            **{k: v for k, v in outcome.items() if k != "message"},
        },
    )
    await db.flush()
    return outcome


async def decline_offer(db: AsyncSession, *, offer: Offer) -> dict:
    """A no is recorded, and the same offer is never raised again."""
    offer.status = "declined"
    offer.responded_at = await clock_now(db, offer.tenant_id)
    await log_decision(
        db,
        tenant_id=offer.tenant_id,
        customer_id=offer.customer_id,
        decision="act",
        rule_ids=["offer.declined"],
        summary=f"Owner declined: {offer.title}",
        facts={
            "offer_id": str(offer.id),
            "rule_id": str(offer.rule_id) if offer.rule_id else None,
            "outcome": "declined",
        },
    )
    await db.flush()
    return {"outcome": "declined", "offer_id": str(offer.id), "status": offer.status}
