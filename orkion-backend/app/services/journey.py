"""Journey computations: warranty position, lifecycle stage, the weekly health
card, trade-in equity and the 12-month timeline.

Two rules hold this file together after the audit:

1. **No date maths of its own.** Nothing here works out when a service is due.
   `app.services.service_due.service_due()` is the only answer, and it is
   passed in or fetched once and shared, so Home, the timeline and Owner 360
   cannot drift apart.
2. **Nothing here owns a figure another service owns.** Part wear, offers,
   recalls and the season banner live in their own services. This file asks
   them, lazily, and copes if one has not landed yet.

Every date the owner reads is a range, so an uncertain forecast never reads as
a promise. Every date comes from `app.services.clock`.
"""
from __future__ import annotations

import uuid
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.document import Document
from app.models.engine import Trip
from app.models.service import Appointment, RepairOrder
from app.services.decisions import explain
from app.services.service_due import daily_km

# The five layouts plus routine that Home can render. compute_stage returns one
# of these keys and stores it on the twin.
STAGES = (
    "in_workshop",
    "new_owner",
    "warranty_ending",
    "out_of_warranty",
    "replacement_window",
    "routine",
)

# A car delivered inside this window with no visit yet is still a new owner.
NEW_OWNER_DAYS = 180

# Document types the owner thinks of as renewals.
RENEWAL_DOC_TYPES = ("insurance", "puc", "registration", "fastag")

DOC_LABELS = {
    "insurance": "Insurance renewal",
    "puc": "PUC certificate renewal",
    "registration": "Registration renewal",
    "fastag": "FASTag renewal",
    "warranty_card": "Warranty card",
    "other": "Document renewal",
}


def _enum(value) -> str:
    return value.value if hasattr(value, "value") else str(value)


# ── the services other agents own ─────────────────────────────────────────────
#
# Imported inside each wrapper so this module still imports cleanly while those
# files are being written, and picks them up the moment they land.


# Part cards that want the owner's attention. `watch_soon` is part_health's
# middle status; `watch` is accepted too so a rename there cannot silently
# empty the health card.
PART_ATTENTION = ("due", "watch_soon", "watch")


def _part_view(card: dict) -> dict:
    """The few fields Home and the timeline need off a part-health card, read
    through one accessor so the shape lives in one place."""
    window = card.get("estimated_due") or {}
    return {
        "key": card.get("key") or card.get("part"),
        "label": card.get("label"),
        "status": card.get("status") or "good",
        "used_pct": card.get("life_used_pct", card.get("percent_used", 0)) or 0,
        "date_from": card.get("check_from") or window.get("from"),
        "date_to": card.get("check_to") or window.get("to"),
        "action_label": card.get("action_label") or card.get("action"),
        "limit": card.get("limit"),
        "warranty_covered": card.get("warranty_covered"),
    }


async def part_health(db: AsyncSession, *, vehicle, twin, odometer_km: int, today: date) -> list[dict]:
    try:
        from app.services.part_health import build_part_health
    except ImportError:
        return []
    return await build_part_health(
        db, vehicle=vehicle, twin=twin, odometer_km=odometer_km, today=today
    )


async def offers_for(
    db: AsyncSession, *, customer, vehicle, twin, odometer_km: int, today: date
) -> list[dict]:
    try:
        from app.services.offers import live_offers
    except ImportError:
        return []
    return await live_offers(
        db, customer=customer, vehicle=vehicle, twin=twin, odometer_km=odometer_km, today=today
    )


async def recalls_for(db: AsyncSession, *, vehicle_id: uuid.UUID) -> list[dict]:
    try:
        from app.services.recalls import open_recalls
    except ImportError:
        return []
    return await open_recalls(db, vehicle_id=vehicle_id)


async def season_for(
    db: AsyncSession, *, tenant_id: uuid.UUID | None, city: str | None, today: date
) -> dict | None:
    try:
        from app.services.weather import season_banner
    except ImportError:
        return None
    return await season_banner(db, tenant_id=tenant_id, city=city, today=today)


# ── Warranty (F6) ─────────────────────────────────────────────────────────────


# How close to the end of cover a plan price may be shown. Earlier than this
# it is not help, it is an advert on a screen the owner opened to check what
# is covered.
PLAN_WINDOW_DAYS = 60
PLAN_WINDOW_KM = 3_000


