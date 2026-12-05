"""Part wear that knows about age, not only distance.

The audit's finding here was blunt: wear was computed from the odometer alone,
so a car driven 6,000 km a year had its battery "due" in 2036 and its brake
fluid some time in 2041. Nothing in a car works that way — rubber hardens,
fluid absorbs water and a battery's plates sulphate whether or not anybody
drives it.

So every part carries two limits: a distance and an age in months. Whichever
arrives first decides, and the dict says which one it was (`limit`). On top of
that, the distance limit is stretched or shortened by how this owner actually
drives, and any reading a workshop took — tyre tread or pad thickness in mm —
overrides the model for that part, because a measurement beats an estimate.

`build_part_health` is the one entry point; another module imports it by name.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.engine import PartReading
from app.models.service import RepairOrder, RepairOrderStatus
from app.models.vehicle import Vehicle

# The car diagram's dot positions, carried over verbatim from the table the
# journey service used to hold (`PART_POSITIONS`), so the vehicle profile
# diagram keeps every part exactly where owners already saw it. Part health
# moved out of that module, and the table came with it — the values are
# unchanged.
PART_POSITIONS = {
    "tyre_front_left": {"x": 0.22, "y": 0.30},
    "tyre_front_right": {"x": 0.78, "y": 0.30},
    "tyre_rear_left": {"x": 0.22, "y": 0.76},
    "tyre_rear_right": {"x": 0.78, "y": 0.76},
    "front_brake_pads": {"x": 0.50, "y": 0.22},
    "rear_brake_pads": {"x": 0.50, "y": 0.84},
    "battery": {"x": 0.35, "y": 0.14},
    "air_filter": {"x": 0.65, "y": 0.14},
    "cabin_filter": {"x": 0.50, "y": 0.50},
    "wipers": {"x": 0.50, "y": 0.34},
    "clutch": {"x": 0.42, "y": 0.60},
    "suspension": {"x": 0.60, "y": 0.60},
}

# ── Limits ────────────────────────────────────────────────────────────────────
#
# (distance in km, age in months). Indian-market intervals: short city trips,
# dust, heat and humidity all push the time limit in front of the distance one
# for the cheap consumables, which is exactly the case the old code missed.
PART_LIMITS: dict[str, tuple[int, int]] = {
    "brake_pads": (40_000, 48),
    "tyre_front": (50_000, 60),
    "tyre_rear": (55_000, 60),
    "battery": (60_000, 42),
    "air_filter": (15_000, 12),
    "cabin_filter": (20_000, 12),
    "engine_oil": (10_000, 12),
    "coolant": (60_000, 48),
    "brake_fluid": (40_000, 24),
    "wipers": (20_000, 12),
    "clutch": (80_000, 84),
    "suspension": (70_000, 72),
}

PART_LABELS: dict[str, str] = {
    "brake_pads": "Brake pads",
    "tyre_front": "Front tyres",
    "tyre_rear": "Rear tyres",
    "battery": "Battery",
    "air_filter": "Engine air filter",
    "cabin_filter": "Cabin air filter",
    "engine_oil": "Engine oil",
    "coolant": "Coolant",
    "brake_fluid": "Brake fluid",
    "wipers": "Wiper blades",
    "clutch": "Clutch",
    "suspension": "Suspension",
}

# What the owner can do about it, as a machine key the app routes on plus the
# words on the button.
PART_ACTIONS: dict[str, tuple[str, str]] = {
    "brake_pads": ("book_brake_check", "Book a brake check"),
    "tyre_front": ("book_tyre_check", "Book a tyre check"),
    "tyre_rear": ("book_tyre_check", "Book a tyre check"),
    "battery": ("book_battery_test", "Book a battery test"),
    "air_filter": ("add_to_next_service", "Add to your next service"),
    "cabin_filter": ("add_to_next_service", "Add to your next service"),
    "engine_oil": ("book_oil_change", "Book an oil change"),
    "coolant": ("book_coolant_change", "Book a coolant change"),
    "brake_fluid": ("book_brake_fluid_change", "Book a brake fluid change"),
    "wipers": ("replace_wipers", "Replace the wiper blades"),
    "clutch": ("book_clutch_inspection", "Book a clutch inspection"),
    "suspension": ("book_suspension_check", "Book a suspension check"),
}

NO_ACTION = ("none", "Nothing needed yet")

STATUS_LABELS = {
    "good": "Good",
    "watch_soon": "Watch soon",
    "due": "Due now",
}

# Parts a workshop measures with a gauge, and the span between a new part and
# the point where it must be replaced.
MEASURED: dict[str, dict[str, float]] = {
    "tyre_front": {"new": 8.0, "limit": 1.6, "unit": "mm"},
    "tyre_rear": {"new": 8.0, "limit": 1.6, "unit": "mm"},
    "brake_pads": {"new": 10.0, "limit": 3.0, "unit": "mm"},
}

# A reading may be filed under a more specific key than the card uses — one
# tyre rather than the axle, the front pads rather than "brake pads".
READING_ALIASES: dict[str, tuple[str, ...]] = {
    "tyre_front": ("tyre_front", "tyre_front_left", "tyre_front_right"),
    "tyre_rear": ("tyre_rear", "tyre_rear_left", "tyre_rear_right"),
    "brake_pads": ("brake_pads", "front_brake_pads", "rear_brake_pads"),
}

# Consumables that start their life again at every scheduled service, so their
# clock runs from the last visit and not from the day the car was delivered.
SERVICE_RESET = frozenset(
    {"engine_oil", "air_filter", "cabin_filter", "wipers", "brake_fluid", "coolant"}
)

# The dealer's warranty never covered wear items — the warranty screen already
# says so in those words. Only suspension and steering components are claimable,
# so a part-health card must not imply the rest are free.
WARRANTY_EXCLUDED = frozenset(set(PART_LIMITS) - {"suspension"})

# Positions for the three fluids, which the vehicle profile diagram did not
# carry before. Everything else reuses PART_POSITIONS unchanged.
EXTRA_POSITIONS = {
    "engine_oil": {"x": 0.50, "y": 0.14},
    "coolant": {"x": 0.65, "y": 0.22},
    "brake_fluid": {"x": 0.35, "y": 0.22},
}

POSITION_SOURCE = {
    "brake_pads": "front_brake_pads",
    "tyre_front": "tyre_front_left",
    "tyre_rear": "tyre_rear_left",
}

DAYS_PER_MONTH = 30.44


# ── Small helpers ─────────────────────────────────────────────────────────────


def _months_between(start: date, end: date) -> float:
    months = (end.year - start.year) * 12 + (end.month - start.month)
    return max(months + (end.day - start.day) / DAYS_PER_MONTH, 0.0)


def _position(key: str) -> dict:
    src = POSITION_SOURCE.get(key, key)
    if src in PART_POSITIONS:
        return dict(PART_POSITIONS[src])
    return dict(EXTRA_POSITIONS.get(key, {"x": 0.5, "y": 0.5}))


def _status(pct: float) -> str:
    if pct >= 0.9:
        return "due"
    if pct >= 0.7:
        return "watch_soon"
    return "good"


def _twin_value(twin, attr: str, default: float) -> float:
    value = getattr(twin, attr, None) if twin is not None else None
    return float(value) if value is not None else default


def _km_multiplier(key: str, twin) -> float:
    """How far this owner's driving stretches or shortens the distance limit.

    Motorway kilometres are easy on brake pads and hard on tyres; broken roads
    punish tyres and suspension; stop-and-go traffic eats pads and the clutch.
    Age limits are untouched — a calendar does not care how you drive.
    """
    highway = min(max(_twin_value(twin, "highway_ratio", 0.5), 0.0), 1.0)
    rough = min(max(_twin_value(twin, "rough_road_exposure", 0.0), 0.0), 1.0)
    traffic = (getattr(twin, "traffic_intensity", None) if twin is not None else None) or (
        "heavy" if highway < 0.35 else "light" if highway > 0.7 else "moderate"
    )
    traffic_load = {"heavy": 1.0, "moderate": 0.5, "light": 0.15}.get(str(traffic).lower(), 0.5)

    m = 1.0
    if key == "brake_pads":
        m += highway * 0.40 - traffic_load * 0.30
    if key in ("tyre_front", "tyre_rear"):
        m -= highway * 0.12 + rough * 0.28
    if key == "suspension":
        m -= rough * 0.35
    if key == "clutch":
        m -= traffic_load * 0.25
    if key in ("air_filter", "cabin_filter"):
        m -= rough * 0.20
    return min(max(m, 0.55), 1.45)


def _date_range(today: date, days_out: float) -> dict:
    """A from/to window, never a single date — these are estimates."""
    days_out = max(days_out, 0.0)
    low = int(days_out * 0.85)
    high = int(days_out * 1.15) + 3
    return {
        "from": (today + timedelta(days=low)).isoformat(),
        "to": (today + timedelta(days=high)).isoformat(),
    }


def _daily_km(vehicle: Vehicle, twin) -> float:
    avg = getattr(twin, "avg_daily_km", None) if twin is not None else None
    if avg:
        return max(float(avg), 1.0)
    return max(float(getattr(vehicle, "estimated_daily_km", None) or 20.0), 1.0)


async def _latest_readings(db: AsyncSession, vehicle_id) -> dict[str, list[PartReading]]:
    """Every reading for the car, newest first, grouped by part key."""
    rows = list(
        (
            await db.execute(
                select(PartReading)
                .where(PartReading.vehicle_id == vehicle_id)
                .order_by(PartReading.measured_on.desc(), PartReading.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    grouped: dict[str, list[PartReading]] = defaultdict(list)
    for row in rows:
        grouped[row.part_key].append(row)
    return grouped


def _readings_for(grouped: dict[str, list[PartReading]], key: str) -> list[PartReading]:
    out: list[PartReading] = []
    for alias in READING_ALIASES.get(key, (key,)):
        out.extend(grouped.get(alias, []))
    out.sort(key=lambda r: (r.measured_on, r.odometer_km or 0), reverse=True)
    return out


async def _last_service(db: AsyncSession, vehicle_id):
    return (
        await db.execute(
            select(RepairOrder)
            .where(
                RepairOrder.vehicle_id == vehicle_id,
                RepairOrder.status == RepairOrderStatus.closed,
            )
            .order_by(RepairOrder.close_date.desc().nullslast())
            .limit(1)
        )
    ).scalar_one_or_none()


def _warranty_covered(vehicle: Vehicle, key: str, check_from: date, odo_at_check: int) -> bool:
    if key in WARRANTY_EXCLUDED:
        return False
    expiry = getattr(vehicle, "warranty_expiry_date", None)
    if expiry is not None and check_from > expiry:
        return False
    limit_km = getattr(vehicle, "warranty_distance_km", None)
    if limit_km is not None and odo_at_check > int(limit_km):
        return False
    return expiry is not None or limit_km is not None


# ── The build ─────────────────────────────────────────────────────────────────


async def build_part_health(
    db: AsyncSession,
    *,
    vehicle: Vehicle,
    twin,
    odometer_km: int,
    today: date,
) -> list[dict]:
    """One card per part: status word, how much life is used, what the workshop
    last measured, what it probably reads today, when to look at it and whether
    the warranty would pay.

    `today` comes from the demo clock, never from `date.today()`, so the whole
    app agrees on the date when a judge nudges the clock forward.
    """
    odometer_km = int(odometer_km or 0)
    daily = _daily_km(vehicle, twin)
    grouped = await _latest_readings(db, vehicle.id)
    last_ro = await _last_service(db, vehicle.id)

    delivery_date = getattr(vehicle, "delivery_date", None) or getattr(
        vehicle, "purchase_date", None
    ) or today
    delivery_odo = int(getattr(vehicle, "odometer_at_delivery", None) or 0)

    service_date = (last_ro.close_date or last_ro.open_date) if last_ro else None
    service_odo = last_ro.odometer_in if last_ro else None

    cards: list[dict] = []
    for key, (km_limit_base, month_limit) in PART_LIMITS.items():
        km_limit = int(km_limit_base * _km_multiplier(key, twin))

        # Where this part's life started: the last service for the consumables
        # that get replaced there, otherwise the day the car was handed over.
        if key in SERVICE_RESET and service_date is not None:
            since_date = service_date
            since_odo = int(service_odo if service_odo is not None else delivery_odo)
        else:
            since_date = delivery_date
            since_odo = delivery_odo

        readings = _readings_for(grouped, key)
        latest = readings[0] if readings else None

        # A reading moves the start of the clock to the day it was taken.
        if latest is not None and latest.measured_on and latest.measured_on > since_date:
            since_date = latest.measured_on
            if latest.odometer_km:
                since_odo = int(latest.odometer_km)

        km_used = max(odometer_km - since_odo, 0)
        age_months = _months_between(since_date, today)

        distance_pct = km_used / km_limit if km_limit > 0 else 0.0
        age_pct = age_months / month_limit if month_limit > 0 else 0.0

        km_remaining = max(km_limit - km_used, 0)
        days_by_distance = km_remaining / daily
        days_by_age = max(month_limit - age_months, 0.0) * DAYS_PER_MONTH

        # ── Recalibrate against the gauge, where there is one ────────────────
        spec = MEASURED.get(key)
        reading_value: float | None = None
        estimated_now: float | None = None
        unit: str | None = spec["unit"] if spec else None

        if spec is not None and latest is not None:
            reading_value = round(float(latest.value), 1)
            span = spec["new"] - spec["limit"]
            # mm lost per km, measured between the last two readings when the
            # workshop has taken two, modelled from the limit when it has not.
            rate = span / km_limit if km_limit > 0 else 0.0
            previous = next(
                (
                    r
                    for r in readings[1:]
                    if r.odometer_km
                    and latest.odometer_km
                    and r.odometer_km < latest.odometer_km
                    and float(r.value) > float(latest.value)
                ),
                None,
            )
            if previous is not None:
                measured_rate = (float(previous.value) - float(latest.value)) / (
                    int(latest.odometer_km) - int(previous.odometer_km)
                )
                if measured_rate > 0:
                    rate = measured_rate

            km_since_reading = max(odometer_km - int(latest.odometer_km or since_odo), 0)
            estimated_now = round(
                max(float(latest.value) - rate * km_since_reading, 0.0), 1
            )
            if span > 0:
                distance_pct = min(max((spec["new"] - estimated_now) / span, 0.0), 1.5)
            if rate > 0:
                km_remaining = int(max((estimated_now - spec["limit"]) / rate, 0))
                days_by_distance = km_remaining / daily

        # Whichever limit arrives first wins. This is the audit fix.
        if age_pct >= distance_pct:
            limit_kind, used = "time", age_pct
        else:
            limit_kind, used = "distance", distance_pct
        days_out = min(days_by_distance, days_by_age)

        status = _status(used)
        window = _date_range(today, days_out)
        check_from = date.fromisoformat(window["from"])
        odo_at_check = odometer_km + int(max((check_from - today).days, 0) * daily)

        action, action_label = (
            NO_ACTION if status == "good" else PART_ACTIONS.get(key, ("book_inspection", "Book an inspection"))
        )

        last_on = latest.measured_on if latest is not None else service_date
        last_km = (
            int(latest.odometer_km)
            if latest is not None and latest.odometer_km
            else (int(service_odo) if service_odo is not None else since_odo)
        )

        pos = _position(key)
        cards.append(
            {
                "key": key,
                "label": PART_LABELS[key],
                "status": status,
                "status_label": STATUS_LABELS[status],
                "life_used_pct": int(round(min(used, 1.0) * 100)),
                "expected_life_km": km_limit,
                "expected_life_months": month_limit,
                "limit": limit_kind,
                "last_measured_km": last_km,
                "last_measured_on": last_on.isoformat() if last_on else None,
                "reading": reading_value,
                "unit": unit,
                "estimated_now": estimated_now,
                "check_from": window["from"],
                "check_to": window["to"],
                "warranty_covered": _warranty_covered(vehicle, key, check_from, odo_at_check),
                "action": action,
                "action_label": action_label,
                "x": pos["x"],
                "y": pos["y"],
            }
        )

    order = {"due": 0, "watch_soon": 1, "good": 2}
    cards.sort(key=lambda c: (order[c["status"]], -c["life_used_pct"]))
    return cards
