"""Owner journey API — the stage-aware home, the 12-month timeline, offers,
warranty, the trade-in window, part health, and the shared service-due figures.

Everything is computed on read from the source tables. Every date on every one
of these screens comes from `app.services.service_due.service_due()`, so Home,
the timeline, Owner 360, chat and the console cannot give the owner three
different answers to "when is my next service?" — which is exactly what the
audit found. `GET /service-due` exposes that one payload directly for chat and
the staff console.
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
from app.models.ai import LoyaltyAccount, OwnerTwin, Valuation
from app.models.owner import Customer, OwnerAccount
from app.models.service import RepairOrder
from app.models.vehicle import Deal, Vehicle
from app.services.clock import today as clock_today
from app.services.decisions import log_decision
from app.services.journey import (
    build_health_card,
    build_renewals,
    build_timeline,
    compute_stage,
    compute_tradein,
    compute_warranty,
    offers_for,
    part_health,
    recalls_for,
    season_for,
)
from app.services.policy import open_complaint
from app.services.service_due import service_due

router = APIRouter(prefix="/api/v1/journey", tags=["journey"])


class _Ctx:
    """The signed-in owner's customer record, car, twin and today's date."""

    __slots__ = ("customer", "vehicle", "twin", "today")

    def __init__(self, customer: Customer, vehicle: Vehicle, twin: OwnerTwin | None, today: date):
        self.customer = customer
        self.vehicle = vehicle
        self.twin = twin
        self.today = today


async def _context(owner: OwnerAccount, db: AsyncSession) -> _Ctx:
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


async def _repair_orders(db: AsyncSession, vehicle_id: uuid.UUID) -> list[RepairOrder]:
    return list(
        (
            await db.execute(
                select(RepairOrder)
                .where(RepairOrder.vehicle_id == vehicle_id)
                .order_by(RepairOrder.open_date.desc().nullslast())
            )
        )
        .scalars()
        .all()
    )


async def _valuation_and_deal(db: AsyncSession, vehicle_id: uuid.UUID):
    valuation = (
        await db.execute(
            select(Valuation)
            .where(Valuation.vehicle_id == vehicle_id)
            .order_by(Valuation.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    deal = (
        await db.execute(select(Deal).where(Deal.vehicle_id == vehicle_id))
    ).scalar_one_or_none()
    return valuation, deal


# ── the shared answer ─────────────────────────────────────────────────────────


@router.get("/service-due")
async def journey_service_due(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """The single source of truth for the next service: the due range, the due
    odometer, which limit comes first, and the booking if there is one.

    Home, the timeline, Owner 360, chat and the staff console all read this, so
    the numbers are identical wherever the owner looks.
    """
    ctx = await _context(owner, db)
    return await service_due(db, vehicle=ctx.vehicle, twin=ctx.twin, today=ctx.today)


# ── Home (F17) ────────────────────────────────────────────────────────────────


@router.get("/home")
async def journey_home(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """The stage-aware home screen: the lifecycle layout, banners in priority
    order (a safety recall first, then the workshop, then an open complaint),
    the weekly health card, the season banner, renewals, loyalty, and the same
    service-due payload the timeline uses."""
    ctx = await _context(owner, db)
    customer, vehicle, twin, today = ctx.customer, ctx.vehicle, ctx.twin, ctx.today

    due = await service_due(db, vehicle=vehicle, twin=twin, today=today)
    odo = due["odometer_km"]
    ros = await _repair_orders(db, vehicle.id)

    # detailed: the warranty-ending and out-of-warranty stages on Home list what
    # stops being covered and what a plan costs, so Home must not have to make a
    # second round trip to find out.
    warranty = compute_warranty(
        vehicle,
        odometer_km=odo,
        today=today,
        detailed=True,
        offers_allowed=await _offers_allowed(db, customer, twin),
    )
    stage = await compute_stage(
        db,
        vehicle=vehicle,
        twin=twin,
        warranty=warranty,
        repair_orders=ros,
        today=today,
        due=due,
    )

    recalls = await recalls_for(db, vehicle_id=vehicle.id)
    complaint = await open_complaint(db, customer.id)
    season = await season_for(db, tenant_id=customer.tenant_id, city=customer.city, today=today)

    # Banners, highest priority first. A safety recall outranks everything.
    banners: list[dict] = []
    for recall in recalls:
        banners.append(
            {
                "kind": "recall",
                "priority": 1,
                "title": recall.get("title") or "Safety recall on your car",
                "subtitle": recall.get("remedy") or recall.get("description") or "",
                "severity": recall.get("severity", "normal"),
                "action": "Book the recall fix",
                "recall_id": recall.get("id") or recall.get("recall_id"),
            }
        )
    if twin is not None and twin.in_workshop:
        banners.append(
            {
                "kind": "in_workshop",
                "priority": 2,
                "title": "Your car is in the workshop",
                "subtitle": "We will tell you as soon as anything changes.",
                "action": "See the job",
            }
        )
    if complaint is not None:
        banners.append(
            {
                "kind": "open_complaint",
                "priority": 3,
                "title": "We are on your complaint",
                "subtitle": complaint.title,
                "action": "See the case",
                "case_id": str(complaint.id),
            }
        )
    banners.sort(key=lambda b: b["priority"])

    # The audit caught the app still showing weekly km after driving-insights
    # consent was withdrawn. The card is withheld whole, not blanked out.
    insights_on = bool(customer.driving_insights_consent)
    health = (
        await build_health_card(
            db, vehicle=vehicle, twin=twin, odometer_km=odo, due=due, today=today
        )
        if insights_on
        else None
    )

    loyalty = (
        await db.execute(select(LoyaltyAccount).where(LoyaltyAccount.customer_id == customer.id))
    ).scalar_one_or_none()

    await db.commit()

    return {
        "today": today.isoformat(),
        "stage": stage["key"],
        "stage_title": stage["title"],
        "stage_subtitle": stage["subtitle"],
        "vehicle": _vehicle_card(vehicle, odo),
        "banners": banners,
        "recalls": recalls,
        "in_workshop": bool(twin.in_workshop) if twin else False,
        "open_complaint": (
            None
            if complaint is None
            else {"case_id": str(complaint.id), "title": complaint.title, "status": complaint.status}
        ),
        "service_due": due,
        "health_card": health,
        "health_card_hidden_reason": (
            None if insights_on else "Driving insights are off in your preferences."
        ),
        "season_banner": season,
        "warranty": warranty,
        "renewals": await build_renewals(db, vehicle=vehicle, today=today),
        "loyalty": {
            "tier": loyalty.tier if loyalty else (twin.loyalty_tier if twin else "bronze"),
            "points": loyalty.points_balance if loyalty else (twin.loyalty_points if twin else 0),
        },
    }


# ── the 12-month plan (F17) ───────────────────────────────────────────────────


@router.get("/timeline")
async def journey_timeline(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
    months: int = 12,
):
    """The next N months as one plan, built from the source tables on read:
    the service due range, part checks, insurance and PUC expiry, the warranty
    end, every booking, declined work and the upgrade window."""
    ctx = await _context(owner, db)
    vehicle, twin, today = ctx.vehicle, ctx.twin, ctx.today

    due = await service_due(db, vehicle=vehicle, twin=twin, today=today)
    odo = due["odometer_km"]

    warranty = compute_warranty(vehicle, odometer_km=odo, today=today)
    valuation, deal = await _valuation_and_deal(db, vehicle.id)
    tradein = compute_tradein(vehicle, valuation, deal, odometer_km=odo, today=today)

    items = await build_timeline(
        db,
        vehicle=vehicle,
        twin=twin,
        odometer_km=odo,
        due=due,
        warranty=warranty,
        tradein=tradein,
        today=today,
        months=months,
    )
    return {
        "today": today.isoformat(),
        "months": months,
        "service_due": due,
        "items": items,
    }


# ── offers (F5) ───────────────────────────────────────────────────────────────


@router.get("/offers")
async def journey_offers(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """Accessory offers scored against how the car is actually driven and the
    season.

    Only a real complaint holds offers back. The audit found an open hand-off
    doing it too — asking to talk to a person silently hid the owner's offers —
    so the check is `open_complaint()` from the policy gate, which knows the
    difference between case types.
    """
    ctx = await _context(owner, db)
    customer, vehicle, twin, today = ctx.customer, ctx.vehicle, ctx.twin, ctx.today

    complaint = await open_complaint(db, customer.id)
    if complaint is not None:
        await log_decision(
            db,
            tenant_id=customer.tenant_id,
            customer_id=customer.id,
            decision="hold",
            rule_ids=["case.complaint_open"],
            summary="Offers held while a complaint is open.",
            facts={"case_id": str(complaint.id), "case_title": complaint.title},
        )
        await db.commit()
        return {
            "offers": [],
            "held": True,
            "hold_reason": "A complaint is open — offers resume once it is resolved.",
            "rule_ids": ["case.complaint_open"],
        }

    if not customer.marketing_consent:
        await log_decision(
            db,
            tenant_id=customer.tenant_id,
            customer_id=customer.id,
            decision="hold",
            rule_ids=["consent.marketing_off"],
            summary="Offers held: marketing consent is off.",
        )
        await db.commit()
        return {
            "offers": [],
            "held": True,
            "hold_reason": "Offers are switched off in your preferences.",
            "rule_ids": ["consent.marketing_off"],
        }

    due = await service_due(db, vehicle=vehicle, twin=twin, today=today)
    offers = await offers_for(
        db,
        customer=customer,
        vehicle=vehicle,
        twin=twin,
        odometer_km=due["odometer_km"],
        today=today,
    )
    await db.commit()
    return {"offers": offers, "held": False, "hold_reason": None, "rule_ids": []}


# ── warranty (F6) ─────────────────────────────────────────────────────────────


async def _offers_allowed(db: AsyncSession, customer, twin) -> bool:
    """Whether a price may be put in front of this owner right now.

    The same gate the offers engine uses, so the warranty screen cannot show
    a plan price to somebody whose offers are switched off or whose complaint
    is open — which is exactly what it was doing.
    """
    from app.services import policy

    verdict = await policy.evaluate(
        db, customer=customer, purpose="offer", channel="app", twin=twin,
        check_fatigue=False,
    )
    return verdict.allowed


@router.get("/warranty")
async def journey_warranty(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """What is covered, what stops being covered and when — by time or by
    estimated distance, whichever comes first."""
    ctx = await _context(owner, db)
    due = await service_due(db, vehicle=ctx.vehicle, twin=ctx.twin, today=ctx.today)
    return compute_warranty(
        ctx.vehicle,
        odometer_km=due["odometer_km"],
        today=ctx.today,
        detailed=True,
        offers_allowed=await _offers_allowed(db, ctx.customer, ctx.twin),
    )


# ── trade-in (F7) ─────────────────────────────────────────────────────────────


@router.get("/tradein")
async def journey_tradein(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """The trade-in window: a value range, the loan payoff and the equity
    between them. A range, never a promise — and held while a complaint is
    open, which a hand-off does not count as."""
    # One answer, from `app.api.offers.tradein_view`. This card used to compute
    # its own valuation and its own hold, so it could disagree with the offers
    # screen about whether the window was even open. Now it cannot.
    from app.api.offers import tradein_view

    ctx = await _context(owner, db)
    return await tradein_view(
        db, customer=ctx.customer, vehicle=ctx.vehicle, twin=ctx.twin, today=ctx.today
    )


# ── part health (F13) ─────────────────────────────────────────────────────────


@router.get("/part-health")
async def journey_part_health(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """Per-part health cards for the vehicle profile: status, the last
    measurement taken at a visit, today's estimate and the action to take."""
    ctx = await _context(owner, db)
    due = await service_due(db, vehicle=ctx.vehicle, twin=ctx.twin, today=ctx.today)
    odo = due["odometer_km"]
    return {
        "today": ctx.today.isoformat(),
        "vehicle": _vehicle_card(ctx.vehicle, odo),
        "service_due": due,
        "parts": await part_health(
            db, vehicle=ctx.vehicle, twin=ctx.twin, odometer_km=odo, today=ctx.today
        ),
    }
