"""Booking slots, which store, and the day-before leave-by sum.

The audit's service findings all came from the same hole: booking was a date
and nothing else. There were no real time slots, so two bookings could land on
the same day; no store was ever chosen for the owner, so a car that moved city
kept being sent back to the store that sold it; the day-before note had no
leave-by time and no way to navigate; and loyalty tier never touched a booking,
so a gold owner paid for pickup and drop.

This module holds every one of those sums so the API layer stays thin and the
staff console can reuse the same answers.

Store coordinates: `stores` has no latitude/longitude column and this module
does not add one. A dealer who wants exact pins puts them in `tenant_settings`
under the key `store_geo` as `{"<store_id>": {"lat": .., "lon": ..}}`; with no
row we fall back to the city centre from `CITY_COORDS`. Either way the number
we show the owner is a city-speed estimate, never a routed time.
"""
from __future__ import annotations

import math
import urllib.parse
import uuid
from datetime import date, datetime, time, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai import LoyaltyAccount, MessageOutbox, Proposal
from app.models.engine import TenantSetting
from app.models.owner import Customer
from app.models.service import Appointment, AppointmentStatus, RepairOrder, WorkshopSlot
from app.models.store import Store
from app.models.vehicle import Vehicle
from app.services.clock import real_now

# A workshop day: hourly slots from 9:00, the last one starting at 16:00 so
# every slot is finished by closing time.
OPEN_HOUR = 9
CLOSE_HOUR = 17
SLOT_MINUTES = 60

LIVE_APPOINTMENT_STATUSES = (AppointmentStatus.pending, AppointmentStatus.confirmed)

# Sunday. `date.weekday()` counts Monday as 0.
CLOSED_WEEKDAY = 6

# City driving, not a routed time. 30 km/h is what Indian metro traffic
# actually averages, and the owner sees it as an estimate.
CITY_SPEED_KMPH = 30.0

# Leave-by is drive time plus this, so the owner is not walking in at the hour.
LEAVE_BY_BUFFER_MINUTES = 10

# Used when we know owner and store share a city but have no coordinates for
# either: better a rough leave-by than none at all, which is what the audit hit.
SAME_CITY_DRIVE_MINUTES = 20

# tenant_settings key holding per-store pins.
STORE_GEO_KEY = "store_geo"

# City centres, for distance only. Enough to rank stores and estimate a drive.
CITY_COORDS: dict[str, tuple[float, float]] = {
    "mumbai": (19.0760, 72.8777),
    "navi mumbai": (19.0330, 73.0297),
    "thane": (19.2183, 72.9781),
    "pune": (18.5204, 73.8567),
    "pimpri-chinchwad": (18.6279, 73.8009),
    "nashik": (19.9975, 73.7898),
    "nagpur": (21.1458, 79.0882),
    "aurangabad": (19.8762, 75.3433),
    "delhi": (28.6139, 77.2090),
    "new delhi": (28.6139, 77.2090),
    "gurugram": (28.4595, 77.0266),
    "gurgaon": (28.4595, 77.0266),
    "noida": (28.5355, 77.3910),
    "faridabad": (28.4089, 77.3178),
    "ghaziabad": (28.6692, 77.4538),
    "bengaluru": (12.9716, 77.5946),
    "bangalore": (12.9716, 77.5946),
    "mysuru": (12.2958, 76.6394),
    "hyderabad": (17.3850, 78.4867),
    "secunderabad": (17.4399, 78.4983),
    "chennai": (13.0827, 80.2707),
    "coimbatore": (11.0168, 76.9558),
    "kochi": (9.9312, 76.2673),
    "thiruvananthapuram": (8.5241, 76.9366),
    "kolkata": (22.5726, 88.3639),
    "ahmedabad": (23.0225, 72.5714),
    "surat": (21.1702, 72.8311),
    "vadodara": (22.3072, 73.1812),
    "rajkot": (22.3039, 70.8022),
    "jaipur": (26.9124, 75.7873),
    "lucknow": (26.8467, 80.9462),
    "kanpur": (26.4499, 80.3319),
    "indore": (22.7196, 75.8577),
    "bhopal": (23.2599, 77.4126),
    "chandigarh": (30.7333, 76.7794),
    "ludhiana": (30.9010, 75.8573),
    "patna": (25.5941, 85.1376),
    "bhubaneswar": (20.2961, 85.8245),
    "guwahati": (26.1445, 91.7362),
    "visakhapatnam": (17.6868, 83.2185),
    "goa": (15.2993, 74.1240),
    "panaji": (15.4909, 73.8278),
}