def compute_warranty(
    vehicle,
    *,
    odometer_km: int,
    today: date,
    detailed: bool = False,
    offers_allowed: bool = True,
) -> dict:
    """Warranty position by time and by estimated distance, whichever ends first."""
    expiry = vehicle.warranty_expiry_date
    limit_km = vehicle.warranty_distance_km

    days_left = (expiry - today).days if expiry else None
    km_left = (limit_km - odometer_km) if limit_km else None

    daily = float(vehicle.estimated_daily_km or 20.0)
    days_to_km_limit = int(km_left / daily) if (km_left is not None and daily > 0) else None

    candidates = [d for d in (days_left, days_to_km_limit) if d is not None]
    effective_days = min(candidates) if candidates else None

    if effective_days is None:
        stage = "unknown"
    elif effective_days <= 0:
        stage = "expired"
    elif effective_days <= 60:
        stage = "ending"
    else:
        stage = "in_warranty"

    limited_by = None
    if days_left is not None and days_to_km_limit is not None:
        limited_by = "distance" if days_to_km_limit < days_left else "time"
    elif days_left is not None:
        limited_by = "time"
    elif days_to_km_limit is not None:
        limited_by = "distance"

    # Once cover has ended, "-82 days" and "-6,561 km left" are not facts an
    # owner can act on — the fact is the day it ended and which limit ended
    # it. The date the distance limit was passed is worked back from how far
    # over the car is and how it is driven; it is an estimate, like the
    # odometer it rests on, and the app says so.
    ended_by: str | None = None
    ended_on: date | None = None
    if stage == "expired":
        ends: list[tuple[date, str]] = []
        if expiry is not None and days_left is not None and days_left <= 0:
            ends.append((expiry, "time"))
        if km_left is not None and km_left <= 0 and daily > 0:
            ends.append((today - timedelta(days=int(abs(km_left) / daily)), "distance"))
        if ends:
            ended_on, ended_by = min(ends, key=lambda e: e[0])

    result = {
        "stage": stage,
        "expiry_date": expiry.isoformat() if expiry else None,
        "distance_limit_km": limit_km,
        "odometer_km": odometer_km,
        # Negative values are kept for anything that does arithmetic on them,
        # but a screen should read `ended_by` and `ended_on` first.
        "days_remaining": days_left,
        "km_remaining": km_left,
        "effective_days_remaining": effective_days,
        "limited_by": limited_by,
        "ended_by": ended_by,
        "ended_on": ended_on.isoformat() if ended_on else None,
    }

    if not detailed:
        return result

    result["covered"] = [
        "Engine and transmission",
        "Electricals and electronics",
        "Air conditioning",
        "Steering and suspension components",
        "Manufacturing defects",
    ]
    result["not_covered"] = [
        "Wear items: brake pads, wipers, filters, clutch plate",
        "Tyres and the battery (these carry their own maker's cover)",
        "Damage from an accident or misuse",
        "Routine service labour and consumables",
    ]
    # Prices are an offer, so they follow the offer rules: close enough to the
    # end of cover to be worth saying, and only for an owner who has not
    # switched marketing off or opened a complaint.
    near_the_end = stage == "expired" or (
        (effective_days is not None and effective_days <= PLAN_WINDOW_DAYS)
        or (km_left is not None and km_left <= PLAN_WINDOW_KM)
    )
    if not (offers_allowed and near_the_end):
        result["plans"] = []
        result["plans_held"] = (
            "offers_off" if not offers_allowed else "too_early"
        )
        return result

    if stage == "expired":
        result["plans"] = [
            {
                "name": "Value service package",
                "detail": "Three scheduled services at a fixed price, with parts included.",
                "price_from": 14999,
            },
            {
                "name": "Repair protection plan",
                "detail": "Covers engine and gearbox repairs for 12 months after an inspection.",
                "price_from": 18999,
            },
        ]
    else:
        result["plans"] = [
            {
                "name": "Extended warranty — 2 years",
                "detail": "Carries the same cover 2 years or 40,000 km past the current limit.",
                "price_from": 21999,
            },
            {
                "name": "Maintenance plan — 3 services",
                "detail": "Locks today's price for the next three scheduled services.",
                "price_from": 14999,
            },
        ]
    return result


