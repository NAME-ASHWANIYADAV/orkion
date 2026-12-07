"""The one place in ORKION that answers "when is my next service?".

The audit found three different answers on three screens: Home counted
kilometres only, Owner 360 read a stale date off the twin, and chat said a
generic line with no date at all. The cause was that every screen did its own
arithmetic. So there is exactly one function now, and Home, the 12-month
timeline, Owner 360, chat and the console all call it.

The rules it works to:

* A service falls due at the earlier of two limits — the distance interval
  (10,000 km from the last visit) and the time interval (12 months from the
  last visit). `limit` says which one came first, and `rule_ids` cites
  `service.due_by_distance` or `service.due_by_time` so the owner can be told
  why in plain words.
* A forecast date is always a range. The distance limit depends on how fast the
  owner drives, which is an estimate, so it is shown as a window and never as a
  promise. Even the time limit carries a short booking window.
* Dates come from `app.services.clock`, never from `date.today()`, so the demo
  clock moves every screen together.
* If there is already a pending or confirmed booking for the car it comes back
  in `booked`, so no two screens can disagree about whether it is booked.
"""
from __future__ import annotations

import uuid
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.service import Appointment, AppointmentStatus, RepairOrder
from app.services.decisions import explain

# The dealer's scheduled-service interval.
SERVICE_INTERVAL_KM = 10_000
SERVICE_INTERVAL_DAYS = 365

# Fallback pace when nothing better is known about the car.
DEFAULT_DAILY_KM = 20.0

# How wrong the daily-distance estimate can be, and the narrowest useful window.
PACE_SPREAD = 0.2
MIN_RANGE_DAYS = 3

# A time-limited service still gets a booking window rather than one exact day.
TIME_WINDOW_DAYS = 7

# A booking in either of these states counts as booked.
LIVE_APPOINTMENT_STATUSES = (AppointmentStatus.pending, AppointmentStatus.confirmed)


# ── small helpers ─────────────────────────────────────────────────────────────


# The most a car in this market plausibly covers in a day, sustained. Used as
# the ceiling on a projection, not as anybody's actual pace.
PLAUSIBLE_MAX_DAILY_KM = 150.0


def daily_km(vehicle, twin) -> float:
    """The pace every forecast here is built on, in km a day."""
    if twin is not None and twin.avg_daily_km:
        return float(twin.avg_daily_km)
    if vehicle is not None and vehicle.estimated_daily_km:
        return float(vehicle.estimated_daily_km)
    return DEFAULT_DAILY_KM


def _status(value) -> str:
    return value.value if hasattr(value, "value") else str(value)


def _hhmm(value) -> str | None:
    return value.strftime("%H:%M") if value is not None else None


async def _repair_orders(db: AsyncSession, vehicle_id: uuid.UUID) -> list[RepairOrder]:
    return list(
        (
            await db.execute(
                select(RepairOrder).where(RepairOrder.vehicle_id == vehicle_id)
            )
        )
        .scalars()
        .all()
    )


def _last_service(repair_orders: list[RepairOrder], vehicle) -> tuple[date | None, int | None]:
    """The visit the next interval is measured from: the most recently closed
    repair order, or the delivery of the car when it has never been in."""
    closed = [ro for ro in repair_orders if ro.close_date]
    if closed:
        last = max(closed, key=lambda ro: ro.close_date)
        return last.close_date, (int(last.odometer_in) if last.odometer_in else None)
    return vehicle.delivery_date, (int(vehicle.odometer_at_delivery) if vehicle else None)


# ── odometer ──────────────────────────────────────────────────────────────────


