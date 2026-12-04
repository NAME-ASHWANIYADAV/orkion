"""Journey computations: lifecycle stage, health card, part wear, offer fit,
warranty position, trade-in equity and the 12-month timeline.

Every figure here is an estimate derived from the odometer, the service history
and the way the car is driven. Estimates are returned as ranges wherever the
owner will read them as a date, so an uncertain forecast never reads as a promise.
"""
from __future__ import annotations

from datetime import date, timedelta

# Service interval the dealer works to, and the distance between visits.
SERVICE_INTERVAL_KM = 10_000
SERVICE_INTERVAL_DAYS = 365

# Distance each part is expected to last under average use, before the road mix
# and traffic corrections below are applied.
PART_LIFE_KM = {
    "front_brake_pads": 40_000,
    "rear_brake_pads": 60_000,
    "tyre_front_left": 45_000,
    "tyre_front_right": 45_000,
    "tyre_rear_left": 50_000,
    "tyre_rear_right": 50_000,
    "battery": 60_000,
    "air_filter": 20_000,
    "cabin_filter": 15_000,
    "wipers": 25_000,
    "clutch": 90_000,
    "suspension": 80_000,
}

PART_LABELS = {
    "front_brake_pads": "Front brake pads",
    "rear_brake_pads": "Rear brake pads",
    "tyre_front_left": "Front-left tyre",
    "tyre_front_right": "Front-right tyre",
    "tyre_rear_left": "Rear-left tyre",
    "tyre_rear_right": "Rear-right tyre",
    "battery": "Battery",
    "air_filter": "Engine air filter",
    "cabin_filter": "Cabin air filter",
    "wipers": "Wiper blades",
    "clutch": "Clutch",
    "suspension": "Suspension",
}

# Where each part sits on the car, for the vehicle profile diagram.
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


def _status_from_remaining(pct_used: float) -> str:
    if pct_used >= 0.9:
        return "due"
    if pct_used >= 0.7:
        return "watch"
    return "good"


def _wear_multiplier(part: str, twin) -> float:
    """How much faster this part wears for this owner than for an average one.

    Brakes and the clutch go first in stop-and-go traffic; tyres and suspension
    suffer on rough roads; highway kilometres are gentler on everything.
    """
    highway = (twin.highway_ratio if twin and twin.highway_ratio is not None else 0.5)
    rough = (twin.rough_road_exposure if twin and twin.rough_road_exposure is not None else 0.0)
    city = 1.0 - highway

    m = 1.0
    if "brake" in part or part == "clutch":
        m += city * 0.6 - highway * 0.2
    if "tyre" in part:
        m += rough * 0.5 + highway * 0.1
    if part == "suspension":
        m += rough * 0.8
    if part in ("air_filter", "cabin_filter"):
        m += rough * 0.3
    return max(m, 0.5)


def _km_since_last_service(odometer_km: int, repair_orders: list) -> int:
    readings = [ro.odometer_in for ro in repair_orders if ro.odometer_in]
    if not readings:
        return odometer_km
    return max(odometer_km - max(readings), 0)


def _last_service(repair_orders: list):
    dated = [ro for ro in repair_orders if ro.close_date or ro.open_date]
    if not dated:
        return None
    return max(dated, key=lambda ro: ro.close_date or ro.open_date)


def _daily_km(vehicle, twin) -> float:
    if twin and twin.avg_daily_km:
        return float(twin.avg_daily_km)
    return float(vehicle.estimated_daily_km or 20.0)


def _date_range(days_out: float, spread: float = 0.2) -> dict:
    """Turn a number of days into a from/to range, so an estimate is never shown
    as a single certain date."""
    days_out = max(days_out, 0)
    low = int(days_out * (1 - spread))
    high = int(days_out * (1 + spread)) + 3
    return {
        "from": (date.today() + timedelta(days=low)).isoformat(),
        "to": (date.today() + timedelta(days=high)).isoformat(),
    }


# ── Warranty (F6) ─────────────────────────────────────────────────────────────