# ── Lifecycle stage (F17) ─────────────────────────────────────────────────────

_STAGE_COPY = {
    "in_workshop": (
        "Your car is in the workshop",
        "We will keep you posted as the work moves along.",
    ),
    "new_owner": (
        "Welcome to your new car",
        "Let us get your glovebox filled and your first service booked.",
    ),
    "warranty_ending": (
        "Your warranty is ending soon",
        "Here is what stops being covered, and the plans that extend it.",
    ),
    "out_of_warranty": (
        "Out of warranty",
        "Value service packages and clear estimates, with no surprises.",
    ),
    "replacement_window": (
        "You are in the upgrade window",
        "Your car is worth more than what is left on the loan.",
    ),
    "routine": (
        "Everything on track",
        "Here is your car this week and what is coming up.",
    ),
}


async def compute_stage(
    db: AsyncSession,
    *,
    vehicle,
    twin,
    warranty: dict,
    repair_orders: list,
    today: date,
    due: dict | None = None,
) -> dict:
    """Which of the home layouts this owner sees — and store it on the twin, so
    the console, the stored twin and the app never disagree about the stage."""
    key = _stage_key(
        vehicle=vehicle, twin=twin, warranty=warranty, repair_orders=repair_orders, today=today
    )
    title, subtitle = _STAGE_COPY[key]

    if twin is not None and twin.stage != key:
        twin.stage = key
        await db.flush()

    result = {"key": key, "title": title, "subtitle": subtitle}
    if due is not None and key in ("routine", "new_owner") and due.get("overdue"):
        result["subtitle"] = "Your service is past due — let us get it booked."
    return result


def _stage_key(*, vehicle, twin, warranty: dict, repair_orders: list, today: date) -> str:
    if twin is not None and twin.in_workshop:
        return "in_workshop"

    serviced = [ro for ro in repair_orders if ro.close_date]
    delivery = vehicle.delivery_date
    if not serviced and delivery is not None and (today - delivery).days <= NEW_OWNER_DAYS:
        return "new_owner"

    stage = warranty.get("stage")
    if stage == "ending":
        return "warranty_ending"
    if stage == "expired":
        age_years = (today - delivery).days / 365 if delivery else 0
        return "replacement_window" if age_years >= 4 else "out_of_warranty"
    return "routine"


# ── Weekly health card (F17) ──────────────────────────────────────────────────


async def build_health_card(
    db: AsyncSession,
    *,
    vehicle,
    twin,
    odometer_km: int,
    due: dict,
    today: date,
) -> dict:
    """This week in one card: distance, road mix, traffic, and what needs a look.

    The distance comes from logged trips when there are any, and falls back to
    the owner's average pace when there are not. The caller is responsible for
    withholding this card when driving-insights consent is off — see
    `app/api/journey.py`.
    """
    pace = daily_km(vehicle, twin)
    since = today - timedelta(days=7)

    trips = list(
        (
            await db.execute(
                select(Trip).where(
                    Trip.vehicle_id == vehicle.id,
                    Trip.started_at >= since,
                )
            )
        )
        .scalars()
        .all()
    )
    if trips:
        km_this_week = int(sum(float(t.distance_km or 0) for t in trips))
        total_km = sum(float(t.distance_km or 0) for t in trips) or 1.0
        highway = sum(float(t.highway_ratio or 0) * float(t.distance_km or 0) for t in trips) / total_km
        rough = sum(float(t.rough_score or 0) * float(t.distance_km or 0) for t in trips) / total_km
        slow_min = sum(int(t.slow_traffic_min or 0) for t in trips)
        drive_min = sum(int(t.duration_min or 0) for t in trips) or 1
        slow_share = slow_min / drive_min
        traffic = "heavy" if slow_share >= 0.4 else "light" if slow_share <= 0.15 else "moderate"
        source = "trips"
    else:
        km_this_week = int(pace * 7)
        highway = twin.highway_ratio if twin and twin.highway_ratio is not None else 0.5
        rough = twin.rough_road_exposure if twin and twin.rough_road_exposure is not None else 0.0
        traffic = (twin.traffic_intensity if twin else None) or (
            "heavy" if highway < 0.35 else "light" if highway > 0.7 else "moderate"
        )
        source = "estimate"

    parts = [
        _part_view(p)
        for p in await part_health(
            db, vehicle=vehicle, twin=twin, odometer_km=odometer_km, today=today
        )
    ]
    attention = [p for p in parts if p["status"] in PART_ATTENTION]
    attention.sort(key=lambda p: p["used_pct"], reverse=True)

    if attention:
        head = attention[0]
        headline = f"{head['label']}: {head['used_pct']}% of expected life used."
    elif due.get("overdue"):
        headline = "Your service is past due."
    else:
        headline = "Nothing needs attention."

    return {
        "km_this_week": km_this_week,
        "road_mix": {
            "highway_pct": int(round(highway * 100)),
            "city_pct": int(round((1 - highway) * 100)),
        },
        "traffic": traffic,
        "rough_road_pct": int(round(rough * 100)),
        "trips_counted": len(trips),
        "source": source,
        "headline": headline,
        "needs_attention": [
            {
                "part": p["key"],
                "label": p["label"],
                "status": p["status"],
                "life_used_pct": p["used_pct"],
                "action_label": p["action_label"],
            }
            for p in attention[:3]
        ],
        # The same numbers service_due() gave every other screen — never a
        # second calculation.
        "next_service": {
            "due_from": due["due_from"],
            "due_to": due["due_to"],
            "km_remaining": due["km_remaining"],
            "days_remaining": due["days_remaining"],
            "limit": due["limit"],
            "booked": due["booked"] is not None,
        },
    }