# Tier benefits, lowest first. Each tier lists only what it adds; a tier earns
# everything below it too, which is what `benefits_for_tier` builds.
TIER_ORDER = ["bronze", "silver", "gold", "platinum"]

TIER_BENEFITS: dict[str, list[dict]] = {
    "bronze": [],
    "silver": [
        {"code": "labour_discount", "label": "10% off labour", "value": "10%"},
    ],
    "gold": [
        {"code": "pickup_drop", "label": "Free pickup and drop", "value": "included"},
    ],
    "platinum": [
        {"code": "free_wash", "label": "Free wash", "value": "included"},
    ],
}

# The supersede key every service reminder for one owner carries, so a booking
# can cancel the lot. The spec's format is service-reminder:<customer_id>:<cycle>.
REMINDER_KEY_PREFIX = "service-reminder"

# Appointment statuses that hold a slot and block a second booking.
LIVE_STATUSES = (AppointmentStatus.pending, AppointmentStatus.confirmed)

# How near another booking has to be before a new one is a duplicate.
DUPLICATE_WINDOW_DAYS = 7


# ------------------------------------------------------------------ geography


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in km."""
    radius = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    d_lat = p2 - p1
    d_lon = math.radians(lon2 - lon1)
    a = math.sin(d_lat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(d_lon / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(a))


def drive_minutes_for_km(distance_km: float) -> int:
    """City-speed estimate, never below a minute for a store down the road."""
    return max(1, int(round((distance_km / CITY_SPEED_KMPH) * 60)))


def city_coords(city: str | None) -> tuple[float, float] | None:
    if not city:
        return None
    return CITY_COORDS.get(city.strip().lower())


async def _store_pins(db: AsyncSession, tenant_id: uuid.UUID | None) -> dict[str, dict]:
    """Dealer-supplied store pins from tenant_settings, if any."""
    if tenant_id is None:
        return {}
    row = (
        await db.execute(
            select(TenantSetting).where(
                TenantSetting.tenant_id == tenant_id, TenantSetting.key == STORE_GEO_KEY
            )
        )
    ).scalar_one_or_none()
    return dict(row.value_json or {}) if row else {}


def _pin_for(pins: dict[str, dict], store: Store) -> tuple[float, float] | None:
    pin = pins.get(str(store.id))
    if not isinstance(pin, dict):
        return None
    lat, lon = pin.get("lat"), pin.get("lon")
    if lat is None or lon is None:
        return None
    try:
        return float(lat), float(lon)
    except (TypeError, ValueError):
        return None


async def store_coords(db: AsyncSession, store: Store) -> tuple[float, float] | None:
    """Where a store is: the dealer's pin first, else its city centre."""
    pins = await _store_pins(db, store.tenant_id)
    return _pin_for(pins, store) or city_coords(store.city)


async def nearest_store(
    db: AsyncSession, *, tenant_id: uuid.UUID, latitude: float, longitude: float
) -> tuple[Store, float]:
    """The tenant's closest store to a point, and the drive minutes to it.

    Stores we cannot place on the map are still candidates — they just rank
    last, so an unplaceable store is never silently dropped from the group.
    """
    stores = list(
        (await db.execute(select(Store).where(Store.tenant_id == tenant_id))).scalars()
    )
    if not stores:
        raise LookupError("No store available to book at")

    pins = await _store_pins(db, tenant_id)
    best: Store | None = None
    best_km: float | None = None
    for store in stores:
        point = _pin_for(pins, store) or city_coords(store.city)
        if point is None:
            continue
        distance = haversine_km(latitude, longitude, point[0], point[1])
        if best_km is None or distance < best_km:
            best, best_km = store, distance

    if best is None or best_km is None:
        return stores[0], float(SAME_CITY_DRIVE_MINUTES)
    return best, float(drive_minutes_for_km(best_km))


