"""Owner care API — safety recalls, part health, the season card, one care tip
at a time, and the model's own features and known issues.

This is the half of the audit's findings that the owner actually sees: there
were no recalls in the app at all, parts had no status word and no action, and
the seasonal advice told people in Chennai to check their antifreeze. Each
endpoint here is a thin read over `app.services.recalls`,
`app.services.part_health` and `app.services.weather`; the judgement lives in
those modules.

Two house rules show up in every handler: dates come from the demo clock via
`app.services.clock`, never from `date.today()`, and anything proactive goes
through `app.services.policy.evaluate` before the owner sees it.
"""
from __future__ import annotations

import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.deps import get_current_owner
from app.db.session import get_session
from app.models.ai import OwnerTwin
from app.models.owner import Customer, OwnerAccount
from app.models.vehicle import Vehicle
from app.services.clock import today as clock_today
from app.services.decisions import explain
from app.services.part_health import build_part_health
from app.services.policy import evaluate
from app.services.recalls import open_recalls, start_booking
from app.services.service_due import odometer_estimate
from app.services.weather import care_rules, forecast, season_banner

router = APIRouter(prefix="/api/v1/care", tags=["care"])


# ── Context ───────────────────────────────────────────────────────────────────


class _Ctx:
    """The signed-in owner's customer record, car, twin and today's date."""

    __slots__ = ("customer", "vehicle", "twin", "today")

    def __init__(self, customer: Customer, vehicle: Vehicle, twin: OwnerTwin | None, today: date):
        self.customer = customer
        self.vehicle = vehicle
        self.twin = twin
        self.today = today


async def _context(
    owner: OwnerAccount, db: AsyncSession, vehicle_id: uuid.UUID | None = None
) -> _Ctx:
    customer = (
        await db.execute(select(Customer).where(Customer.owner_account_id == owner.id).limit(1))
    ).scalar_one_or_none()
    if not customer:
        raise HTTPException(status_code=404, detail="No customer record for this account")

    stmt = (
        select(Vehicle)
        .options(selectinload(Vehicle.vehicle_model))
        .where(Vehicle.customer_id == customer.id)
    )
    if vehicle_id is not None:
        stmt = stmt.where(Vehicle.id == vehicle_id)
    vehicle = (
        await db.execute(stmt.order_by(Vehicle.delivery_date.desc().nullslast()).limit(1))
    ).scalar_one_or_none()
    if not vehicle:
        # Also covers a vehicle_id that belongs to somebody else: an owner may
        # only ever read their own cars.
        raise HTTPException(status_code=404, detail="No vehicle on this account")

    twin = (
        await db.execute(select(OwnerTwin).where(OwnerTwin.customer_id == customer.id))
    ).scalar_one_or_none()

    return _Ctx(customer, vehicle, twin, await clock_today(db, customer.tenant_id))


def _vehicle_card(vehicle: Vehicle, odometer_km: int) -> dict:
    model = vehicle.vehicle_model
    return {
        "id": str(vehicle.id),
        "make": model.make if model else None,
        "model": model.model if model else None,
        "variant": model.variant if model else None,
        "year": model.year if model else None,
        "reg_number": vehicle.reg_number,
        "color": vehicle.color,
        "odometer_km": odometer_km,
    }


async def _owner_vehicle_ids(db: AsyncSession, customer_id: uuid.UUID) -> set[uuid.UUID]:
    return set(
        (await db.execute(select(Vehicle.id).where(Vehicle.customer_id == customer_id)))
        .scalars()
        .all()
    )


# ── Recalls ───────────────────────────────────────────────────────────────────


