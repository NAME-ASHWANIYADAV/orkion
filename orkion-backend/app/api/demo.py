"""The demo panel — the one screen that fires the spec's events.

A third-party audit could verify 18 of the spec's 35 acceptance checks and had
to leave 17 unverified, "mostly because the app has no demo panel to fire the
spec's events". There was no way to deliver a car, issue a recall, simulate a
week of driving, open a complaint, run the nightly expiry sweep, or put the seed
back before the next judging run. This router is that panel.

Three rules hold for everything here:

* **Staff only.** Dealer admin or service manager. A judge drives it from the
  console, never from the owner's phone.
* **Idempotent.** Every action is keyed, so a judge who taps twice — or a
  flaky conference network that retries — gets one delivery, one recall, one
  complaint, not two.
* **Explained.** Every action writes one `Event` row and one `log_decision`
  row, so the panel's own doings show up in the same reason log as everything
  else the app decides.

Dates come from `app.services.clock`. `POST /clock` moves that clock and clears
its cache, so every screen in the demo jumps together.
"""
from __future__ import annotations

import hashlib
import uuid
from datetime import date, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import require_role
from app.core.security import hash_password
from app.db.session import get_session
from app.models.ai import Case, MessageOutbox, OwnerTwin, Proposal
from app.models.document import Document
from app.models.engine import CaseEvent, Consent, Offer, Recall, Trip, VehicleRecall
from app.models.events import Event
from app.models.owner import Customer, OwnerAccount, PreferredChannel
from app.models.staff import StaffRole, StaffUser
from app.models.vehicle import Deal, OwnershipStage, Vehicle, VehicleModel
from app.services.clock import clear_cache, offset_days, real_now, set_offset
from app.services.clock import today as clock_today
from app.services.decisions import log_decision
from app.services.glovebox import expiry_scan, seed_glovebox

router = APIRouter(prefix="/api/v1/demo", tags=["demo"])

#: Who may drive the panel.
_staff_gate = require_role(StaffRole.dealer_admin, StaffRole.service_manager)

#: The password every demo owner gets, so a judge can sign in on the phone
#: seconds after the delivery is fired.
DEMO_PASSWORD = "Demo@1234"

#: VIN characters. I, O and Q are never used in a real VIN.
_VIN_ALPHABET = "0123456789ABCDEFGHJKLMNPRSTUVWXYZ"

#: Case statuses that count as finished. Anything else is still open.
CLOSED_CASE_STATUSES = ("closed", "resolved")

#: Offer statuses that count as live.
LIVE_OFFER_STATUSES = ("live", "pending", "sent")


# ── request bodies ────────────────────────────────────────────────────────────


class ClockRequest(BaseModel):
    """Either an absolute offset or a nudge. `advance_days` is added to today's."""

    offset_days: int | None = None
    advance_days: int | None = None


class DealDeliveredRequest(BaseModel):
    owner_name: str
    email: str
    phone: str | None = None
    make: str = "Hyundai"
    model: str = "Creta"
    year: int = 2024
    variant: str | None = None
    color: str | None = "Fiery Red"
    reg_number: str | None = None
    delivery_date: str | None = None
    daily_km: float = 30.0
    city: str | None = "New Delhi"


class RecallIssuedRequest(BaseModel):
    code: str
    title: str
    description: str | None = None
    severity: str = "normal"
    make: str | None = None
    model: str | None = None
    year_from: int | None = None
    year_to: int | None = None
    remedy: str | None = None
    labour_hours: float | None = None


class SimulateDrivesRequest(BaseModel):
    customer_id: uuid.UUID
    profile: str = Field("mixed", description="highway | stop_and_go | mixed")
    days: int = 7


class OpenComplaintRequest(BaseModel):
    customer_id: uuid.UUID
    title: str
    description: str | None = None


# ── the judging scenarios ─────────────────────────────────────────────────────