async def resolve_store(db: AsyncSession, *, customer: Customer, vehicle: Vehicle) -> Store:
    """Which store this car gets booked at.

    A car is not tied to a store, so: the one that last serviced it, else the
    one nearest the owner's address, else the first store in the group. The
    nearest-store step is the audit's missing "address-based store switch" —
    an owner who moved city stops being sent back across the country.
    """
    store_id = (
        await db.execute(
            select(RepairOrder.store_id)
            .where(RepairOrder.vehicle_id == vehicle.id)
            .order_by(RepairOrder.open_date.desc().nullslast())
            .limit(1)
        )
    ).scalar_one_or_none()
    if store_id is not None:
        store = await db.get(Store, store_id)
        if store is not None:
            return store

    if customer.latitude is not None and customer.longitude is not None:
        store, _ = await nearest_store(
            db,
            tenant_id=customer.tenant_id,
            latitude=customer.latitude,
            longitude=customer.longitude,
        )
        return store

    store = (
        await db.execute(
            select(Store).where(Store.tenant_id == customer.tenant_id).limit(1)
        )
    ).scalar_one_or_none()
    if store is None:
        raise LookupError("No store available to book at")
    return store


async def drive_minutes_between(
    db: AsyncSession, *, store: Store, customer: Customer
) -> int | None:
    """Estimated minutes from the owner's address to the store."""
    there = await store_coords(db, store)
    if there is not None and customer.latitude is not None and customer.longitude is not None:
        return drive_minutes_for_km(
            haversine_km(customer.latitude, customer.longitude, there[0], there[1])
        )

    here = city_coords(customer.city)
    if there is not None and here is not None:
        return drive_minutes_for_km(haversine_km(here[0], here[1], there[0], there[1]))

    if customer.city and store.city and customer.city.strip().lower() == store.city.strip().lower():
        return SAME_CITY_DRIVE_MINUTES
    return None


def maps_url(store: Store) -> str:
    """A Google Maps directions link to the store.

    The day-before note had nowhere to tap; this is what it taps. A street
    address is what an owner wants to see in the sheet, so it wins; with no
    address we send coordinates, because a bare city name routes to a city
    centre and tells the owner nothing.
    """
    if store.address:
        destination = ", ".join(p for p in (store.address, store.city) if p)
    else:
        point = city_coords(store.city)
        if point is not None:
            destination = f"{point[0]},{point[1]}"
        else:
            destination = store.city or store.name or "service centre"
    return (
        "https://www.google.com/maps/dir/?api=1&destination="
        + urllib.parse.quote(destination, safe="")
    )


async def leave_by(
    db: AsyncSession, *, slot: WorkshopSlot, store: Store, customer: Customer
) -> tuple[time | None, int | None]:
    """When to set off, and the drive estimate it came from.

    Drive time plus a ten-minute buffer, counted back from the slot. Returns
    `(None, None)` when we cannot place either end — better an honest blank
    than a made-up time.
    """
    minutes = await drive_minutes_between(db, store=store, customer=customer)
    if minutes is None or slot is None or slot.slot_time is None:
        return None, minutes
    anchor = datetime.combine(slot.slot_date or date.today(), slot.slot_time)
    return (anchor - timedelta(minutes=minutes + LEAVE_BY_BUFFER_MINUTES)).time(), minutes


# ---------------------------------------------------------------------- slots