async def odometer_estimate(db: AsyncSession, *, vehicle, twin, today: date) -> int:
    """Today's odometer, projected from the most recent reading anyone has taken.

    Only real readings anchor the projection — the delivery reading and the
    reading written down at each workshop visit. The newest of those is grown
    forward at the owner's pace.

    The twin's own stored estimate is treated as a floor, never as an anchor.
    That matters: the twin is refreshed from this function, so anchoring on it
    would make each refresh re-anchor on its own output and the estimate would
    freeze where it stood. As a floor it only stops the number going backwards,
    which a real odometer never does either.
    """
    pace = daily_km(vehicle, twin)
    readings: list[tuple[date, int]] = []

    if vehicle is not None and vehicle.delivery_date:
        readings.append((vehicle.delivery_date, int(vehicle.odometer_at_delivery or 0)))

    for ro in await _repair_orders(db, vehicle.id):
        when = ro.close_date or ro.open_date
        if when and ro.odometer_in:
            readings.append((when, int(ro.odometer_in)))

    measured_floor = max((km for _, km in readings), default=0)

    if not readings:
        if twin is not None and twin.estimated_odometer_km:
            return max(measured_floor, int(twin.estimated_odometer_km))
        return measured_floor

    anchor_date, anchor_km = max(readings, key=lambda r: r[0])
    days = max((today - anchor_date).days, 0)

    # A projection is only as good as the pace behind it, and the pace comes
    # partly from trips the owner can simulate. Without a ceiling, a simulated
    # week pushed the stored estimate up, the stored estimate became the floor
    # of the next projection, and the number ratcheted: Arjun's workshop
    # visits put him near 34,600 km while the app read 46,561, which then
    # pushed him past his warranty, his service window and his part limits.
    #
    # So the reading is the anchor in both directions. The car cannot have
    # done more since that visit than a hard-driven car plausibly could.
    ceiling = anchor_km + int(days * PLAUSIBLE_MAX_DAILY_KM)
    projected = anchor_km + int(days * pace)

    floor = measured_floor
    if twin is not None and twin.estimated_odometer_km:
        # The stored estimate stops the number going backwards, which a real
        # odometer never does — but it cannot push it past what is plausible.
        floor = max(floor, min(int(twin.estimated_odometer_km), ceiling))

    return max(min(projected, ceiling), floor)


# ── the booking ───────────────────────────────────────────────────────────────


async def booked_appointment(db: AsyncSession, *, vehicle_id: uuid.UUID, today: date) -> dict | None:
    """The next live booking for this car, in the shape every screen shows."""
    rows = list(
        (
            await db.execute(
                select(Appointment)
                .options(selectinload(Appointment.slot))
                .where(
                    Appointment.vehicle_id == vehicle_id,
                    Appointment.status.in_(LIVE_APPOINTMENT_STATUSES),
                )
            )
        )
        .scalars()
        .all()
    )
    # "Next visit" is the next future booking that has not been called off.
    # `cancelled_at` is checked as well as the status, because a booking that
    # was cancelled by a script kept its Pending status and went on being
    # shown as the owner's next visit days after it had passed.
    upcoming = [
        a
        for a in rows
        if a.slot is not None
        and a.slot.slot_date
        and a.slot.slot_date >= today
        and a.cancelled_at is None
    ]
    if not upcoming:
        return None

    appt = min(upcoming, key=lambda a: (a.slot.slot_date, a.slot.slot_time))
    slot = appt.slot
    return {
        "appointment_id": str(appt.id),
        "slot_id": str(slot.id),
        "store_id": str(slot.store_id) if slot.store_id else None,
        "status": _status(appt.status),
        "date": slot.slot_date.isoformat(),
        "time": _hhmm(slot.slot_time),
        "service_type": appt.service_type or "routine",
        "leave_by_time": _hhmm(appt.leave_by_time),
        "drive_minutes": appt.drive_minutes,
        "pickup_drop": bool(appt.pickup_drop),
        "benefits": list(appt.benefits_json or []),
        "days_away": (slot.slot_date - today).days,
    }


# ── the answer ────────────────────────────────────────────────────────────────