# ── Trade-in window (F7) ──────────────────────────────────────────────────────


def compute_tradein(vehicle, valuation, deal, *, odometer_km: int, today: date) -> dict:
    """The upgrade window: a value range from the valuation (or a depreciation
    estimate when none is on file), the loan payoff, and the equity between."""
    if valuation is not None:
        low, high = float(valuation.estimated_low), float(valuation.estimated_high)
        source = valuation.source
    else:
        base = float(deal.sale_price) if deal and deal.sale_price else 800_000.0
        years = (today - vehicle.delivery_date).days / 365 if vehicle.delivery_date else 1
        retained = max(0.85**years, 0.25)
        km_penalty = max(1 - (odometer_km / 200_000) * 0.25, 0.75)
        mid = base * retained * km_penalty
        low, high = round(mid * 0.92, -3), round(mid * 1.08, -3)
        source = "estimate"

    payoff = float(deal.loan_outstanding) if deal and deal.loan_outstanding else 0.0
    equity_low = low - payoff
    equity_high = high - payoff

    years_owned = (today - vehicle.delivery_date).days / 365 if vehicle.delivery_date else 0
    is_open = equity_low > 0 and years_owned >= 2.5

    return {
        "open": is_open,
        "hold_reason": None,
        "value_low": int(low),
        "value_high": int(high),
        "loan_payoff": int(payoff),
        "equity_low": int(equity_low),
        "equity_high": int(equity_high),
        "source": source,
        "odometer_km": odometer_km,
        "years_owned": round(years_owned, 1),
        "rule_ids": ["tradein.positive_equity"] if is_open else [],
        "note": (
            "A range, not a promise — the final figure comes from an inspection at the store."
        ),
    }


# ── 12-month timeline (F17) ───────────────────────────────────────────────────


def _item(
    *,
    item_id: str,
    kind: str,
    title: str,
    subtitle: str,
    date_from: date | str,
    date_to: date | str | None,
    status: str,
    reason: str,
    source: str,
) -> dict:
    return {
        "id": item_id,
        "kind": kind,
        "title": title,
        "subtitle": subtitle,
        "date_from": date_from if isinstance(date_from, str) else date_from.isoformat(),
        "date_to": (
            None if date_to is None else (date_to if isinstance(date_to, str) else date_to.isoformat())
        ),
        "status": status,
        "reason": reason,
        "source": source,
    }