def _day_times() -> list[time]:
    return [time(h, 0) for h in range(OPEN_HOUR, CLOSE_HOUR) if h + SLOT_MINUTES // 60 <= CLOSE_HOUR]


def is_open(day: date) -> bool:
    return day.weekday() != CLOSED_WEEKDAY


async def _taken_slot_ids(db: AsyncSession, slot_ids: list[uuid.UUID]) -> set[uuid.UUID]:
    """Slots a live appointment already holds, whatever `is_available` says."""
    if not slot_ids:
        return set()
    rows = await db.execute(
        select(Appointment.slot_id).where(
            Appointment.slot_id.in_(slot_ids), Appointment.status.in_(LIVE_STATUSES)
        )
    )
    return set(rows.scalars())


# A slot has to be far enough ahead to drive to. At 6:22 pm the picker was
# still offering that morning's 9:00, which no owner can take.
BOOKING_LEAD_MINUTES = 90


async def find_slots(
    db: AsyncSession,
    *,
    store_id: uuid.UUID,
    from_date: date,
    days: int = 14,
    now: datetime | None = None,
) -> list[dict]:
    """Real bookable slots for a store over a window.

    Any open day in the window that has no slots yet gets a full 9:00–17:00
    board generated once, so the owner always sees times instead of the old
    "pick a date and hope". Sundays are skipped and anything already taken is
    left out.
    """
    window = [from_date + timedelta(days=i) for i in range(max(days, 1))]
    open_days = [d for d in window if is_open(d)]
    if not open_days:
        return []
    first, last = open_days[0], open_days[-1]

    existing = list(
        (
            await db.execute(
                select(WorkshopSlot)
                .where(
                    WorkshopSlot.store_id == store_id,
                    WorkshopSlot.slot_date >= first,
                    WorkshopSlot.slot_date <= last,
                )
                .order_by(WorkshopSlot.slot_date, WorkshopSlot.slot_time)
            )
        ).scalars()
    )
    have_slots = {s.slot_date for s in existing}

    created: list[WorkshopSlot] = []
    for day in open_days:
        if day in have_slots:
            continue
        for at in _day_times():
            slot = WorkshopSlot(
                store_id=store_id,
                slot_date=day,
                slot_time=at,
                duration_minutes=SLOT_MINUTES,
                is_available=True,
            )
            db.add(slot)
            created.append(slot)
    if created:
        await db.flush()

    candidates = [s for s in existing + created if is_open(s.slot_date) and s.is_available]
    taken = await _taken_slot_ids(db, [s.id for s in candidates])

    free = [s for s in candidates if s.id not in taken]
    if now is not None:
        cutoff_day = now.date()
        cutoff_time = (now + timedelta(minutes=BOOKING_LEAD_MINUTES)).time()
        free = [
            s
            for s in free
            if s.slot_date > cutoff_day
            or (s.slot_date == cutoff_day and s.slot_time and s.slot_time >= cutoff_time)
        ]
    free.sort(key=lambda s: (s.slot_date, s.slot_time))
    return [slot_dict(s) for s in free]


def slot_dict(slot: WorkshopSlot) -> dict:
    return {
        "slot_id": str(slot.id),
        "date": slot.slot_date.isoformat() if slot.slot_date else None,
        "time": slot.slot_time.strftime("%H:%M") if slot.slot_time else None,
        "duration_minutes": slot.duration_minutes or SLOT_MINUTES,
    }


async def take_slot(db: AsyncSession, slot: WorkshopSlot) -> None:
    slot.is_available = False
    await db.flush()


async def release_slot(db: AsyncSession, slot: WorkshopSlot | None) -> None:
    if slot is not None:
        slot.is_available = True
        await db.flush()


async def ensure_slot(
    db: AsyncSession, *, store_id: uuid.UUID, day: date, slot_id: uuid.UUID | None = None
) -> WorkshopSlot:
    """The slot a booking will use: the one asked for, else the first free one
    that day, else a fresh 9:00 slot so a booking never fails on a closed day.
    """
    if slot_id is not None:
        slot = await db.get(WorkshopSlot, slot_id)
        if slot is None or slot.store_id != store_id:
            raise LookupError("Slot not found at this store")
        taken = await _taken_slot_ids(db, [slot.id])
        if not slot.is_available or slot.id in taken:
            raise ValueError("That time has just been taken")
        return slot

    free = await find_slots(db, store_id=store_id, from_date=day, days=1)
    if free:
        slot = await db.get(WorkshopSlot, uuid.UUID(free[0]["slot_id"]))
        if slot is not None:
            return slot

    slot = WorkshopSlot(
        store_id=store_id,
        slot_date=day,
        slot_time=time(OPEN_HOUR, 0),
        duration_minutes=SLOT_MINUTES,
        is_available=True,
    )
    db.add(slot)
    await db.flush()
    return slot


# -------------------------------------------------------------- tier benefits


def benefits_for_tier(tier: str | None) -> list[dict]:
    """Everything a tier earns, its lower tiers included."""
    name = (tier or "bronze").strip().lower()
    if name not in TIER_ORDER:
        return []
    earned: list[dict] = []
    for step in TIER_ORDER[: TIER_ORDER.index(name) + 1]:
        earned.extend({**b, "tier": step} for b in TIER_BENEFITS[step])
    return earned


async def apply_tier_benefits(db: AsyncSession, *, customer: Customer) -> list[dict]:
    """The benefits this owner's loyalty tier earns on a visit.

    The audit found tier was stored and never used: a gold owner was quoted
    for pickup and drop they already have. The caller stores this on the
    appointment's `benefits_json`, so the booking screen and the invoice read
    the same list.
    """
    account = (
        await db.execute(
            select(LoyaltyAccount).where(LoyaltyAccount.customer_id == customer.id)
        )
    ).scalar_one_or_none()
    return benefits_for_tier(account.tier if account else "bronze")


def has_benefit(benefits: list[dict] | None, code: str) -> bool:
    return any((b or {}).get("code") == code for b in (benefits or []))


# ------------------------------------------------------------------ reminders


def reminder_supersede_key(customer_id: uuid.UUID, cycle: str) -> str:
    """`service-reminder:<customer_id>:<cycle>` — the spec's format."""
    return f"{REMINDER_KEY_PREFIX}:{customer_id}:{cycle}"


def reminder_key_prefix(customer_id: uuid.UUID) -> str:
    """Matches every service-reminder cycle for one owner."""
    return f"{REMINDER_KEY_PREFIX}:{customer_id}:"


def service_cycle(due_date: date | None, fallback: date) -> str:
    """The cycle a reminder or booking belongs to: the due date it is about."""
    return (due_date or fallback).isoformat()


async def cancel_pending_reminders(
    db: AsyncSession, *, customer_id: uuid.UUID, supersede_key: str
) -> int:
    """Pull every reminder still waiting behind a key.

    `booking.created` calls this: once the owner has booked, a queued "your
    service is due" note is wrong, and the audit caught it going out anyway.
    A key ending in `:` is treated as a prefix, which is how a booking clears
    every cycle at once.

    Returns how many rows were cancelled.
    """
    prefix = supersede_key.endswith(":")

    def _match(column):
        return column.like(f"{supersede_key}%") if prefix else (column == supersede_key)

    stamp = real_now()
    cancelled = 0

    outbox = list(
        (
            await db.execute(
                select(MessageOutbox).where(
                    MessageOutbox.customer_id == customer_id,
                    MessageOutbox.status == "queued",
                    _match(MessageOutbox.supersede_key),
                )
            )
        ).scalars()
    )
    for row in outbox:
        row.status = "cancelled"
        row.cancelled_at = stamp
        cancelled += 1

    proposals = list(
        (
            await db.execute(
                select(Proposal).where(
                    Proposal.customer_id == customer_id,
                    Proposal.status == "pending",
                    _match(Proposal.supersede_key),
                )
            )
        ).scalars()
    )
    for row in proposals:
        row.status = "cancelled"
        row.rejection_reason = "Superseded by a booking"
        cancelled += 1

    if cancelled:
        await db.flush()
    return cancelled


# ---------------------------------------------------- duplicate booking guard


async def existing_booking_near(
    db: AsyncSession, *, vehicle_id: uuid.UUID, target: date, days: int = DUPLICATE_WINDOW_DAYS
) -> tuple[Appointment, WorkshopSlot] | None:
    """A live booking for this car within `days` either side of a date.

    This is the audit's "a second booking for the same day is allowed".
    """
    row = (
        await db.execute(
            select(Appointment, WorkshopSlot)
            .join(WorkshopSlot, Appointment.slot_id == WorkshopSlot.id)
            .where(
                Appointment.vehicle_id == vehicle_id,
                Appointment.status.in_(LIVE_STATUSES),
                WorkshopSlot.slot_date >= target - timedelta(days=days),
                WorkshopSlot.slot_date <= target + timedelta(days=days),
            )
            .order_by(WorkshopSlot.slot_date)
            .limit(1)
        )
    ).first()
    return (row[0], row[1]) if row else None


async def settle_past_bookings(
    db: AsyncSession, *, vehicle_id: uuid.UUID, today: date
) -> int:
    """Close out bookings whose day has gone by.

    A booking that stays Pending forever is how the plan came to show a visit
    from two days ago as still upcoming. The day passes, so the booking is
    either something that happened — there is a repair order around that date
    — or something the owner did not come to. Returns how many were settled.
    """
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
        ).scalars()
    )
    past = [a for a in rows if a.slot and a.slot.slot_date and a.slot.slot_date < today]
    if not past:
        return 0

    visit_days = {
        d
        for (d,) in (
            await db.execute(
                select(func.coalesce(RepairOrder.close_date, RepairOrder.open_date)).where(
                    RepairOrder.vehicle_id == vehicle_id
                )
            )
        ).all()
        if d is not None
    }

    for appt in past:
        day = appt.slot.slot_date
        came = any(abs((day - v).days) <= 1 for v in visit_days)
        appt.status = AppointmentStatus.completed if came else AppointmentStatus.no_show
    await db.flush()
    return len(past)