async def service_due(db: AsyncSession, *, vehicle, twin, today: date) -> dict:
    """When the next scheduled service is due, and why.

    `limit` is "distance" or "time" — whichever interval runs out first — and
    `due_from`/`due_to` bracket the day it lands on. When the service is already
    overdue the range runs from the day it fell due to today, and
    `days_remaining` goes negative.
    """
    # A booking whose day has gone by is settled before anything is read off
    # it, so the plan never shows last week's visit as still coming.
    from app.services.scheduling import settle_past_bookings

    await settle_past_bookings(db, vehicle_id=vehicle.id, today=today)

    pace = daily_km(vehicle, twin)
    odometer_km = await odometer_estimate(db, vehicle=vehicle, twin=twin, today=today)
    repair_orders = await _repair_orders(db, vehicle.id)
    last_date, last_km = _last_service(repair_orders, vehicle)

    base_km = last_km if last_km is not None else int(vehicle.odometer_at_delivery or 0)
    due_km = base_km + SERVICE_INTERVAL_KM
    km_remaining = due_km - odometer_km

    # Limit one: distance. How many days of this owner's driving is that away?
    days_by_distance: int | None = None
    date_by_distance: date | None = None
    if pace > 0:
        days_by_distance = int(round(km_remaining / pace))
        date_by_distance = today + timedelta(days=days_by_distance)

    # Limit two: time, a fixed interval from the last visit.
    days_by_time: int | None = None
    date_by_time: date | None = None
    if last_date is not None:
        date_by_time = last_date + timedelta(days=SERVICE_INTERVAL_DAYS)
        days_by_time = (date_by_time - today).days

    if days_by_distance is None and days_by_time is None:
        # Nothing to go on at all: treat a full interval ahead as the estimate.
        days_by_distance = int(SERVICE_INTERVAL_KM / DEFAULT_DAILY_KM)
        date_by_distance = today + timedelta(days=days_by_distance)

    if days_by_time is None:
        limit = "distance"
    elif days_by_distance is None:
        limit = "time"
    else:
        limit = "distance" if days_by_distance <= days_by_time else "time"

    days_remaining = days_by_distance if limit == "distance" else days_by_time
    rule_ids = [f"service.due_by_{limit}"]

    # The range. A distance estimate widens with how far off it is, because the
    # pace it rests on is itself a guess; a time limit gets a booking window.
    if days_remaining <= 0:
        due_from = today + timedelta(days=days_remaining)
        due_to = today
    else:
        if limit == "distance":
            spread = max(int(days_remaining * PACE_SPREAD), MIN_RANGE_DAYS)
        else:
            spread = TIME_WINDOW_DAYS
        due_from = today + timedelta(days=max(days_remaining - spread, 0))
        due_to = today + timedelta(days=days_remaining + spread)

    booked = await booked_appointment(db, vehicle_id=vehicle.id, today=today)
    if booked is not None:
        rule_ids.append("service.already_booked")

    overdue = days_remaining <= 0
    return {
        # the shared answer
        "due_from": due_from.isoformat(),
        "due_to": due_to.isoformat(),
        "due_km": int(due_km),
        "limit": limit,
        "odometer_km": int(odometer_km),
        "km_remaining": int(km_remaining),
        "days_remaining": int(days_remaining),
        "booked": booked,
        "rule_ids": rule_ids,
        # the working, so a screen or an advisor can show it
        "overdue": overdue,
        "interval_km": SERVICE_INTERVAL_KM,
        "interval_days": SERVICE_INTERVAL_DAYS,
        "daily_km": round(pace, 1),
        "last_service_date": last_date.isoformat() if last_date else None,
        "last_service_km": base_km,
        "due_by_distance": date_by_distance.isoformat() if date_by_distance else None,
        "due_by_time": date_by_time.isoformat() if date_by_time else None,
        "headline": _headline(
            booked=booked,
            overdue=overdue,
            due_from=due_from,
            due_to=due_to,
            km_remaining=km_remaining,
            limit=limit,
        ),
        "plain": explain(rule_ids),
    }


def _headline(
    *,
    booked: dict | None,
    overdue: bool,
    due_from: date,
    due_to: date,
    km_remaining: int,
    limit: str,
) -> str:
    """One sentence the owner reads, identical in chat, on Home and in the console."""
    if booked is not None:
        when = date.fromisoformat(booked["date"])
        at = f" at {booked['time']}" if booked["time"] else ""
        return f"Service booked for {when.strftime('%d %b')}{at}."
    if overdue:
        return (
            f"Service was due around {due_from.strftime('%d %b %Y')} — "
            f"about {abs(km_remaining):,} km past the interval."
        )
    window = f"{due_from.strftime('%d %b')} and {due_to.strftime('%d %b %Y')}"
    if limit == "distance":
        return (
            f"Next service is due between {window} — about {km_remaining:,} km away "
            "at the rate you drive."
        )
    return f"Next service is due between {window} — 12 months since the last one."