SCENARIOS: list[dict] = [
    {
        "key": "delivery_creates_account",
        "title": "A delivery creates the owner's account",
        "what_it_proves": (
            "Handover is the start of the relationship, not a form. One action makes "
            "the account, the car, the deal, the owner twin and a full glovebox, and "
            "the owner can sign in on the phone seconds later."
        ),
        "steps": [
            "POST /api/v1/demo/events/deal-delivered with the buyer's answers.",
            "Read back the email and password it returns.",
            "Sign in on the phone — the car, the papers and the first-weeks stage are already there.",
        ],
        "fired_event_types": ["demo.deal_delivered"],
    },
    {
        "key": "recall_tops_my_car",
        "title": "A recall goes to the top of My Car",
        "what_it_proves": (
            "Safety overrides everything. A recall reaches matching cars even for an "
            "owner who has offers switched off, and it sits above every other card."
        ),
        "steps": [
            "POST /api/v1/demo/events/recall-issued for the make, model and year range.",
            "Read the matched count it returns.",
            "Open My Car on a matched owner's phone — the recall is first, with the remedy and a booking link.",
        ],
        "fired_event_types": ["demo.recall_issued", "recall.issued"],
    },
    {
        "key": "complaint_pauses_offers",
        "title": "A complaint pauses offers, and closing it resumes them",
        "what_it_proves": (
            "Only a real complaint holds promotions — a hand-off or a question does "
            "not — and the pause lifts the moment the case closes."
        ),
        "steps": [
            "Note the owner's live offer.",
            "POST /api/v1/demo/events/open-complaint for that customer.",
            "Refresh the phone — offers are paused and the reason log says why.",
            "Close the case in the staff console — offers come back.",
        ],
        "fired_event_types": ["demo.complaint_opened", "case.opened"],
    },
    {
        "key": "booking_cancels_reminders",
        "title": "A booking cancels the reminders behind it",
        "what_it_proves": (
            "Once the owner has booked, a queued 'your service is due' note is wrong. "
            "Booking supersedes every pending reminder for that cycle."
        ),
        "steps": [
            "Check the queued message count on GET /api/v1/demo/state.",
            "Book the service from the owner's phone.",
            "Check the count again — the reminders behind it are cancelled, not sent.",
        ],
        "fired_event_types": ["booking.created", "appointment.created"],
    },
    {
        "key": "consent_withdrawal_stops_offers",
        "title": "Withdrawing consent stops offers at once",
        "what_it_proves": (
            "Consent is a ledger, not a flag. Turning offers off in Preferences writes "
            "a withdrawal row and the next decision is a silence with that reason, "
            "while safety recalls and booking updates still arrive."
        ),
        "steps": [
            "Turn offers off in the owner's Preferences.",
            "Run any offer-producing action.",
            "Read the reason log — a silence citing the withdrawal, and the recall still goes.",
        ],
        "fired_event_types": ["consent.withdrawn", "consent.updated"],
        "fired_when_consent_withdrawn": True,
    },
    {
        "key": "monsoon_clock_jump",
        "title": "The demo clock jumps three weeks into the monsoon",
        "what_it_proves": (
            "Every screen reads one clock. Jump three weeks and the service date, the "
            "warranty stage, the document expiries and the monsoon check all move "
            "together — nothing is pinned to the real date."
        ),
        "steps": [
            "GET /api/v1/demo/state and note the effective date.",
            "POST /api/v1/demo/clock with {\"advance_days\": 21}.",
            "POST /api/v1/demo/events/expiry-scan to run the nightly sweep on the new date.",
            "Refresh the phone — the timeline, the papers and the seasonal tip have all moved.",
        ],
        "fired_event_types": ["demo.clock_moved"],
    },
]


# ── helpers ───────────────────────────────────────────────────────────────────


async def _emit(
    db: AsyncSession,
    *,
    tenant_id: uuid.UUID,
    event_type: str,
    payload: dict,
    key: str,
) -> tuple[Event, bool]:
    """One event row per key. Returns (row, created)."""
    existing = (
        await db.execute(select(Event).where(Event.idempotency_key == key))
    ).scalar_one_or_none()
    if existing is not None:
        return existing, False

    row = Event(
        tenant_id=tenant_id,
        event_type=event_type,
        payload_json=payload,
        idempotency_key=key,
        created_at=real_now(),
    )
    db.add(row)
    await db.flush()
    return row, True


async def _generate_vin(db: AsyncSession, seed: str) -> str:
    """A 17-character VIN, stable for the same seed and unique in the table."""
    for attempt in range(20):
        digest = hashlib.sha256(f"{seed}|{attempt}".encode()).hexdigest()
        body = "".join(
            _VIN_ALPHABET[int(digest[i * 2 : i * 2 + 2], 16) % len(_VIN_ALPHABET)]
            for i in range(15)
        )
        vin = f"MA{body}"
        clash = (
            await db.execute(select(Vehicle.id).where(Vehicle.vin == vin))
        ).scalar_one_or_none()
        if clash is None:
            return vin
    raise HTTPException(status_code=500, detail="Could not generate a free VIN")


def _parse_date(raw: str | None, fallback: date) -> date:
    if not raw:
        return fallback
    try:
        return date.fromisoformat(raw)
    except ValueError:
        raise HTTPException(
            status_code=400, detail=f"'{raw}' is not an ISO date, e.g. 2026-03-14"
        )


def _slug(text: str) -> str:
    cleaned = "".join(c.lower() if c.isalnum() else "-" for c in (text or "")).strip("-")
    return (cleaned or "untitled")[:60]


async def _count(db: AsyncSession, stmt) -> int:
    return int((await db.execute(stmt)).scalar() or 0)


