"""Offers API — one live accessory offer, the rules behind it, and trade-in.

Three audit findings land here. The app said "silence" with no rule, so `GET /`
now returns the gate's reason and rule ids whenever it is holding. The fit rules
were invisible, so `GET /rules` and `PATCH /rules/{id}` put them in front of the
dealer. And a "yes" to a trade-in created nothing, so `POST /tradein/interest`
writes a real `StaffTask` the sales console picks up.
"""
from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.deps import get_current_owner, get_current_staff, require_role
from app.db.session import get_session
from app.models.ai import OwnerTwin, Valuation
from app.models.engine import Offer, OfferRule, StaffTask
from app.models.owner import Customer, OwnerAccount
from app.models.service import RepairOrder, RepairOrderStatus
from app.models.staff import StaffRole, StaffUser
from app.models.vehicle import Deal, Vehicle
from app.services.clock import now as clock_now
from app.services.clock import today as clock_today
from app.services.decisions import explain, log_decision
from app.services.offers import (
    accept_offer,
    decline_offer,
    live_offers,
    refresh_offers,
    seed_rules,
)
from app.services.policy import evaluate

router = APIRouter(prefix="/api/v1/offers", tags=["offers"])

# How long ORKION stays quiet about a trade-in after a "not now".
SNOOZE_DAYS = 90

TRADEIN_SUPERSEDE = "trade_in:{customer_id}"


# ── owner context ─────────────────────────────────────────────────────────────


async def _owner_context(
    owner: OwnerAccount, db: AsyncSession
) -> tuple[Customer, Vehicle, OwnerTwin | None]:
    customer = (
        await db.execute(
            select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
        )
    ).scalar_one_or_none()
    if not customer:
        raise HTTPException(status_code=404, detail="No customer record for this account")

    vehicle = (
        await db.execute(
            select(Vehicle)
            .options(selectinload(Vehicle.vehicle_model))
            .where(Vehicle.customer_id == customer.id)
            .order_by(Vehicle.delivery_date.desc().nullslast())
            .limit(1)
        )
    ).scalar_one_or_none()
    if not vehicle:
        raise HTTPException(status_code=404, detail="No vehicle on this account")

    twin = (
        await db.execute(select(OwnerTwin).where(OwnerTwin.customer_id == customer.id))
    ).scalar_one_or_none()
    return customer, vehicle, twin


async def _odometer(
    db: AsyncSession, vehicle: Vehicle, twin: OwnerTwin | None, today: date
) -> int:
    """Today's best odometer estimate, on the app's clock and not the wall's."""
    if twin and twin.estimated_odometer_km:
        return int(twin.estimated_odometer_km)
    base = vehicle.odometer_at_delivery or 0
    if vehicle.delivery_date:
        days = max((today - vehicle.delivery_date).days, 0)
        base += int(days * (vehicle.estimated_daily_km or 20.0))
    return base


# ── the one live offer ────────────────────────────────────────────────────────


