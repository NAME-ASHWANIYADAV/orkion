"""Owner Twin service — compute and persist the digital profile for a customer+vehicle.

The twin keeps a copy of the figures the screens show, so the console and the
nightly jobs can read them without recomputing. The audit found that copy had
drifted: Owner 360 showed a next-service date no other screen agreed with. So
every service figure written here now comes from `service_due()` — the same
call Home, the timeline and chat make — and the lifecycle stage comes from
`compute_stage()`. The twin is a cache of the shared answer, never a second
opinion.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.ai import OwnerTwin
from app.models.owner import Customer
from app.models.vehicle import Vehicle
from app.models.service import RepairOrder
from app.services.clock import today as clock_today
from app.services.service_due import odometer_estimate, service_due


async def get_or_create_twin(session: AsyncSession, customer_id: uuid.UUID) -> OwnerTwin:
    result = await session.execute(
        select(OwnerTwin).where(OwnerTwin.customer_id == customer_id)
    )
    twin = result.scalar_one_or_none()
    if twin:
        return twin

    customer = await session.get(Customer, customer_id)
    if not customer:
        raise ValueError(f"Customer {customer_id} not found")

    twin = OwnerTwin(
        tenant_id=customer.tenant_id,
        customer_id=customer_id,
        created_at=datetime.now(timezone.utc),
        updated_at=datetime.now(timezone.utc),
    )
    session.add(twin)
    await session.flush()
    return twin


#: How long an owner typically keeps a car before it is sold on. The forward
#: half of lifetime value is only counted up to this point.
OWNERSHIP_YEARS = 8.0
#: Visits a year, used only to annualise an owner whose history is too short
#: to divide by.
SERVICES_A_YEAR = 1.5


async def refresh_twin(session: AsyncSession, customer_id: uuid.UUID) -> OwnerTwin:
    """Recompute Owner Twin from latest data. Idempotent — safe to call repeatedly."""
    twin = await get_or_create_twin(session, customer_id)

    customer = await session.execute(
        select(Customer)
        .options(selectinload(Customer.vehicles))
        .where(Customer.id == customer_id)
    )
    customer_obj = customer.scalar_one_or_none()
    if not customer_obj:
        return twin

    # Pick primary vehicle (most recently delivered)
    vehicles = sorted(
        [v for v in customer_obj.vehicles if not getattr(v, "sold_at", None)],
        key=lambda v: v.delivery_date or date(2000, 1, 1),
        reverse=True,
    )
    if not vehicles:
        twin.updated_at = datetime.now(timezone.utc)
        await session.flush()
        return twin

    vehicle = vehicles[0]
    twin.vehicle_id = vehicle.id
    today = await clock_today(session, customer_obj.tenant_id)

    # Driving profile
    daily_km = vehicle.estimated_daily_km or 20.0
    twin.avg_daily_km = daily_km
    if daily_km >= 50:
        twin.highway_ratio = 0.6
        twin.city_ratio = 0.4
        twin.traffic_intensity = "low"
    elif daily_km >= 25:
        twin.highway_ratio = 0.4
        twin.city_ratio = 0.6
        twin.traffic_intensity = "medium"
    else:
        twin.highway_ratio = 0.1
        twin.city_ratio = 0.9
        twin.traffic_intensity = "high"

    # Estimated odometer — the same estimate every screen reads.
    twin.estimated_odometer_km = await odometer_estimate(
        session, vehicle=vehicle, twin=twin, today=today
    )
    twin.odometer_updated_at = datetime.now(timezone.utc)

    # Service history
    ros = await session.execute(
        select(RepairOrder)
        .where(RepairOrder.vehicle_id == vehicle.id)
        .order_by(RepairOrder.close_date.desc().nullslast(), RepairOrder.open_date.desc())
    )
    all_ros = ros.scalars().all()

    closed_ros = [r for r in all_ros if r.close_date]
    if closed_ros:
        twin.last_service_date = closed_ros[0].close_date

    # Next service — read straight off the shared answer, never recomputed here.
    # `next_service_due_date` holds the START of the estimated range: the
    # earliest day the service is due, which is the day a reminder works to.
    # The console shows the full range by calling service_due() itself.
    due = await service_due(session, vehicle=vehicle, twin=twin, today=today)
    twin.next_service_due_date = date.fromisoformat(due["due_from"])
    twin.next_service_due_km = due["due_km"]
    twin.service_trigger = "overdue" if due["overdue"] else due["limit"]

    # Warranty — from compute_warranty, so the stored stage accounts for the
    # distance limit as well as the expiry date, exactly as the screen does.
    # The twin keeps its own older vocabulary; the mapping is one to one.
    from app.services.journey import compute_stage, compute_warranty

    warranty = compute_warranty(
        vehicle, odometer_km=twin.estimated_odometer_km or 0, today=today
    )
    twin.warranty_days_remaining = warranty["effective_days_remaining"]
    twin.warranty_stage = {
        "in_warranty": "active",
        "ending": "expiring_soon",
        "expired": "expired",
        "unknown": "unknown",
    }[warranty["stage"]]

    # Lifecycle stage — compute_stage writes it onto the twin itself, so the
    # stored stage and the home layout are the same decision.
    await compute_stage(
        session,
        vehicle=vehicle,
        twin=twin,
        warranty=warranty,
        repair_orders=list(all_ros),
        today=today,
        due=due,
    )

    # ── Churn risk ───────────────────────────────────────────────────────────
    # The old version added 0.4 for an 18-month gap and 0.3 for an open
    # complaint, and the at-risk list asks for more than 0.5. Only a lapsed
    # owner who had ALSO complained could ever clear that bar, so the owner
    # this product exists to catch — the one who quietly stopped coming and
    # said nothing — scored 0.4 and never appeared on any list.
    #
    # The signals below are all measured already: the service history, the
    # owner's own due window, an open complaint, and whether messages sent to
    # them are ever answered. Each carries its reason in the same words the
    # staff screen shows, so the score and its explanation cannot drift apart.
    risk = 0.0
    reasons: list[dict] = []

    def add(weight: float, code: str, text: str) -> None:
        """Record what a signal contributed, so the parts add up to the score."""
        nonlocal risk
        risk += weight
        reasons.append({"code": code, "text": text, "weight": round(weight, 2)})

    if twin.last_service_date:
        months_since_service = (today - twin.last_service_date).days / 30
        gap = int(months_since_service)
        if months_since_service > 24:
            add(0.45, "service_lapsed", f"No service for {gap} months")
        elif months_since_service > 18:
            add(0.35, "service_lapsed", f"No service for {gap} months")
        elif months_since_service > 12:
            add(0.20, "service_overdue", f"Last service was {gap} months ago")
        elif months_since_service > 9:
            add(0.10, "service_overdue", f"Last service was {gap} months ago")
    elif vehicle.delivery_date and (today - vehicle.delivery_date).days > 365:
        add(0.30, "never_serviced", "Has never returned since delivery")

    # Past the window this owner's own driving puts them in, not a calendar guess.
    if twin.service_trigger == "overdue":
        add(0.20, "past_due_window", "Past their service due date")

    if twin.has_open_complaint:
        add(0.25, "open_complaint", "A complaint is still open")

    # Messages go out and nothing comes back. The column defaults to 1.0, so
    # this only ever fires where there is real evidence of silence.
    rate = twin.response_rate if twin.response_rate is not None else 1.0
    if rate < 0.15:
        add(0.20, "stopped_replying", "Answers almost nothing we send")
    elif rate < 0.35:
        add(0.10, "stopped_replying", f"Answers about {round(rate * 100)}% of messages")

    twin.churn_risk_score = min(risk, 1.0)
    extended = dict(twin.extended_json or {})
    extended["churn_reasons"] = reasons
    twin.extended_json = extended

    # Lifetime value.
    #
    # This used to be a flat 50,000 plus 3,500 a visit, which meant the
    # dashboard's "lifetime value" was really a visit count wearing a rupee
    # sign, and the "high-value owner" rule that decides who gets a call
    # instead of a message ranked owners by how often they turned up rather
    # than by what they were worth. It is now money that was actually
    # invoiced, plus what this owner is on course to spend before the car
    # leaves them.
    #
    # Two things are deliberate. The forward half is discounted by the churn
    # risk computed just above, because an owner about to leave will not spend
    # their remaining years here. And where no repair order carries an amount,
    # the estimate stays None rather than inventing one — a figure the dealer
    # cannot trace to an invoice is worse than an empty cell.
    billed = [float(r.total_amount) for r in closed_ros if r.total_amount is not None]
    if billed:
        spent = sum(billed)
        owned_days = (
            (today - vehicle.delivery_date).days if vehicle.delivery_date else 0
        )
        # Under a year of history is too short to annualise: a single early
        # service would imply a decade of spending at that rate.
        if owned_days >= 365:
            per_year = spent / (owned_days / 365)
        else:
            per_year = sum(billed) / len(billed) * SERVICES_A_YEAR
        years_owned = owned_days / 365
        years_left = max(0.0, OWNERSHIP_YEARS - years_owned)
        keeps = 1.0 - min(twin.churn_risk_score or 0.0, 1.0)
        twin.clv_estimate = round(spent + per_year * years_left * keeps, 2)
    else:
        twin.clv_estimate = None

    twin.updated_at = datetime.now(timezone.utc)
    await session.flush()
    return twin


async def mark_in_workshop(session: AsyncSession, customer_id: uuid.UUID, in_workshop: bool) -> None:
    twin = await get_or_create_twin(session, customer_id)
    twin.in_workshop = in_workshop
    twin.updated_at = datetime.now(timezone.utc)
    await session.flush()


async def set_open_complaint(session: AsyncSession, customer_id: uuid.UUID, has_complaint: bool) -> None:
    twin = await get_or_create_twin(session, customer_id)
    twin.has_open_complaint = has_complaint
    twin.updated_at = datetime.now(timezone.utc)
    await session.flush()