async def _run_simulation(
    db: AsyncSession, customer: Customer, body: "SimulateDrivesRequest"
):
    """Drive the trip simulator, whichever shape it has landed in.

    The spec asks for `app.api.trips.simulate_trips_for`. If that reusable
    helper is not there, the owner-facing `POST /api/v1/trips/simulate` handler
    does the same work, so the panel calls it with the owner behind this
    customer rather than refusing the scenario. Both imports are lazy, so the
    panel loads whether or not the trips module exists.
    """
    try:
        from app.api.trips import simulate_trips_for  # type: ignore[attr-defined]
    except ImportError:
        simulate_trips_for = None

    if simulate_trips_for is not None:
        try:
            return await simulate_trips_for(
                db, customer_id=customer.id, profile=body.profile, days=body.days
            )
        except TypeError as exc:
            raise HTTPException(
                status_code=503,
                detail=(
                    "app.api.trips.simulate_trips_for does not accept the demo panel's "
                    f"arguments yet ({exc}). Expected keywords: customer_id, profile, days."
                ),
            )

    try:
        from app.api.trips import SimulateRequest, simulate_trips
    except ImportError:
        raise HTTPException(
            status_code=503,
            detail=(
                "Trip simulation is not available yet: neither "
                "app.api.trips.simulate_trips_for nor app.api.trips.simulate_trips is "
                "in this build. No trips were created."
            ),
        )

    owner = await db.get(OwnerAccount, customer.owner_account_id)
    if owner is None:
        raise HTTPException(status_code=404, detail="Owner account not found")
    try:
        request = SimulateRequest(profile=body.profile, days=body.days)
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=f"profile '{body.profile}' or days {body.days} is not accepted: {exc}",
        )
    try:
        return await simulate_trips(request, owner, db)
    except TypeError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"app.api.trips.simulate_trips could not be driven from the panel ({exc}).",
        )


async def _scenario_state(db: AsyncSession, tenant_id: uuid.UUID) -> list[dict]:
    """Which scenarios a judge has already fired, newest stamp per scenario."""
    wanted: set[str] = set()
    for scenario in SCENARIOS:
        wanted.update(scenario["fired_event_types"])

    rows = (
        await db.execute(
            select(Event.event_type, func.max(Event.created_at))
            .where(Event.tenant_id == tenant_id, Event.event_type.in_(wanted))
            .group_by(Event.event_type)
        )
    ).all()
    stamps = {event_type: last for event_type, last in rows}

    withdrawn = await _count(
        db,
        select(func.count(Consent.id)).where(
            Consent.tenant_id == tenant_id, Consent.granted.is_(False)
        ),
    )

    out: list[dict] = []
    for scenario in SCENARIOS:
        hits = [stamps[t] for t in scenario["fired_event_types"] if t in stamps]
        fired = bool(hits)
        if scenario.get("fired_when_consent_withdrawn") and withdrawn:
            fired = True
        out.append(
            {
                "key": scenario["key"],
                "title": scenario["title"],
                "fired": fired,
                "last_fired_at": max(hits).isoformat() if hits else None,
            }
        )
    return out


# ── state ─────────────────────────────────────────────────────────────────────