@router.get("")
@router.get("/")
async def get_offers(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The owner's single live offer, or the reason there is none.

    The spec allows ONE live offer at a time, so `offers` is never longer than
    one item. When the gate is holding, `held` is true and `hold_reason` is a
    sentence the owner can read — the audit found the app saying nothing at all.
    """
    customer, vehicle, twin = await _owner_context(owner, db)
    today = await clock_today(db, customer.tenant_id)
    odo = await _odometer(db, vehicle, twin, today)

    await seed_rules(db, customer.tenant_id)
    await refresh_offers(
        db,
        customer=customer,
        vehicle=vehicle,
        twin=twin,
        odometer_km=odo,
        today=today,
    )
    rows = await live_offers(
        db,
        customer=customer,
        vehicle=vehicle,
        twin=twin,
        odometer_km=odo,
        today=today,
    )
    gate = await evaluate(db, customer=customer, purpose="offer", twin=twin)
    await db.commit()

    return {
        "offers": rows,
        "held": not gate.allowed,
        "hold_reason": None if gate.allowed else gate.reason,
        "rule_ids": gate.rule_ids,
        "plain": explain(gate.rule_ids),
        "max_live": 1,
        "as_of": today.isoformat(),
    }


async def _owned_offer(
    db: AsyncSession, customer: Customer, offer_id: uuid.UUID
) -> Offer:
    offer = (
        await db.execute(
            select(Offer).where(Offer.id == offer_id, Offer.customer_id == customer.id)
        )
    ).scalar_one_or_none()
    if offer is None:
        raise HTTPException(status_code=404, detail="Offer not found")
    return offer


@router.post("/{offer_id}/accept")
async def post_accept(
    offer_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Say yes. It either joins a booked visit or becomes a mock order."""
    customer, vehicle, _ = await _owner_context(owner, db)
    offer = await _owned_offer(db, customer, offer_id)
    if offer.status in ("accepted", "declined"):
        raise HTTPException(
            status_code=409, detail=f"This offer is already {offer.status}."
        )
    today = await clock_today(db, customer.tenant_id)
    result = await accept_offer(
        db, offer=offer, customer=customer, vehicle=vehicle, today=today
    )
    await db.commit()
    return {"status": offer.status, **result}


@router.post("/{offer_id}/decline")
async def post_decline(
    offer_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Say no. Recorded, and the same offer never comes back."""
    customer, _, _ = await _owner_context(owner, db)
    offer = await _owned_offer(db, customer, offer_id)
    if offer.status in ("accepted", "declined"):
        raise HTTPException(
            status_code=409, detail=f"This offer is already {offer.status}."
        )
    result = await decline_offer(db, offer=offer)
    await db.commit()
    return {"status": offer.status, **result}


# ── the dealer's rules table ──────────────────────────────────────────────────


def _rule_dict(rule: OfferRule) -> dict:
    return {
        "id": str(rule.id),
        "rule_code": rule.rule_code,
        "signal": rule.signal,
        "accessory_name": rule.accessory_name,
        "accessory_sku": rule.accessory_sku,
        "price": float(rule.price) if rule.price is not None else None,
        "reason_template": rule.reason_template,
        "priority": rule.priority,
        "active": rule.active,
        "created_at": rule.created_at.isoformat() if rule.created_at else None,
    }


class RulePatch(BaseModel):
    """Everything a dealer may change about a rule. The signal stays editable
    too, because a store that sees rough roads in the city wants to say so."""

    signal: str | None = None
    accessory_name: str | None = None
    accessory_sku: str | None = None
    price: float | None = None
    reason_template: str | None = None
    priority: int | None = Field(default=None, ge=0, le=100)
    active: bool | None = None


@router.get("/rules")
async def get_rules(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The offer-fit rules, in priority order. The audit's "invisible rules"."""
    await seed_rules(db, staff.tenant_id)
    rules = list(
        (
            await db.execute(
                select(OfferRule)
                .where(OfferRule.tenant_id == staff.tenant_id)
                .order_by(OfferRule.priority.desc(), OfferRule.rule_code.asc())
            )
        ).scalars()
    )
    await db.commit()
    return {
        "rules": [_rule_dict(r) for r in rules],
        "signals": sorted({r.signal for r in rules}),
        "editable_by": "dealer_admin",
        "note": (
            "Rules match on road mix, season and forecast only. How someone "
            "drives is never used to sell them anything."
        ),
    }


@router.patch("/rules/{rule_id}")
async def patch_rule(
    rule_id: uuid.UUID,
    payload: RulePatch,
    staff: Annotated[StaffUser, Depends(require_role(StaffRole.dealer_admin))],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Edit one rule. Only a dealer admin, and every change leaves a reason row."""
    rule = (
        await db.execute(
            select(OfferRule).where(
                OfferRule.id == rule_id, OfferRule.tenant_id == staff.tenant_id
            )
        )
    ).scalar_one_or_none()
    if rule is None:
        raise HTTPException(status_code=404, detail="Rule not found")

    changes = payload.model_dump(exclude_unset=True, exclude_none=True)
    if not changes:
        raise HTTPException(status_code=400, detail="Nothing to change")

    before = {k: getattr(rule, k) for k in changes}
    for field, value in changes.items():
        setattr(rule, field, value)
    await db.flush()

    await log_decision(
        db,
        tenant_id=staff.tenant_id,
        customer_id=None,
        decision="act",
        rule_ids=["offer.rule_edited"],
        summary=f"{staff.full_name or 'A dealer admin'} edited rule {rule.rule_code}",
        facts={
            "rule_id": str(rule.id),
            "rule_code": rule.rule_code,
            "staff_id": str(staff.id),
            "before": {k: (float(v) if hasattr(v, "quantize") else v) for k, v in before.items()},
            "after": changes,
        },
    )
    await db.commit()
    return {"rule": _rule_dict(rule), "changed": list(changes)}


# ── trade-in ──────────────────────────────────────────────────────────────────


async def _tradein_task(db: AsyncSession, customer_id: uuid.UUID) -> StaffTask | None:
    return (
        await db.execute(
            select(StaffTask).where(
                StaffTask.supersede_key == TRADEIN_SUPERSEDE.format(customer_id=customer_id)
            )
        )
    ).scalar_one_or_none()


async def _service_history(db: AsyncSession, vehicle_id: uuid.UUID) -> list[dict]:
    orders = list(
        (
            await db.execute(
                select(RepairOrder)
                .where(RepairOrder.vehicle_id == vehicle_id)
                .order_by(RepairOrder.close_date.desc().nullslast())
            )
        ).scalars()
    )
    return [
        {
            "ro_number": ro.ro_number,
            "status": ro.status.value if hasattr(ro.status, "value") else str(ro.status),
            "service_type": (
                ro.service_type.value
                if hasattr(ro.service_type, "value")
                else str(ro.service_type)
            ),
            "open_date": ro.open_date.isoformat() if ro.open_date else None,
            "close_date": ro.close_date.isoformat() if ro.close_date else None,
            "odometer_in": ro.odometer_in,
            "total_amount": float(ro.total_amount) if ro.total_amount is not None else None,
        }
        for ro in orders
    ]


async def _tradein_figures(
    db: AsyncSession, vehicle: Vehicle, odometer_km: int, today: date
) -> dict:
    """The weekly valuation, the payoff, and the equity between them.

    Equity is the LOW end of the range minus the payoff, so the number the owner
    sees is the one they can count on rather than the best case.
    """
    valuation = (
        await db.execute(
            select(Valuation)
            .where(Valuation.vehicle_id == vehicle.id)
            .order_by(Valuation.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    deal = (
        await db.execute(select(Deal).where(Deal.vehicle_id == vehicle.id))
    ).scalar_one_or_none()

    if valuation is not None:
        low, high = float(valuation.estimated_low), float(valuation.estimated_high)
        source = valuation.source
        valid_until = valuation.valid_until.isoformat() if valuation.valid_until else None
        stale = bool(valuation.valid_until and valuation.valid_until < today)
    else:
        base = float(deal.sale_price) if deal and deal.sale_price else 800_000.0
        years = (
            (today - vehicle.delivery_date).days / 365 if vehicle.delivery_date else 1.0
        )
        retained = max(0.85**years, 0.25)
        km_penalty = max(1 - (odometer_km / 200_000) * 0.25, 0.75)
        mid = base * retained * km_penalty
        low, high = round(mid * 0.92, -3), round(mid * 1.08, -3)
        source = "estimate"
        valid_until = None
        stale = False

    payoff = float(deal.loan_outstanding) if deal and deal.loan_outstanding else 0.0
    years_owned = (
        (today - vehicle.delivery_date).days / 365 if vehicle.delivery_date else 0.0
    )
    return {
        "value_low": int(low),
        "value_high": int(high),
        "loan_payoff": int(payoff),
        "equity": int(low - payoff),
        "equity_low": int(low - payoff),
        "equity_high": int(high - payoff),
        "source": source,
        "valid_until": valid_until,
        "valuation_stale": stale,
        "odometer_km": odometer_km,
        "years_owned": round(years_owned, 1),
    }


async def tradein_view(
    db: AsyncSession, *, customer: Customer, vehicle: Vehicle, twin, today: date
) -> dict:
    """The one trade-in answer, for every screen that shows one.

    The audit's second root cause was each screen computing its own dates and
    figures. Home, the journey card and this endpoint all call this, so the
    value range, the equity and the hold are the same wherever an owner looks.
    """
    odo = await _odometer(db, vehicle, twin, today)

    figures = await _tradein_figures(db, vehicle, odo, today)
    task = await _tradein_task(db, customer.id)
    gate = await evaluate(db, customer=customer, purpose="tradein", twin=twin)

    rule_ids = list(gate.rule_ids)
    held = not gate.allowed
    hold_reason = None if gate.allowed else gate.reason

    snoozed_until = task.snooze_until if task else None
    if snoozed_until and snoozed_until > today:
        held = True
        rule_ids = ["tradein.snoozed"]
        hold_reason = f"You asked us not to raise this until {snoozed_until.isoformat()}."

    proposal_open = bool(
        task is not None
        and task.task_type == "trade_in_lead"
        and task.status in ("open", "in_progress")
    )
    if proposal_open:
        rule_ids = rule_ids + ["tradein.lead_open"]

    return {
        **figures,
        "open": (not held) and figures["equity"] > 0,
        "proposal_open": proposal_open,
        "held": held,
        "hold_reason": hold_reason,
        "rule_ids": rule_ids,
        "plain": explain(rule_ids),
        "snoozed_until": snoozed_until.isoformat() if snoozed_until else None,
        "as_of": today.isoformat(),
        "note": (
            "A range, not a promise — the final figure comes from an inspection "
            "at the store."
        ),
    }


@router.get("/tradein")
async def get_tradein(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The upgrade window: a range, the payoff, the equity, and any hold."""
    customer, vehicle, twin = await _owner_context(owner, db)
    today = await clock_today(db, customer.tenant_id)
    view = await tradein_view(db, customer=customer, vehicle=vehicle, twin=twin, today=today)
    await db.commit()
    return view


@router.post("/tradein/interest")
async def post_tradein_interest(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """A "yes" creates a real lead for a salesperson, carrying the figures.

    This is the audit's "a yes to a trade-in creates nothing": the task holds
    the value range, the loan payoff and the service history, so the person who
    calls back is not starting from a blank screen.
    """
    customer, vehicle, twin = await _owner_context(owner, db)
    today = await clock_today(db, customer.tenant_id)
    stamp = await clock_now(db, customer.tenant_id)
    odo = await _odometer(db, vehicle, twin, today)

    figures = await _tradein_figures(db, vehicle, odo, today)
    history = await _service_history(db, vehicle.id)

    store_id = (
        await db.execute(
            select(RepairOrder.store_id)
            .where(RepairOrder.vehicle_id == vehicle.id)
            .order_by(RepairOrder.open_date.desc().nullslast())
            .limit(1)
        )
    ).scalar_one_or_none()

    model = vehicle.vehicle_model
    car = " ".join(
        str(p) for p in (getattr(model, "make", None), getattr(model, "model", None)) if p
    ) or "their car"
    payload = {
        **figures,
        "vehicle": {
            "id": str(vehicle.id),
            "vin": vehicle.vin,
            "reg_number": vehicle.reg_number,
            "make": getattr(model, "make", None),
            "model": getattr(model, "model", None),
            "variant": getattr(model, "variant", None),
            "year": getattr(model, "year", None),
        },
        "service_history": history,
        "service_visits": sum(
            1 for h in history if h["status"] == RepairOrderStatus.closed.value
        ),
        "owner": {"name": owner.full_name, "phone": owner.phone, "email": owner.email},
        "raised_on": today.isoformat(),
    }

    key = TRADEIN_SUPERSEDE.format(customer_id=customer.id)
    task = await _tradein_task(db, customer.id)
    title = f"Trade-in interest — {owner.full_name or 'owner'} ({car})"
    summary = (
        f"Said yes to a trade-in. Range {figures['value_low']:,}–"
        f"{figures['value_high']:,}, payoff {figures['loan_payoff']:,}, "
        f"equity {figures['equity']:,}."
    )
    if task is None:
        task = StaffTask(
            tenant_id=customer.tenant_id,
            store_id=store_id,
            customer_id=customer.id,
            vehicle_id=vehicle.id,
            task_type="trade_in_lead",
            title=title,
            summary=summary,
            reason="The owner tapped yes on the trade-in card in the app.",
            payload_json=payload,
            priority="high",
            assigned_role="salesperson",
            status="open",
            due_at=stamp + timedelta(days=2),
            supersede_key=key,
        )
        db.add(task)
    else:
        task.task_type = "trade_in_lead"
        task.title = title
        task.summary = summary
        task.payload_json = payload
        task.priority = "high"
        task.assigned_role = "salesperson"
        task.status = "open"
        task.outcome = None
        task.snooze_until = None
        task.store_id = task.store_id or store_id
        task.vehicle_id = vehicle.id
        task.due_at = stamp + timedelta(days=2)
    await db.flush()

    await log_decision(
        db,
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        decision="act",
        rule_ids=["tradein.positive_equity", "tradein.lead_created"],
        summary="Trade-in lead created for a salesperson.",
        facts={"task_id": str(task.id), **figures},
    )
    await db.commit()

    return {
        "outcome": "lead_created",
        "task_id": str(task.id),
        "task_type": task.task_type,
        "assigned_role": task.assigned_role,
        "status": task.status,
        "due_at": task.due_at.isoformat() if task.due_at else None,
        "message": (
            "A salesperson has your figures and the car's history, and will call "
            "you within two working days."
        ),
    }


@router.post("/tradein/not-now")
async def post_tradein_not_now(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """A "not now" is honoured for 90 days, and ORKION stops asking."""
    customer, vehicle, _ = await _owner_context(owner, db)
    today = await clock_today(db, customer.tenant_id)
    snooze_until = today + timedelta(days=SNOOZE_DAYS)

    key = TRADEIN_SUPERSEDE.format(customer_id=customer.id)
    task = await _tradein_task(db, customer.id)
    if task is None:
        task = StaffTask(
            tenant_id=customer.tenant_id,
            customer_id=customer.id,
            vehicle_id=vehicle.id,
            task_type="trade_in_snooze",
            title=f"Trade-in: not now — {owner.full_name or 'owner'}",
            summary=f"Owner asked us not to raise a trade-in until {snooze_until.isoformat()}.",
            reason="The owner tapped not now on the trade-in card.",
            payload_json={"snoozed_on": today.isoformat(), "days": SNOOZE_DAYS},
            priority="low",
            status="closed",
            outcome="not_now",
            snooze_until=snooze_until,
            supersede_key=key,
        )
        db.add(task)
    else:
        task.status = "closed"
        task.outcome = "not_now"
        task.snooze_until = snooze_until
        task.payload_json = {
            **(task.payload_json or {}),
            "snoozed_on": today.isoformat(),
            "days": SNOOZE_DAYS,
        }
    await db.flush()

    await log_decision(
        db,
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        decision="hold",
        rule_ids=["tradein.snoozed"],
        summary=f"Trade-in snoozed until {snooze_until.isoformat()}.",
        facts={
            "task_id": str(task.id),
            "outcome": "not_now",
            "snooze_until": snooze_until.isoformat(),
            "days": SNOOZE_DAYS,
        },
    )
    await db.commit()

    return {
        "outcome": "not_now",
        "task_id": str(task.id),
        "snoozed_until": snooze_until.isoformat(),
        "message": f"We will not raise this again until {snooze_until.isoformat()}.",
    }