def compute_warranty(vehicle, odometer_km: int, detailed: bool = False) -> dict:
    """Warranty position by time and by estimated distance, whichever ends first."""
    today = date.today()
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

    result = {
        "stage": stage,
        "expiry_date": expiry.isoformat() if expiry else None,
        "distance_limit_km": limit_km,
        "odometer_km": odometer_km,
        "days_remaining": days_left,
        "km_remaining": km_left,
        "effective_days_remaining": effective_days,
        "limited_by": limited_by,
    }

    if not detailed:
        return result

    covered = [
        "Engine and transmission",
        "Electricals and electronics",
        "Air conditioning",
        "Steering and suspension components",
        "Manufacturing defects",
    ]
    not_covered = [
        "Wear items: brake pads, wipers, filters, clutch plate",
        "Tyres and the battery (these carry their own maker's cover)",
        "Damage from an accident or misuse",
        "Routine service labour and consumables",
    ]
    if stage == "expired":
        plans = [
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
        plans = [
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

    result["covered"] = covered
    result["not_covered"] = not_covered
    result["plans"] = plans
    return result


# ── Lifecycle stage (F17) ─────────────────────────────────────────────────────


def compute_stage(vehicle, warranty: dict, repair_orders: list, twin) -> dict:
    """Which of the five home-screen layouts this owner should see."""
    if twin and twin.in_workshop:
        return {
            "key": "in_workshop",
            "title": "Your car is in the workshop",
            "subtitle": "We will keep you posted as the work moves along.",
        }

    serviced = [ro for ro in repair_orders if ro.close_date]
    delivery = vehicle.delivery_date
    new_owner = (
        not serviced
        and delivery is not None
        and (date.today() - delivery).days <= 180
    )
    if new_owner:
        return {
            "key": "new_owner",
            "title": "Welcome to your new car",
            "subtitle": "Let us get your glovebox filled and your first service booked.",
        }

    stage = warranty.get("stage")
    if stage == "ending":
        return {
            "key": "warranty_ending",
            "title": "Your warranty is ending soon",
            "subtitle": "Here is what stops being covered, and the plans that extend it.",
        }
    if stage == "expired":
        age_years = (date.today() - delivery).days / 365 if delivery else 0
        if age_years >= 4:
            return {
                "key": "replacement_window",
                "title": "You are in the upgrade window",
                "subtitle": "Your car is worth more than what is left on the loan.",
            }
        return {
            "key": "out_of_warranty",
            "title": "Out of warranty",
            "subtitle": "Value service packages and clear estimates, with no surprises.",
        }

    return {
        "key": "routine",
        "title": "Everything on track",
        "subtitle": "Here is your car this week and what is coming up.",
    }


# ── Weekly health card (F17) ──────────────────────────────────────────────────


def build_health_card(vehicle, twin, odometer_km: int, repair_orders: list) -> dict:
    """This week in one card: distance, road mix, and anything that changed status."""
    daily = _daily_km(vehicle, twin)
    km_this_week = int(daily * 7)
    highway = twin.highway_ratio if twin and twin.highway_ratio is not None else 0.5
    rough = twin.rough_road_exposure if twin and twin.rough_road_exposure is not None else 0.0
    traffic = (twin.traffic_intensity if twin else None) or (
        "heavy" if highway < 0.35 else "light" if highway > 0.7 else "moderate"
    )

    parts = build_part_health(vehicle, twin, odometer_km, repair_orders)
    attention = [p for p in parts if p["status"] in ("due", "watch")]
    attention.sort(key=lambda p: p["percent_used"], reverse=True)

    km_since = _km_since_last_service(odometer_km, repair_orders)
    km_to_service = max(SERVICE_INTERVAL_KM - km_since, 0)
    days_to_service = int(km_to_service / daily) if daily > 0 else None

    if attention:
        head = attention[0]
        headline = f"{head['label']} is at {head['percent_used']}% of its expected life."
    else:
        headline = "Nothing needs attention."

    return {
        "km_this_week": km_this_week,
        "road_mix": {
            "highway_pct": int(highway * 100),
            "city_pct": int((1 - highway) * 100),
        },
        "traffic": traffic,
        "rough_road_pct": int(rough * 100),
        "headline": headline,
        "needs_attention": [
            {"part": p["part"], "label": p["label"], "status": p["status"]} for p in attention[:3]
        ],
        "next_service": {
            "km_remaining": km_to_service,
            "estimated": _date_range(days_to_service) if days_to_service is not None else None,
        },
    }


# ── Part health (F13) ─────────────────────────────────────────────────────────


def build_part_health(vehicle, twin, odometer_km: int, repair_orders: list) -> list[dict]:
    """A health card per part: how much life it has used, what it measured at the
    last visit, and when it is likely to need attention at this owner's pace."""
    last = _last_service(repair_orders)
    last_odo = last.odometer_in if last and last.odometer_in else (vehicle.odometer_at_delivery or 0)
    last_date = (last.close_date or last.open_date) if last else vehicle.delivery_date
    daily = _daily_km(vehicle, twin)

    cards = []
    for part, base_life in PART_LIFE_KM.items():
        life = base_life / _wear_multiplier(part, twin)
        used = min(odometer_km / life, 1.5) if life > 0 else 0.0
        km_remaining = max(int(life - odometer_km), 0)
        days_out = km_remaining / daily if daily > 0 else 0

        cards.append(
            {
                "part": part,
                "label": PART_LABELS[part],
                "status": _status_from_remaining(used),
                "percent_used": int(min(used, 1.0) * 100),
                "km_remaining": km_remaining,
                "expected_life_km": int(life),
                "last_measured_odometer_km": last_odo,
                "last_measured_date": last_date.isoformat() if last_date else None,
                "estimated_due": _date_range(days_out) if km_remaining > 0 else None,
                "position": PART_POSITIONS.get(part, {"x": 0.5, "y": 0.5}),
                "action": _part_action(part, _status_from_remaining(used)),
            }
        )

    order = {"due": 0, "watch": 1, "good": 2}
    cards.sort(key=lambda c: (order[c["status"]], -c["percent_used"]))
    return cards


def _part_action(part: str, status: str) -> str | None:
    if status == "good":
        return None
    if "tyre" in part:
        return "Book a tyre check"
    if "brake" in part:
        return "Book a brake check"
    if "filter" in part:
        return "Add to the next service"
    if part == "battery":
        return "Book a battery test"
    if part == "wipers":
        return "Replace at the next visit"
    return "Book an inspection"


# ── Accessory offers (F5) ─────────────────────────────────────────────────────

# The dealer's offer-fit rules. Each names the signal it reads, the accessories
# it suggests, and the reason the owner sees in plain words.
OFFER_RULES = [
    {
        "id": "rough_roads",
        "signal": lambda ctx: ctx["rough"] >= 0.25,
        "score": lambda ctx: 0.5 + ctx["rough"],
        "title": "Mud flaps and underbody guard",
        "reason": lambda ctx: (
            f"About {int(ctx['rough'] * 100)} rough stretches every 100 km on your drives — "
            "these protect the paint and underbody."
        ),
        "price": 4499,
        "category": "protection",
    },
    {
        "id": "highway",
        "signal": lambda ctx: ctx["highway"] >= 0.6,
        "score": lambda ctx: 0.4 + ctx["highway"] * 0.6,
        "title": "Tyre inflator and emergency kit",
        "reason": lambda ctx: (
            f"{int(ctx['highway'] * 100)}% of your driving is highway — "
            "worth carrying for long runs."
        ),
        "price": 3299,
        "category": "safety",
    },
    {
        "id": "highway_luggage",
        "signal": lambda ctx: ctx["highway"] >= 0.7,
        "score": lambda ctx: 0.3 + ctx["highway"] * 0.5,
        "title": "Roof carrier and boot organiser",
        "reason": lambda ctx: "Long highway drives — ready for luggage.",
        "price": 7999,
        "category": "utility",
    },
    {
        "id": "city_parking",
        "signal": lambda ctx: ctx["highway"] <= 0.4,
        "score": lambda ctx: 0.5 + (1 - ctx["highway"]) * 0.5,
        "title": "Parking sensors and camera",
        "reason": lambda ctx: (
            f"{int((1 - ctx['highway']) * 100)}% city driving with tight parking — "
            "fewer scrapes."
        ),
        "price": 8999,
        "category": "convenience",
    },
    {
        "id": "monsoon",
        "signal": lambda ctx: ctx["month"] in (6, 7, 8, 9),
        "score": lambda ctx: 0.9,
        "title": "Wiper blades, door visors and all-weather mats",
        "reason": lambda ctx: "The monsoon is close — clear view and a dry cabin in the rains.",
        "price": 5499,
        "category": "seasonal",
    },
    {
        "id": "heat",
        "signal": lambda ctx: ctx["month"] in (3, 4, 5),
        "score": lambda ctx: 0.85,
        "title": "Cabin air filter and car body cover",
        "reason": lambda ctx: "Summer ahead — cooler, cleaner air in the hot months.",
        "price": 3999,
        "category": "seasonal",
    },
    {
        "id": "winter",
        "signal": lambda ctx: ctx["month"] in (11, 12, 1),
        "score": lambda ctx: 0.8,
        "title": "Battery check and all-weather mats",
        "reason": lambda ctx: "Cold mornings are hard on a battery — worth a load test.",
        "price": 2999,
        "category": "seasonal",
    },
]


def build_offers(vehicle, twin, odometer_km: int) -> list[dict]:
    """Score every offer rule against this owner and return the best fits, each
    carrying the reason it was chosen. At most three, highest score first."""
    ctx = {
        "highway": twin.highway_ratio if twin and twin.highway_ratio is not None else 0.5,
        "rough": twin.rough_road_exposure if twin and twin.rough_road_exposure is not None else 0.0,
        "month": date.today().month,
        "odometer_km": odometer_km,
    }

    offers = []
    for rule in OFFER_RULES:
        if not rule["signal"](ctx):
            continue
        offers.append(
            {
                "id": rule["id"],
                "title": rule["title"],
                "reason": rule["reason"](ctx),
                "price": rule["price"],
                "category": rule["category"],
                "score": round(rule["score"](ctx), 3),
                "fit_at": "Can be fitted at your next visit.",
            }
        )

    offers.sort(key=lambda o: o["score"], reverse=True)
    return offers[:3]


# ── Trade-in window (F7) ──────────────────────────────────────────────────────


def compute_tradein(vehicle, valuation, deal, odometer_km: int) -> dict:
    """The upgrade window: a value range from the valuation (or a depreciation
    estimate when none is on file), the loan payoff, and the equity between them."""
    if valuation is not None:
        low, high = float(valuation.estimated_low), float(valuation.estimated_high)
        source = valuation.source
    else:
        # Straight-line depreciation off the sale price, with a distance penalty.
        base = float(deal.sale_price) if deal and deal.sale_price else 800_000.0
        years = (date.today() - vehicle.delivery_date).days / 365 if vehicle.delivery_date else 1
        retained = max(0.85**years, 0.25)
        km_penalty = max(1 - (odometer_km / 200_000) * 0.25, 0.75)
        mid = base * retained * km_penalty
        low, high = round(mid * 0.92, -3), round(mid * 1.08, -3)
        source = "estimate"

    payoff = float(deal.loan_outstanding) if deal and deal.loan_outstanding else 0.0
    equity_low = low - payoff
    equity_high = high - payoff

    years_owned = (date.today() - vehicle.delivery_date).days / 365 if vehicle.delivery_date else 0
    # The window opens once there is equity to put into the next car.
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
        "note": (
            "A range, not a promise — the final figure comes from an inspection at the store."
        ),
    }


# ── 12-month timeline (F17) ───────────────────────────────────────────────────


def build_timeline(
    *,
    vehicle,
    twin,
    odometer_km: int,
    repair_orders: list,
    documents: list,
    appointments: list,
    warranty: dict,
    tradein: dict,
    months: int = 12,
) -> list[dict]:
    """Every dated thing the owner and their advisor should see, in one list:
    booked visits, the next service, part checks, document renewals, the warranty
    end and the upgrade window."""
    today = date.today()
    horizon = today + timedelta(days=months * 31)
    items: list[dict] = []

    for appt in appointments:
        slot = getattr(appt, "slot", None)
        when = getattr(slot, "slot_date", None)
        if not when or when > horizon:
            continue
        status = appt.status.value if hasattr(appt.status, "value") else str(appt.status)
        if status in ("cancelled",):
            continue
        items.append(
            {
                "kind": "booking",
                "title": "Service visit booked",
                "detail": f"{when.strftime('%d %b')}"
                + (f" at {slot.slot_time.strftime('%H:%M')}" if getattr(slot, "slot_time", None) else ""),
                "date": when.isoformat(),
                "date_to": None,
                "status": status,
                "action": "See booking",
            }
        )

    daily = _daily_km(vehicle, twin)
    km_since = _km_since_last_service(odometer_km, repair_orders)
    km_to_service = max(SERVICE_INTERVAL_KM - km_since, 0)
    if daily > 0:
        svc = _date_range(km_to_service / daily)
        if date.fromisoformat(svc["from"]) <= horizon:
            items.append(
                {
                    "kind": "service",
                    "title": "Next scheduled service",
                    "detail": f"About {km_to_service:,} km away at your current driving.",
                    "date": svc["from"],
                    "date_to": svc["to"],
                    "status": "estimated",
                    "action": "Book",
                }
            )

    for part in build_part_health(vehicle, twin, odometer_km, repair_orders):
        if part["status"] == "good" or not part["estimated_due"]:
            continue
        due_from = date.fromisoformat(part["estimated_due"]["from"])
        if due_from > horizon:
            continue
        items.append(
            {
                "kind": "part_check",
                "title": f"{part['label']} check",
                "detail": f"At {part['percent_used']}% of expected life.",
                "date": part["estimated_due"]["from"],
                "date_to": part["estimated_due"]["to"],
                "status": part["status"],
                "action": part["action"] or "Book",
            }
        )

    for doc in documents:
        if not doc.expires_at or doc.expires_at > horizon:
            continue
        doc_type = doc.doc_type.value if hasattr(doc.doc_type, "value") else str(doc.doc_type)
        items.append(
            {
                "kind": "document",
                "title": f"{doc_type.replace('_', ' ').title()} renewal",
                "detail": f"Expires {doc.expires_at.strftime('%d %b %Y')}.",
                "date": doc.expires_at.isoformat(),
                "date_to": None,
                "status": "expired" if doc.expires_at < today else "upcoming",
                "action": "Renew",
            }
        )

    if warranty.get("expiry_date"):
        expiry = date.fromisoformat(warranty["expiry_date"])
        if today <= expiry <= horizon:
            by = warranty.get("limited_by")
            detail = "Cover ends by time."
            if by == "distance" and warranty.get("km_remaining") is not None:
                detail = f"Cover ends by distance — about {warranty['km_remaining']:,} km left."
            items.append(
                {
                    "kind": "warranty",
                    "title": "Warranty ends",
                    "detail": detail,
                    "date": expiry.isoformat(),
                    "date_to": None,
                    "status": "upcoming",
                    "action": "See options",
                }
            )

    for ro in repair_orders:
        notes = (ro.notes or "").lower()
        if "declined" in notes or "deferred" in notes:
            when = (ro.close_date or ro.open_date)
            items.append(
                {
                    "kind": "declined_work",
                    "title": "Work declined at the last visit",
                    "detail": ro.notes or "",
                    "date": (when or today).isoformat(),
                    "date_to": None,
                    "status": "open",
                    "action": "See options",
                }
            )

    if tradein.get("open"):
        when = today + timedelta(days=30)
        items.append(
            {
                "kind": "tradein",
                "title": "Upgrade window",
                "detail": (
                    f"Your car is worth about ₹{tradein['value_low']:,}–₹{tradein['value_high']:,}, "
                    f"with ₹{tradein['loan_payoff']:,} left on the loan."
                ),
                "date": when.isoformat(),
                "date_to": None,
                "status": "open",
                "action": "See options",
            }
        )

    items.sort(key=lambda i: i["date"])
    return items