@router.get("/state")
async def demo_state(
    staff: Annotated[StaffUser, Depends(_staff_gate)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Everything the panel shows at a glance."""
    tenant_id = staff.tenant_id
    offset = await offset_days(db, tenant_id)
    effective = await clock_today(db, tenant_id)

    owners = await _count(
        db, select(func.count(Customer.id)).where(Customer.tenant_id == tenant_id)
    )
    cars = await _count(
        db, select(func.count(Vehicle.id)).where(Vehicle.tenant_id == tenant_id)
    )
    open_cases = await _count(
        db,
        select(func.count(Case.id)).where(
            Case.tenant_id == tenant_id, Case.status.notin_(CLOSED_CASE_STATUSES)
        ),
    )
    open_complaints = await _count(
        db,
        select(func.count(Case.id)).where(
            Case.tenant_id == tenant_id,
            Case.case_type == "complaint",
            Case.status.notin_(CLOSED_CASE_STATUSES),
        ),
    )
    live_offers = await _count(
        db,
        select(func.count(Offer.id)).where(
            Offer.tenant_id == tenant_id, Offer.status.in_(LIVE_OFFER_STATUSES)
        ),
    )
    queued_messages = await _count(
        db,
        select(func.count(MessageOutbox.id)).where(
            MessageOutbox.tenant_id == tenant_id, MessageOutbox.status == "queued"
        ),
    )
    open_recalls = await _count(
        db,
        select(func.count(VehicleRecall.id))
        .join(Recall, Recall.id == VehicleRecall.recall_id)
        .where(Recall.tenant_id == tenant_id, VehicleRecall.status == "open"),
    )
    documents = await _count(
        db, select(func.count(Document.id)).where(Document.tenant_id == tenant_id)
    )
    simulated_trips = await _count(
        db,
        select(func.count(Trip.id)).where(
            Trip.tenant_id == tenant_id, Trip.source == "simulated"
        ),
    )

    return {
        "tenant_id": str(tenant_id),
        "clock": {
            "offset_days": offset,
            "effective_date": effective.isoformat(),
            "real_date": (effective - timedelta(days=offset)).isoformat(),
        },
        "counts": {
            "owners": owners,
            "cars": cars,
            "open_cases": open_cases,
            "open_complaints": open_complaints,
            "live_offers": live_offers,
            "queued_messages": queued_messages,
            "open_recalls": open_recalls,
            "documents": documents,
            "simulated_trips": simulated_trips,
        },
        "scenarios": await _scenario_state(db, tenant_id),
    }


@router.get("/scenarios")
async def demo_scenarios(
    staff: Annotated[StaffUser, Depends(_staff_gate)],
) -> list[dict]:
    """The one-tap judging scenarios the panel offers."""
    return [
        {
            "key": s["key"],
            "title": s["title"],
            "what_it_proves": s["what_it_proves"],
            "steps": s["steps"],
        }
        for s in SCENARIOS
    ]


# ── the clock ─────────────────────────────────────────────────────────────────


@router.post("/clock")
async def move_clock(
    body: ClockRequest,
    staff: Annotated[StaffUser, Depends(_staff_gate)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Move the demo clock. Every screen reads this, so they all jump together."""
    tenant_id = staff.tenant_id
    previous = await offset_days(db, tenant_id)

    if body.offset_days is None and body.advance_days is None:
        raise HTTPException(
            status_code=400, detail="Give either offset_days or advance_days"
        )
    target = (
        body.offset_days
        if body.offset_days is not None
        else previous + int(body.advance_days or 0)
    )

    await set_offset(db, tenant_id, int(target))
    clear_cache(tenant_id)
    effective = await clock_today(db, tenant_id)

    event, created = await _emit(
        db,
        tenant_id=tenant_id,
        event_type="demo.clock_moved",
        payload={
            "from_offset_days": previous,
            "to_offset_days": int(target),
            "effective_date": effective.isoformat(),
        },
        key=f"demo:clock:{tenant_id}:{int(target)}",
    )
    await log_decision(
        db,
        tenant_id=tenant_id,
        customer_id=None,
        decision="act",
        rule_ids=["demo.panel_action", "demo.clock_moved"],
        summary=f"Demo clock moved from {previous:+d} to {int(target):+d} days; it is now {effective.isoformat()}.",
        facts={"from_offset_days": previous, "to_offset_days": int(target)},
        event_id=event.id,
    )
    await db.commit()
    clear_cache(tenant_id)

    return {
        "offset_days": int(target),
        "previous_offset_days": previous,
        "effective_date": effective.isoformat(),
        "event_id": str(event.id),
        "event_created": created,
    }


# ── a delivery ────────────────────────────────────────────────────────────────


@router.post("/events/deal-delivered", status_code=201)
async def deal_delivered(
    body: DealDeliveredRequest,
    staff: Annotated[StaffUser, Depends(_staff_gate)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """A handover, in one action: account, car, deal, twin and a full glovebox.

    Idempotent on the email. A second call returns the same owner and the same
    car rather than a second identity.
    """
    tenant_id = staff.tenant_id
    email = body.email.strip().lower()
    effective = await clock_today(db, tenant_id)
    delivery = _parse_date(body.delivery_date, effective)

    owner = (
        await db.execute(select(OwnerAccount).where(OwnerAccount.email == email))
    ).scalar_one_or_none()
    created = owner is None
    if owner is not None:
        # The sign-in is shared across dealers, so reusing an account that
        # already belongs to another dealer's owner would hand this dealer a
        # customer who is not theirs. Reuse is only for the same tenant.
        elsewhere = (
            await db.execute(
                select(Customer.id).where(
                    Customer.owner_account_id == owner.id,
                    Customer.tenant_id != tenant_id,
                )
            )
        ).first()
        if elsewhere is not None:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"{email} is already an owner at another dealer. "
                    "Use a different email for this demo."
                ),
            )
    if owner is None:
        owner = OwnerAccount(
            email=email,
            hashed_password=hash_password(DEMO_PASSWORD),
            full_name=body.owner_name,
            phone=body.phone,
            is_active=True,
        )
        db.add(owner)
        await db.flush()

    customer = (
        await db.execute(
            select(Customer).where(
                Customer.owner_account_id == owner.id, Customer.tenant_id == tenant_id
            )
        )
    ).scalar_one_or_none()
    if customer is None:
        customer = Customer(
            tenant_id=tenant_id,
            owner_account_id=owner.id,
            preferred_channel=PreferredChannel.whatsapp,
            preferred_language="en",
            marketing_consent=True,
            service_consent=True,
            driving_insights_consent=True,
            city=body.city,
        )
        db.add(customer)
        await db.flush()

    model_row = (
        await db.execute(
            select(VehicleModel).where(
                VehicleModel.make == body.make,
                VehicleModel.model == body.model,
                VehicleModel.year == body.year,
            )
        )
    ).scalar_one_or_none()
    if model_row is None:
        model_row = VehicleModel(
            make=body.make, model=body.model, year=body.year, variant=body.variant
        )
        db.add(model_row)
        await db.flush()

    vehicle = (
        await db.execute(
            select(Vehicle)
            .where(Vehicle.customer_id == customer.id)
            .order_by(Vehicle.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if vehicle is None:
        vin = await _generate_vin(db, f"{email}|{body.reg_number or body.model}")
        vehicle = Vehicle(
            tenant_id=tenant_id,
            customer_id=customer.id,
            vehicle_model_id=model_row.id,
            vin=vin,
            reg_number=body.reg_number,
            color=body.color,
            purchase_date=delivery,
            delivery_date=delivery,
            odometer_at_delivery=0,
            estimated_daily_km=body.daily_km,
            ownership_stage=OwnershipStage.delivery,
            warranty_expiry_date=delivery + timedelta(days=365 * 3),
            warranty_distance_km=100000,
        )
        db.add(vehicle)
        await db.flush()

    deal = (
        await db.execute(select(Deal).where(Deal.vehicle_id == vehicle.id))
    ).scalar_one_or_none()
    if deal is None:
        deal = Deal(
            tenant_id=tenant_id,
            vehicle_id=vehicle.id,
            customer_id=customer.id,
            salesperson_id=staff.id,
            sale_date=delivery,
        )
        db.add(deal)
        await db.flush()

    # The owner twin, seeded straight from the buyer's answers rather than
    # waiting for a nightly recompute — the judge opens the phone at once.
    twin = (
        await db.execute(select(OwnerTwin).where(OwnerTwin.customer_id == customer.id))
    ).scalar_one_or_none()
    if twin is None:
        twin = OwnerTwin(tenant_id=tenant_id, customer_id=customer.id)
        db.add(twin)
    daily = body.daily_km or 20.0
    if daily >= 50:
        highway, city_ratio, traffic = 0.6, 0.4, "low"
    elif daily >= 25:
        highway, city_ratio, traffic = 0.4, 0.6, "medium"
    else:
        highway, city_ratio, traffic = 0.1, 0.9, "high"
    days_owned = max((effective - delivery).days, 0)
    twin.vehicle_id = vehicle.id
    twin.avg_daily_km = daily
    twin.highway_ratio = highway
    twin.city_ratio = city_ratio
    twin.traffic_intensity = traffic
    twin.estimated_odometer_km = int(daily * days_owned)
    twin.odometer_updated_at = real_now()
    twin.last_service_date = None
    twin.next_service_due_date = delivery + timedelta(days=365)
    twin.next_service_due_km = 10000
    twin.service_trigger = None
    twin.warranty_days_remaining = (
        (vehicle.warranty_expiry_date - effective).days
        if vehicle.warranty_expiry_date
        else None
    )
    twin.warranty_stage = "active"
    twin.stage = (
        OwnershipStage.delivery.value if days_owned < 14 else OwnershipStage.first_weeks.value
    )
    await db.flush()

    documents = await seed_glovebox(
        db, customer=customer, vehicle=vehicle, today=effective
    )

    event, event_created = await _emit(
        db,
        tenant_id=tenant_id,
        event_type="demo.deal_delivered",
        payload={
            "owner_account_id": str(owner.id),
            "customer_id": str(customer.id),
            "vehicle_id": str(vehicle.id),
            "deal_id": str(deal.id),
            "vin": vehicle.vin,
            "reg_number": vehicle.reg_number,
            "make": body.make,
            "model": body.model,
            "year": body.year,
            "variant": body.variant,
            "delivery_date": delivery.isoformat(),
            "daily_km": daily,
            "city": body.city,
            "documents": len(documents),
        },
        key=f"demo:deal-delivered:{email}",
    )
    await log_decision(
        db,
        tenant_id=tenant_id,
        customer_id=customer.id,
        decision="act",
        rule_ids=["demo.panel_action", "deal.delivered"],
        summary=(
            f"{body.owner_name} took delivery of a {body.year} {body.make} {body.model} "
            f"on {delivery.isoformat()}; account, twin and glovebox created."
        ),
        facts={
            "vin": vehicle.vin,
            "delivery_date": delivery.isoformat(),
            "documents": len(documents),
            "new_identity": created,
        },
        event_id=event.id,
    )
    await db.commit()

    return {
        "created": created,
        "owner_email": email,
        "password": DEMO_PASSWORD,
        "owner_account_id": str(owner.id),
        "customer_id": str(customer.id),
        "vehicle_id": str(vehicle.id),
        "vin": vehicle.vin,
        "reg_number": vehicle.reg_number,
        "deal_id": str(deal.id),
        "delivery_date": delivery.isoformat(),
        "effective_date": effective.isoformat(),
        "stage": twin.stage,
        "documents": [
            {
                "id": str(d.id),
                "doc_type": d.doc_type.value if hasattr(d.doc_type, "value") else str(d.doc_type),
                "expiry_date": d.expires_at.isoformat() if d.expires_at else None,
                "doc_number": d.doc_number,
                "issuer": d.issuer,
            }
            for d in documents
        ],
        "event_id": str(event.id),
        "event_created": event_created,
    }


# ── a recall ──────────────────────────────────────────────────────────────────


@router.post("/events/recall-issued", status_code=201)
async def recall_issued(
    body: RecallIssuedRequest,
    staff: Annotated[StaffUser, Depends(_staff_gate)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Issue a manufacturer campaign and match it to cars.

    The matching itself lives in `app.services.recalls`, which is being written
    alongside this panel, so it is imported lazily: the panel works, and says
    plainly what is missing, before that module lands.
    """
    tenant_id = staff.tenant_id
    try:
        from app.services.recalls import issue_recall
    except ImportError:
        raise HTTPException(
            status_code=503,
            detail=(
                "Recall matching is not available yet: app.services.recalls.issue_recall "
                "is not in this build. The recall was not issued."
            ),
        )

    effective = await clock_today(db, tenant_id)
    try:
        outcome = await issue_recall(
            db,
            tenant_id=tenant_id,
            code=body.code,
            title=body.title,
            description=body.description,
            severity=body.severity,
            make=body.make,
            model=body.model,
            year_from=body.year_from,
            year_to=body.year_to,
            remedy=body.remedy,
            labour_hours=body.labour_hours,
            today=effective,
        )
    except TypeError as exc:
        raise HTTPException(
            status_code=503,
            detail=(
                "app.services.recalls.issue_recall does not accept the demo panel's "
                f"arguments yet ({exc}). Expected keywords: tenant_id, code, title, "
                "description, severity, make, model, year_from, year_to, remedy, "
                "labour_hours, today."
            ),
        )

    if isinstance(outcome, dict):
        matched = int(
            outcome.get("matched")
            or outcome.get("matched_vehicles")
            or outcome.get("count")
            or 0
        )
        recall_id = outcome.get("recall_id")
        detail = outcome
    elif isinstance(outcome, int):
        matched, recall_id, detail = outcome, None, {"matched": outcome}
    else:
        matched = int(getattr(outcome, "matched", 0) or 0)
        recall_id = str(getattr(outcome, "id", "") or "") or None
        detail = {"matched": matched}

    event, event_created = await _emit(
        db,
        tenant_id=tenant_id,
        event_type="demo.recall_issued",
        payload={
            "code": body.code,
            "title": body.title,
            "severity": body.severity,
            "make": body.make,
            "model": body.model,
            "year_from": body.year_from,
            "year_to": body.year_to,
            "matched_vehicles": matched,
            "recall_id": str(recall_id) if recall_id else None,
        },
        key=f"demo:recall-issued:{tenant_id}:{body.code}",
    )
    await log_decision(
        db,
        tenant_id=tenant_id,
        customer_id=None,
        decision="act",
        rule_ids=["demo.panel_action", "recall.safety_override"],
        summary=f"Recall {body.code} issued: {body.title}. {matched} car(s) matched.",
        facts={"code": body.code, "matched_vehicles": matched},
        event_id=event.id,
    )
    await db.commit()

    return {
        "code": body.code,
        "recall_id": str(recall_id) if recall_id else None,
        "matched_vehicles": matched,
        "detail": detail,
        "event_id": str(event.id),
        "event_created": event_created,
    }


# ── a week of driving ─────────────────────────────────────────────────────────


@router.post("/events/simulate-drives", status_code=201)
async def simulate_drives(
    body: SimulateDrivesRequest,
    staff: Annotated[StaffUser, Depends(_staff_gate)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Owner A's highway week and Owner B's stop-and-go week, side by side.

    This is the action behind the spec's clearest driving check: the same seven
    days of simulated trips move A's service date out and pull B's brake check
    in. The trip generator lives in `app.api.trips`, imported lazily.
    """
    tenant_id = staff.tenant_id
    customer = await db.get(Customer, body.customer_id)
    if customer is None or customer.tenant_id != tenant_id:
        raise HTTPException(status_code=404, detail="Customer not found")

    effective = await clock_today(db, tenant_id)
    outcome = await _run_simulation(db, customer, body)

    if isinstance(outcome, dict):
        trips = int(
            outcome.get("trips_created")
            or outcome.get("trips")
            or outcome.get("created")
            or outcome.get("count")
            or 0
        )
        detail = outcome
    elif isinstance(outcome, int):
        trips, detail = outcome, {"trips": outcome}
    elif isinstance(outcome, list):
        trips, detail = len(outcome), {"trips": len(outcome)}
    else:
        trips, detail = 0, {"trips": 0}

    event, event_created = await _emit(
        db,
        tenant_id=tenant_id,
        event_type="demo.drives_simulated",
        payload={
            "customer_id": str(body.customer_id),
            "profile": body.profile,
            "days": body.days,
            "trips": trips,
            "effective_date": effective.isoformat(),
        },
        key=(
            f"demo:simulate-drives:{body.customer_id}:{body.profile}:"
            f"{body.days}:{effective.isoformat()}"
        ),
    )
    await log_decision(
        db,
        tenant_id=tenant_id,
        customer_id=body.customer_id,
        decision="act",
        rule_ids=["demo.panel_action", "usage.trips_simulated"],
        summary=(
            f"Simulated {body.days} days of {body.profile} driving "
            f"({trips} trip(s)) for this owner."
        ),
        facts={"profile": body.profile, "days": body.days, "trips": trips},
        event_id=event.id,
    )
    await db.commit()

    return {
        "customer_id": str(body.customer_id),
        "profile": body.profile,
        "days": body.days,
        "trips": trips,
        "detail": detail,
        "effective_date": effective.isoformat(),
        "event_id": str(event.id),
        "event_created": event_created,
    }


# ── a complaint ───────────────────────────────────────────────────────────────


@router.post("/events/open-complaint", status_code=201)
async def open_complaint(
    body: OpenComplaintRequest,
    staff: Annotated[StaffUser, Depends(_staff_gate)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Open a real complaint, so a judge can watch offers pause and resume.

    Idempotent on the customer plus the title: tapping twice reopens nothing and
    returns the case that is already open.
    """
    tenant_id = staff.tenant_id
    customer = await db.get(Customer, body.customer_id)
    if customer is None or customer.tenant_id != tenant_id:
        raise HTTPException(status_code=404, detail="Customer not found")

    key_slug = _slug(body.title)
    supersede_key = f"demo-complaint:{body.customer_id}:{key_slug}"

    case = (
        await db.execute(
            select(Case).where(
                Case.customer_id == body.customer_id,
                Case.supersede_key == supersede_key,
                Case.status.notin_(CLOSED_CASE_STATUSES),
            )
        )
    ).scalar_one_or_none()
    created = case is None
    if case is None:
        case = Case(
            tenant_id=tenant_id,
            customer_id=body.customer_id,
            status="open",
            priority="high",
            title=body.title,
            description=body.description,
            case_type="complaint",
            supersede_key=supersede_key,
        )
        db.add(case)
        await db.flush()
        db.add(
            CaseEvent(
                case_id=case.id,
                status="open",
                note="Opened from the demo panel.",
                actor_type="staff",
                actor_name=staff.full_name,
            )
        )

    twin = (
        await db.execute(select(OwnerTwin).where(OwnerTwin.customer_id == body.customer_id))
    ).scalar_one_or_none()
    if twin is not None:
        twin.has_open_complaint = True
        twin.open_complaint_case_id = case.id

    event, event_created = await _emit(
        db,
        tenant_id=tenant_id,
        event_type="demo.complaint_opened",
        payload={
            "case_id": str(case.id),
            "customer_id": str(body.customer_id),
            "title": body.title,
            "case_type": "complaint",
        },
        key=f"demo:open-complaint:{body.customer_id}:{key_slug}",
    )
    await log_decision(
        db,
        tenant_id=tenant_id,
        customer_id=body.customer_id,
        decision="act",
        rule_ids=["demo.panel_action", "case.complaint_open"],
        summary=(
            f"Complaint opened: {body.title}. Promotions are held for this owner "
            f"until it closes."
        ),
        facts={"case_id": str(case.id), "case_type": "complaint"},
        event_id=event.id,
    )
    await db.commit()

    return {
        "created": created,
        "case_id": str(case.id),
        "customer_id": str(body.customer_id),
        "case_type": "complaint",
        "status": case.status,
        "title": case.title,
        "offers_paused": True,
        "event_id": str(event.id),
        "event_created": event_created,
    }


# ── the nightly expiry sweep, now ─────────────────────────────────────────────


@router.post("/events/expiry-scan")
async def run_expiry_scan(
    staff: Annotated[StaffUser, Depends(_staff_gate)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Run the document expiry sweep on the current effective date."""
    tenant_id = staff.tenant_id
    effective = await clock_today(db, tenant_id)

    results = await expiry_scan(db, tenant_id=tenant_id, today=effective)
    counts = {
        "proposed": sum(1 for r in results if r["status"] == "proposed"),
        "held": sum(1 for r in results if r["status"] == "held"),
        "blocked": sum(1 for r in results if r["status"] == "blocked"),
        "already_sent": sum(1 for r in results if r["status"] == "already_sent"),
    }

    event, event_created = await _emit(
        db,
        tenant_id=tenant_id,
        event_type="demo.expiry_scan",
        payload={
            "effective_date": effective.isoformat(),
            "scanned": len(results),
            **counts,
        },
        key=f"demo:expiry-scan:{tenant_id}:{effective.isoformat()}",
    )
    await log_decision(
        db,
        tenant_id=tenant_id,
        customer_id=None,
        decision="act",
        rule_ids=["demo.panel_action", "document.expiry_scan"],
        summary=(
            f"Expiry sweep on {effective.isoformat()}: {len(results)} document(s) in "
            f"notice, {counts['proposed']} proposed, {counts['held']} held for the dealer."
        ),
        facts={"effective_date": effective.isoformat(), **counts},
        event_id=event.id,
    )
    await db.commit()

    return {
        "effective_date": effective.isoformat(),
        "scanned": len(results),
        "counts": counts,
        "results": results,
        "event_id": str(event.id),
        "event_created": event_created,
    }


# ── put the seed back ─────────────────────────────────────────────────────────


@router.post("/reset")
async def reset_demo(
    staff: Annotated[StaffUser, Depends(_staff_gate)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """One action that restores the seed before each judging run.

    Closes every case, cancels every queued message and pending proposal, drops
    the simulated trips, clears live offers and puts the clock back to zero. It
    drops no tables and deletes no owners, seeded or demo-created, so the sign-in
    a judge has on their phone keeps working.
    """
    tenant_id = staff.tenant_id
    stamp = real_now()
    summary: dict[str, int] = {}

    cases = list(
        (
            await db.execute(
                select(Case).where(
                    Case.tenant_id == tenant_id,
                    Case.status.notin_(CLOSED_CASE_STATUSES),
                )
            )
        ).scalars()
    )
    for case in cases:
        case.status = "closed"
        case.resolved_at = stamp
        db.add(
            CaseEvent(
                case_id=case.id,
                status="closed",
                note="Closed by the demo panel reset.",
                actor_type="system",
                actor_name="demo-reset",
            )
        )
    summary["cases_closed"] = len(cases)

    queued = list(
        (
            await db.execute(
                select(MessageOutbox).where(
                    MessageOutbox.tenant_id == tenant_id,
                    MessageOutbox.status == "queued",
                )
            )
        ).scalars()
    )
    for row in queued:
        row.status = "cancelled"
        row.cancelled_at = stamp
    summary["messages_cancelled"] = len(queued)

    proposals = list(
        (
            await db.execute(
                select(Proposal).where(
                    Proposal.tenant_id == tenant_id,
                    Proposal.status.in_(("pending", "approved", "held")),
                )
            )
        ).scalars()
    )
    for row in proposals:
        row.status = "cancelled"
        row.rejection_reason = "Cleared by the demo panel reset"
    summary["proposals_cancelled"] = len(proposals)

    offers = list(
        (
            await db.execute(
                select(Offer).where(
                    Offer.tenant_id == tenant_id, Offer.status.in_(LIVE_OFFER_STATUSES)
                )
            )
        ).scalars()
    )
    for row in offers:
        row.status = "cancelled"
    summary["offers_cleared"] = len(offers)

    trips = list(
        (
            await db.execute(
                select(Trip).where(Trip.tenant_id == tenant_id, Trip.source == "simulated")
            )
        ).scalars()
    )
    for row in trips:
        await db.delete(row)
    summary["trips_deleted"] = len(trips)

    twins = list(
        (
            await db.execute(select(OwnerTwin).where(OwnerTwin.tenant_id == tenant_id))
        ).scalars()
    )
    for twin in twins:
        twin.has_open_complaint = False
        twin.open_complaint_case_id = None
        twin.in_workshop = False
    summary["twins_cleared"] = len(twins)

    previous_offset = await offset_days(db, tenant_id)
    await set_offset(db, tenant_id, 0)
    clear_cache(tenant_id)
    summary["clock_offset_before"] = previous_offset
    summary["clock_offset_after"] = 0

    effective = await clock_today(db, tenant_id)
    event, event_created = await _emit(
        db,
        tenant_id=tenant_id,
        event_type="demo.reset",
        payload={"effective_date": effective.isoformat(), **summary},
        key=f"demo:reset:{tenant_id}:{stamp.isoformat(timespec='seconds')}",
    )
    await log_decision(
        db,
        tenant_id=tenant_id,
        customer_id=None,
        decision="act",
        rule_ids=["demo.panel_action", "demo.reset"],
        summary=(
            f"Demo reset: {summary['cases_closed']} case(s) closed, "
            f"{summary['messages_cancelled']} queued message(s) cancelled, "
            f"{summary['offers_cleared']} offer(s) cleared, "
            f"{summary['trips_deleted']} simulated trip(s) deleted, clock back to zero."
        ),
        facts=summary,
        event_id=event.id,
    )
    await db.commit()
    clear_cache(tenant_id)

    return {
        "reset": True,
        "effective_date": effective.isoformat(),
        "cleared": summary,
        "kept": "tenants, stores, staff, owners, cars, deals and documents",
        "event_id": str(event.id),
        "event_created": event_created,
    }