@router.get("/recalls")
async def care_recalls(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """Every safety recall still open on the owner's car, worst and newest first.

    A recall is the one message that ignores consent, quiet hours and the
    weekly cap, so this endpoint never gates on anything.
    """
    ctx = await _context(owner, db)
    recalls = await open_recalls(db, vehicle_id=ctx.vehicle.id)
    return {
        "vehicle_id": str(ctx.vehicle.id),
        "count": len(recalls),
        "recalls": recalls,
        "notice": (
            "Recall work is carried out free of charge, whatever your warranty says."
            if recalls
            else "No open recalls on your car."
        ),
        "rule_ids": ["recall.safety_override"] if recalls else [],
    }


@router.post("/recalls/{vehicle_recall_id}/book")
async def care_recall_book(
    vehicle_recall_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """Mark a recall as being booked and hand back what needs booking.

    The app takes the `book` block straight into the service flow, so the owner
    never has to describe their own recall to an advisor.
    """
    ctx = await _context(owner, db)
    # The owner's cars go in before anything is written, so a recall id that
    # belongs to somebody else is simply not found.
    owned = await _owner_vehicle_ids(db, ctx.customer.id)
    result = await start_booking(
        db, vehicle_recall_id=vehicle_recall_id, allowed_vehicle_ids=owned
    )
    if result is None:
        raise HTTPException(status_code=404, detail="Recall not found")

    result["next"] = "booking"
    result["rule_ids"] = ["recall.safety_override"]
    result["plain"] = explain(result["rule_ids"])
    return result


# ── Part health ───────────────────────────────────────────────────────────────


@router.get("/part-health")
async def care_part_health(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """Per-part wear on both limits — distance and age — with the last workshop
    reading, today's estimated reading, and the action the owner can take."""
    ctx = await _context(owner, db)
    odo = await odometer_estimate(db, vehicle=ctx.vehicle, twin=ctx.twin, today=ctx.today)
    parts = await build_part_health(
        db, vehicle=ctx.vehicle, twin=ctx.twin, odometer_km=odo, today=ctx.today
    )
    return {
        "as_of": ctx.today.isoformat(),
        "vehicle": _vehicle_card(ctx.vehicle, odo),
        "odometer_km": odo,
        "counts": {
            "due": sum(1 for p in parts if p["status"] == "due"),
            "watch_soon": sum(1 for p in parts if p["status"] == "watch_soon"),
            "good": sum(1 for p in parts if p["status"] == "good"),
        },
        "parts": parts,
        "note": (
            "Every part is judged on distance and on age, whichever comes first. "
            "Dates are ranges, not promises."
        ),
    }


# ── Season ────────────────────────────────────────────────────────────────────


@router.get("/season")
async def care_season(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """The season card for the owner's city, plus a summary of the 10-day outlook.

    The outlook is modelled from the city's climate normals — there is no
    weather feed in this deployment — and says so in `forecast.source`.
    """
    ctx = await _context(owner, db)
    city = ctx.customer.city
    banner = await season_banner(
        db, tenant_id=ctx.customer.tenant_id, city=city, today=ctx.today
    )
    outlook = await forecast(db, city=city or "India", on=ctx.today) if city else None

    return {
        "as_of": ctx.today.isoformat(),
        "city": city,
        "banner": banner,
        "forecast": None
        if outlook is None
        else {
            "city": outlook["city"],
            "region": outlook["region"],
            "source": outlook["source"],
            "generated_on": outlook["generated_on"],
            "max_temp_c": outlook["max_temp_c"],
            "min_temp_c": outlook["min_temp_c"],
            "rain_total_mm": outlook["rain_total_mm"],
            "rain_days": outlook["rain_days"],
            "heat_spell": outlook["heat_spell"],
            "heat_spell_from": outlook["heat_spell_from"],
            "heavy_rain": outlook["heavy_rain"],
            "days": outlook["days"],
            "note": outlook["note"],
        },
    }


# ── One tip at a time ─────────────────────────────────────────────────────────


@router.get("/tips")
async def care_tips(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """The single most urgent care tip, or nothing.

    The spec allows one tip at a time and the policy gate decides whether even
    that one may go out: a holdout owner, service messages switched off, an
    open complaint or the weekly cap all return `held: true` with the rules
    that held it, so the app can explain the silence instead of showing an
    empty card.
    """
    ctx = await _context(owner, db)

    gate = await evaluate(
        db, customer=ctx.customer, purpose="care_tip", channel="app", twin=ctx.twin
    )
    if not gate.allowed:
        return {
            "tip": None,
            "held": True,
            "reason": gate.reason,
            "rule_ids": gate.rule_ids,
            "plain": explain(gate.rule_ids),
        }

    odo = await odometer_estimate(db, vehicle=ctx.vehicle, twin=ctx.twin, today=ctx.today)
    parts = await build_part_health(
        db, vehicle=ctx.vehicle, twin=ctx.twin, odometer_km=odo, today=ctx.today
    )
    rules = await care_rules(
        db,
        vehicle=ctx.vehicle,
        twin=ctx.twin,
        part_health=parts,
        city=ctx.customer.city,
        today=ctx.today,
    )
    if not rules:
        return {
            "tip": None,
            "held": False,
            "reason": "Nothing needs saying this week.",
            "rule_ids": gate.rule_ids,
            "plain": explain(gate.rule_ids),
        }

    top = rules[0]
    part = next((p for p in parts if p["key"] == top.get("part_key")), None)
    return {
        "tip": {
            "rule_id": top["rule_id"],
            "title": top["title"],
            "body": top["body"],
            "part_key": top["part_key"],
            "urgency": top["urgency"],
            "supersede_key": top["supersede_key"],
            "action": part["action"] if part else None,
            "action_label": part["action_label"] if part else None,
            "part_status": part["status"] if part else None,
        },
        "held": False,
        "reason": gate.reason,
        "rule_ids": gate.rule_ids,
        "plain": explain(gate.rule_ids),
        "waiting": len(rules) - 1,
    }


# ── Model features, how-tos and known issues ─────────────────────────────────
#
# A small static table for the models the dealer actually sells, so the screen
# has real content on day one instead of an empty state. Keyed on
# "make|model"; the year ranges inside each entry keep an older car from being
# shown a feature it does not have. Known issues are the common,
# publicly-discussed ones an advisor would mention — never a safety claim,
# which is what the recall feed is for.
FEATURE_TABLE: dict[str, dict] = {
    "hyundai|creta": {
        "features": [
            {"key": "panoramic_sunroof", "title": "Panoramic sunroof", "from_year": 2020,
             "body": "Opens over both rows. The blind cuts most of the heat, but parking in "
                     "shade matters more in an Indian summer."},
            {"key": "ventilated_seats", "title": "Ventilated front seats", "from_year": 2020,
             "body": "Blows cabin air through the seat. Most useful on the first ten minutes "
                     "of a drive, before the AC has caught up."},
            {"key": "bluelink", "title": "Hyundai Bluelink connected car", "from_year": 2020,
             "body": "Remote engine start, cabin pre-cooling and stolen-vehicle tracking from "
                     "the phone app."},
        ],
        "how_tos": [
            {"key": "precool", "title": "Pre-cool the cabin before you leave",
             "steps": ["Open the Bluelink app", "Pick your car", "Tap remote start and set 22°C",
                       "The engine runs for ten minutes and stops on its own"]},
            {"key": "sunroof_reset", "title": "Reset the sunroof after a battery change",
             "steps": ["Hold the close switch until it closes fully",
                       "Keep holding for ten seconds", "Release and test one full cycle"]},
        ],
        "known_issues": [
            {"key": "ac_cooling", "title": "AC feels weak after the dust season",
             "body": "Usually a blocked cabin filter rather than the compressor.",
             "part_key": "cabin_filter"},
            {"key": "rear_wiper_smear", "title": "Rear wiper smears on the first rain",
             "body": "Sun-hardened rubber. Replace the blade before the monsoon.",
             "part_key": "wipers"},
        ],
    },
    "hyundai|i20": {
        "features": [
            {"key": "bose_audio", "title": "Bose seven-speaker audio", "from_year": 2020,
             "body": "Fitted to the higher trims. The subwoofer sits in the boot floor."},
            {"key": "wireless_charging", "title": "Wireless phone charging", "from_year": 2020,
             "body": "Works through a thin case. Thick wallet cases will not charge."},
        ],
        "how_tos": [
            {"key": "pair_phone", "title": "Pair a phone over Bluetooth",
             "steps": ["Press Setup on the screen", "Choose Bluetooth, then Add device",
                       "Pick the car on your phone", "Confirm the six-digit code"]},
        ],
        "known_issues": [
            {"key": "clutch_city", "title": "Clutch wears quickly in heavy city traffic",
             "body": "Normal for stop-and-go use. Riding the clutch at crawling speed is what "
                     "shortens it most.", "part_key": "clutch"},
        ],
    },
    "maruti suzuki|swift": {
        "features": [
            {"key": "smartplay", "title": "SmartPlay infotainment", "from_year": 2018,
             "body": "Android Auto and Apple CarPlay over a cable."},
            {"key": "idle_start_stop", "title": "Idle start-stop", "from_year": 2021,
             "body": "Cuts the engine at a standstill. It stays running until the cabin has "
                     "cooled, by design."},
        ],
        "how_tos": [
            {"key": "disable_startstop", "title": "Turn idle start-stop off for a drive",
             "steps": ["Find the A-off button near the gear lever", "Press it once",
                       "The light stays on until you restart the car"]},
        ],
        "known_issues": [
            {"key": "rear_suspension_noise", "title": "Knock from the rear over speed breakers",
             "body": "Commonly the rear suspension bushes after a monsoon of potholes.",
             "part_key": "suspension"},
            {"key": "battery_short_trips", "title": "Battery weak on short city trips",
             "body": "A 15-minute commute never fully recharges it. A load test tells you "
                     "where it stands.", "part_key": "battery"},
        ],
    },
    "maruti suzuki|baleno": {
        "features": [
            {"key": "hud", "title": "Head-up display", "from_year": 2022,
             "body": "Speed and navigation on a flip-up screen above the binnacle."},
            {"key": "360_camera", "title": "360-degree camera", "from_year": 2022,
             "body": "Stitches four cameras into a top-down view. Lines are a guide, not a "
                     "guarantee — look over your shoulder too."},
        ],
        "how_tos": [
            {"key": "hud_height", "title": "Set the head-up display height",
             "steps": ["Start the car", "Use the brightness and height buttons on the panel",
                       "Set it so the speed sits just above the bonnet line"]},
        ],
        "known_issues": [
            {"key": "tyre_wear_front", "title": "Front tyres wear on the inner edge",
             "body": "Worth a wheel alignment every 10,000 km on Indian roads.",
             "part_key": "tyre_front"},
        ],
    },
    "tata|nexon": {
        "features": [
            {"key": "harman_audio", "title": "Harman audio with sub-woofer", "from_year": 2020,
             "body": "Eight speakers on the higher trims."},
            {"key": "drive_modes", "title": "Eco, City and Sport modes", "from_year": 2020,
             "body": "Eco softens the throttle and helps in traffic; Sport holds revs longer."},
            {"key": "five_star_ncap", "title": "Five-star Global NCAP body", "from_year": 2018,
             "body": "The structure scored five stars for adult occupant protection."},
        ],
        "how_tos": [
            {"key": "connectnext", "title": "Connect the iRA / ConnectNext app",
             "steps": ["Install the app and sign in", "Enter the VIN from your invoice",
                       "Confirm the OTP sent to your registered number"]},
        ],
        "known_issues": [
            {"key": "brake_squeal_wet", "title": "Brake squeal in the monsoon",
             "body": "A film of rust forms on the discs overnight and wears off in the first "
                     "few stops. Persistent squeal means the pads.", "part_key": "brake_pads"},
        ],
    },
    "tata|altroz": {
        "features": [
            {"key": "90_degree_doors", "title": "Doors that open to 90 degrees", "from_year": 2020,
             "body": "Easier to get in and out of in a tight parking slot."},
            {"key": "cruise_control", "title": "Cruise control", "from_year": 2020,
             "body": "Set it on the highway with the steering buttons; a dab of brake cancels."},
        ],
        "how_tos": [
            {"key": "cruise", "title": "Use cruise control",
             "steps": ["Get above 40 km/h", "Press the cruise button on the wheel",
                       "Press Set at your speed", "Brake, or press Cancel, to drop out"]},
        ],
        "known_issues": [
            {"key": "clutch_heavy", "title": "Clutch feels heavy in traffic",
             "body": "Characteristic of the car. A cable adjustment at service helps.",
             "part_key": "clutch"},
        ],
    },
    "mahindra|xuv700": {
        "features": [
            {"key": "adrenox", "title": "AdrenoX connected infotainment", "from_year": 2021,
             "body": "Dual screens, built-in Alexa, and over-the-air map updates."},
            {"key": "adas", "title": "Driver assistance (ADAS)", "from_year": 2021,
             "body": "Adaptive cruise and lane-keeping on the top trims. It assists — it does "
                     "not drive, and it reads faded Indian lane markings poorly."},
            {"key": "sony_3d", "title": "Sony 3D audio", "from_year": 2021,
             "body": "Twelve speakers, tuned for the cabin."},
        ],
        "how_tos": [
            {"key": "adas_off", "title": "Turn lane-keeping off on a narrow road",
             "steps": ["Open Settings on the main screen", "Choose Driver assistance",
                       "Switch lane-keep assist off", "It comes back on at the next start"]},
        ],
        "known_issues": [
            {"key": "tyre_wear_rough", "title": "Tyres wear quickly on rough roads",
             "body": "The weight tells on broken surfaces. Rotate every 10,000 km.",
             "part_key": "tyre_rear"},
        ],
    },
    "mahindra|scorpio": {
        "features": [
            {"key": "ladder_frame", "title": "Ladder-frame build", "from_year": 2015,
             "body": "Handles bad roads and loads well; expect more body roll than a monocoque."},
            {"key": "4wd", "title": "Shift-on-the-fly four-wheel drive", "from_year": 2015,
             "body": "On the 4WD trims. Engage below 60 km/h on a loose surface, never on tarmac."},
        ],
        "how_tos": [
            {"key": "engage_4wd", "title": "Engage four-wheel drive",
             "steps": ["Slow below 60 km/h", "Turn the dial to 4H",
                       "Wait for the dash light", "Use 4L only crawling, off tarmac"]},
        ],
        "known_issues": [
            {"key": "suspension_bushes", "title": "Front suspension bushes on bad roads",
             "body": "A knock from the front over broken tarmac is usually the bushes.",
             "part_key": "suspension"},
        ],
    },
    "mahindra|bolero": {
        "features": [
            {"key": "high_ground_clearance", "title": "High ground clearance", "from_year": 2015,
             "body": "Clears waterlogged streets and village tracks that stop a hatchback."},
            {"key": "micro_hybrid", "title": "Micro-hybrid start-stop", "from_year": 2016,
             "body": "Cuts the engine at idle to save fuel in traffic."},
        ],
        "how_tos": [
            {"key": "wading", "title": "Drive through a waterlogged stretch",
             "steps": ["Pick first gear and keep steady revs", "Do not stop mid-water",
                       "Dry the brakes afterwards with a gentle dab on the pedal"]},
        ],
        "known_issues": [
            {"key": "brake_wet", "title": "Brakes bite poorly after wading",
             "body": "Drums hold water. Dry them with light braking once you are clear.",
             "part_key": "brake_pads"},
        ],
    },
    "mahindra|thar": {
        "features": [
            {"key": "removable_top", "title": "Removable hard top", "from_year": 2020,
             "body": "Comes off for open-air driving. Check the seals before the monsoon."},
            {"key": "4x4_low", "title": "Low-range four-wheel drive", "from_year": 2020,
             "body": "For crawling off-road, never for tarmac — it binds the drivetrain."},
        ],
        "how_tos": [
            {"key": "roof_seal", "title": "Check the roof seals before the rains",
             "steps": ["Run a hand along the seal for flat spots", "Clean the channel of grit",
                       "Wipe the seal with a rubber conditioner, not grease"]},
        ],
        "known_issues": [
            {"key": "cabin_noise", "title": "Wind noise at highway speed",
             "body": "Characteristic of the removable roof. Worn seals make it louder.",
             "part_key": "wipers"},
        ],
    },
    "honda|city": {
        "features": [
            {"key": "lanewatch", "title": "LaneWatch camera", "from_year": 2020,
             "body": "Shows the left blind spot on the screen when you indicate left."},
            {"key": "sunroof", "title": "Electric sunroof", "from_year": 2020,
             "body": "One-touch open and close from the roof console."},
        ],
        "how_tos": [
            {"key": "lanewatch_use", "title": "Use LaneWatch",
             "steps": ["Indicate left, or press the button on the indicator stalk",
                       "The left camera takes over the screen",
                       "It clears when you cancel the indicator"]},
        ],
        "known_issues": [
            {"key": "ac_blower_dust", "title": "Blower noisy in dust season",
             "body": "Leaves and dust in the filter housing. Cleared at service.",
             "part_key": "cabin_filter"},
        ],
    },
    "kia|seltos": {
        "features": [
            {"key": "uvo", "title": "Kia Connect (UVO)", "from_year": 2019,
             "body": "Remote climate, find-my-car and valet mode from the phone."},
            {"key": "bose_seltos", "title": "Bose premium audio", "from_year": 2019,
             "body": "Eight speakers on the higher trims."},
            {"key": "air_purifier", "title": "Cabin air purifier", "from_year": 2019,
             "body": "Helps in city air, and only as long as the cabin filter behind it is clean."},
        ],
        "how_tos": [
            {"key": "valet_mode", "title": "Turn on valet mode",
             "steps": ["Open Kia Connect", "Choose Valet mode",
                       "Set a speed and distance limit", "You get an alert if either is crossed"]},
        ],
        "known_issues": [
            {"key": "filter_city_air", "title": "Cabin filter clogs fast in city air",
             "body": "Worth changing every 10,000 km rather than at alternate services.",
             "part_key": "cabin_filter"},
        ],
    },
}

# Advice that applies to any car the dealer sells, shown under the model's own
# entry so the screen is never thin.
GENERIC_HOW_TOS = [
    {
        "key": "tyre_pressure",
        "title": "Check tyre pressure the right way",
        "steps": [
            "Check cold, before driving more than a kilometre",
            "Use the figure on the driver's door sill, not the tyre wall",
            "Add 3 psi if the car is fully loaded for a highway run",
            "Do not forget the spare",
        ],
    },
    {
        "key": "monsoon_ready",
        "title": "Get the car ready for the monsoon",
        "steps": [
            "Tread depth above 2 mm on all four",
            "New wiper blades, and top up the washer bottle",
            "Clear the door and sunroof drains",
            "Test every light, including the rear fog lamp",
        ],
    },
]


def _features_for(make: str | None, model: str | None, year: int | None) -> dict:
    key = f"{(make or '').strip().lower()}|{(model or '').strip().lower()}"
    entry = FEATURE_TABLE.get(key)
    if entry is None:
        return {
            "matched": False,
            "features": [],
            "how_tos": list(GENERIC_HOW_TOS),
            "known_issues": [],
        }
    # Hide a feature the car's model year does not have.
    features = [
        {k: v for k, v in f.items() if k != "from_year"}
        for f in entry["features"]
        if year is None or f.get("from_year") is None or year >= f["from_year"]
    ]
    return {
        "matched": True,
        "features": features,
        "how_tos": list(entry["how_tos"]) + list(GENERIC_HOW_TOS),
        "known_issues": list(entry["known_issues"]),
    }


@router.get("/features")
async def care_features(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
    vehicle_id: uuid.UUID | None = None,
):
    """What this exact make, model and year can do, how to use it, and the
    issues owners of that model commonly run into.

    `vehicle_id` is optional and must be one of the owner's own cars; left out,
    it is their newest. Known issues carry the part they relate to, so the app
    can put the issue next to that part's health card.
    """
    ctx = await _context(owner, db, vehicle_id=vehicle_id)
    model = ctx.vehicle.vehicle_model
    data = _features_for(
        model.make if model else None,
        model.model if model else None,
        model.year if model else None,
    )
    return {
        "vehicle_id": str(ctx.vehicle.id),
        "make": model.make if model else None,
        "model": model.model if model else None,
        "variant": model.variant if model else None,
        "year": model.year if model else None,
        "matched": data["matched"],
        "features": data["features"],
        "how_tos": data["how_tos"],
        "known_issues": data["known_issues"],
        "note": (
            "General guidance for this model. Your owner's manual wins where the two differ."
            if data["matched"]
            else "We do not have a feature guide for this model yet — here is what applies to "
                 "every car."
        ),
    }