async def build_timeline(
    db: AsyncSession,
    *,
    vehicle,
    twin,
    odometer_km: int,
    due: dict,
    warranty: dict,
    tradein: dict,
    today: date,
    months: int = 12,
) -> list[dict]:
    """The next N months as one plan, built on read from the source tables.

    Reads the service due range from `service_due()`, part checks from part
    health, insurance and PUC expiry from documents, the warranty end from the
    vehicle, every booking from appointments, declined work from repair-order
    notes, and the upgrade window from the valuation. Nothing is cached, so the
    plan always matches what the other screens show.
    """
    horizon = today + timedelta(days=months * 31)
    items: list[dict] = []

    # ── the service due range, from the one source of truth ──
    booked = due.get("booked")
    service_status = "booked" if booked else ("overdue" if due.get("overdue") else "estimated")
    if date.fromisoformat(due["due_from"]) <= horizon:
        if booked:
            at = f" at {booked['time']}" if booked.get("time") else ""
            subtitle = f"Booked for {date.fromisoformat(booked['date']).strftime('%d %b')}{at}."
        elif due.get("overdue"):
            subtitle = f"About {abs(due['km_remaining']):,} km past the interval."
        elif due["limit"] == "distance":
            subtitle = f"About {due['km_remaining']:,} km away at the rate you drive."
        else:
            subtitle = "12 months since your last service."
        items.append(
            _item(
                item_id=f"service:{vehicle.id}",
                kind="service",
                title="Next scheduled service",
                subtitle=subtitle,
                date_from=booked["date"] if booked else due["due_from"],
                date_to=None if booked else due["due_to"],
                status=service_status,
                reason=(due.get("plain") or [""])[0],
                source="service_due",
            )
        )

    # ── every booking (the due item above already covers the one it names) ──
    booked_id = booked["appointment_id"] if booked else None
    appointments = list(
        (
            await db.execute(
                select(Appointment)
                .options(selectinload(Appointment.slot))
                .where(Appointment.vehicle_id == vehicle.id)
            )
        )
        .scalars()
        .all()
    )
    for appt in appointments:
        slot = appt.slot
        when = getattr(slot, "slot_date", None)
        if not when or when > horizon:
            continue
        raw = _enum(appt.status)
        if raw in ("cancelled", "no_show") or str(appt.id) == booked_id:
            continue
        status = "booked" if raw in ("pending", "confirmed") else raw
        at = f" at {slot.slot_time.strftime('%H:%M')}" if getattr(slot, "slot_time", None) else ""
        items.append(
            _item(
                item_id=f"booking:{appt.id}",
                kind="booking",
                title=f"{(appt.service_type or 'routine').replace('_', ' ').title()} visit",
                subtitle=f"{when.strftime('%d %b')}{at}.",
                date_from=when,
                date_to=None,
                status=status,
                reason="You booked this visit.",
                source="appointments",
            )
        )

    # ── part checks ──
    for card in await part_health(
        db, vehicle=vehicle, twin=twin, odometer_km=odometer_km, today=today
    ):
        part = _part_view(card)
        if part["status"] not in PART_ATTENTION or not part["date_from"]:
            continue
        if date.fromisoformat(part["date_from"]) > horizon:
            continue
        by = "how far you have driven" if part["limit"] == "distance" else "its age"
        items.append(
            _item(
                item_id=f"part:{part['key']}",
                kind="part_check",
                title=f"{part['label']} check",
                subtitle=f"At {part['used_pct']}% of expected life.",
                date_from=part["date_from"],
                date_to=part["date_to"],
                status=part["status"],
                reason=f"Due on {by} before anything else.",
                source="part_health",
            )
        )

    # ── insurance, PUC and the other renewals ──
    documents = list(
        (await db.execute(select(Document).where(Document.vehicle_id == vehicle.id)))
        .scalars()
        .all()
    )
    for doc in documents:
        if not doc.expires_at or doc.expires_at > horizon:
            continue
        doc_type = _enum(doc.doc_type)
        # The warranty card and the warranty itself end on the same day, and
        # showed up as two items sitting on top of each other. The warranty
        # item below says it better, so the paper stays in the glovebox.
        if doc_type == "warranty_card":
            continue
        items.append(
            _item(
                item_id=f"document:{doc.id}",
                kind="document",
                title=DOC_LABELS.get(doc_type, f"{doc_type.replace('_', ' ').title()} renewal"),
                subtitle=f"Expires {doc.expires_at.strftime('%d %b %Y')}.",
                date_from=doc.expires_at,
                date_to=None,
                status="expired" if doc.expires_at < today else "upcoming",
                reason="Read off the document in your glovebox.",
                source="documents",
            )
        )

    # ── warranty end ──
    # Cover ends on whichever limit arrives first. For a high-mileage owner
    # that is the distance limit, often years before the printed date, and
    # placing the item on the printed date pushed it past the 12-month horizon
    # and off the timeline altogether — the one thing this feature exists to
    # show. `effective_days_remaining` is the honest date, so it is the one used.
    if warranty.get("expiry_date"):
        expiry = date.fromisoformat(warranty["expiry_date"])
        effective_days = warranty.get("effective_days_remaining")
        if warranty.get("limited_by") == "distance" and effective_days is not None:
            expiry = min(expiry, today + timedelta(days=int(effective_days)))
        if expiry <= horizon:
            by = warranty.get("ended_by") or warranty.get("limited_by")
            ended_on = warranty.get("ended_on")
            if ended_on:
                when = date.fromisoformat(ended_on).strftime("%d %b %Y")
                word = "distance" if by == "distance" else "time"
                subtitle = f"Cover ended by {word} on {when}."
            elif by == "distance" and (warranty.get("km_remaining") or 0) > 0:
                subtitle = f"Cover ends by distance — about {warranty['km_remaining']:,} km left."
            else:
                subtitle = "Cover ends by time."
            items.append(
                _item(
                    item_id=f"warranty:{vehicle.id}",
                    kind="warranty",
                    title="Warranty ends",
                    subtitle=subtitle,
                    date_from=expiry,
                    date_to=None,
                    status="expired" if expiry < today else "upcoming",
                    reason=(
                        explain(["warranty.near_expiry"])[0]
                        if expiry >= today
                        else "Cover has ended."
                    ),
                    source="vehicle.warranty",
                )
            )

    # ── work the owner declined at a past visit ──
    repair_orders = list(
        (await db.execute(select(RepairOrder).where(RepairOrder.vehicle_id == vehicle.id)))
        .scalars()
        .all()
    )
    for ro in repair_orders:
        notes = (ro.notes or "").lower()
        if "declined" not in notes and "deferred" not in notes:
            continue
        when = ro.close_date or ro.open_date or today
        items.append(
            _item(
                item_id=f"declined:{ro.id}",
                kind="declined_work",
                title="Work declined at an earlier visit",
                subtitle=ro.notes or "",
                date_from=when,
                date_to=None,
                status="open",
                reason=f"Noted on repair order {ro.ro_number}.",
                source="repair_orders.notes",
            )
        )

    # ── the upgrade window ──
    if tradein.get("open"):
        items.append(
            _item(
                item_id=f"tradein:{vehicle.id}",
                kind="tradein",
                title="Upgrade window",
                subtitle=(
                    f"Worth about ₹{tradein['value_low']:,}–₹{tradein['value_high']:,}, "
                    f"with ₹{tradein['loan_payoff']:,} left on the loan."
                ),
                date_from=today,
                date_to=today + timedelta(days=90),
                status="open",
                reason="Your car is worth more than what is left on the loan.",
                source="valuation",
            )
        )

    items.sort(key=lambda i: i["date_from"])
    return items


# ── renewals strip, shared by Home ────────────────────────────────────────────


async def build_renewals(db: AsyncSession, *, vehicle, today: date, within_days: int = 60) -> list[dict]:
    """Documents coming up for renewal, or already lapsed."""
    documents = list(
        (await db.execute(select(Document).where(Document.vehicle_id == vehicle.id)))
        .scalars()
        .all()
    )
    out = []
    for doc in documents:
        if not doc.expires_at:
            continue
        days = (doc.expires_at - today).days
        if days > within_days:
            continue
        doc_type = _enum(doc.doc_type)
        out.append(
            {
                "id": str(doc.id),
                "doc_type": doc_type,
                "label": DOC_LABELS.get(doc_type, doc_type.replace("_", " ").title()),
                "expires_at": doc.expires_at.isoformat(),
                "days_to_expiry": days,
                "status": "expired" if days < 0 else "due_soon",
                "verified": bool(doc.verified),
            }
        )
    out.sort(key=lambda d: d["days_to_expiry"])
    return out
