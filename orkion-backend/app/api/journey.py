"""Owner journey API — stage-aware home, 12-month timeline, offers, warranty,
trade-in window and part health. Everything here is computed on read from the
source tables, so no new tables or migrations are involved."""
from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_owner, get_session
from app.models.ai import Case, LoyaltyAccount, OwnerTwin, Valuation
from app.models.document import Document
from app.models.owner import Customer, OwnerAccount
from app.models.service import Appointment, RepairOrder
from app.models.vehicle import Deal, Vehicle
from app.services.journey import (
    build_health_card,
    build_offers,
    build_part_health,
    build_timeline,
    compute_stage,
    compute_tradein,
    compute_warranty,
)

router = APIRouter(prefix="/api/v1/journey", tags=["journey"])


async def _owner_context(owner: OwnerAccount, db: AsyncSession):
    """Resolve the signed-in owner's customer record, primary vehicle and twin."""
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


def _odometer(vehicle: Vehicle, twin: OwnerTwin | None) -> int:
    """Best estimate of today's odometer: the twin when it has one, else the
    delivery reading grown by the vehicle's estimated daily distance."""
    if twin and twin.estimated_odometer_km:
        return int(twin.estimated_odometer_km)
    base = vehicle.odometer_at_delivery or 0
    if vehicle.delivery_date:
        days = max((date.today() - vehicle.delivery_date).days, 0)
        base += int(days * (vehicle.estimated_daily_km or 20.0))
    return base


async def _repair_orders(vehicle_id: uuid.UUID, db: AsyncSession) -> list[RepairOrder]:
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


@router.get("/home")
async def journey_home(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """F17 — the stage-aware home screen: lifecycle stage, this week's health
    card, and the headline items the owner should act on."""
    customer, vehicle, twin = await _owner_context(owner, db)
    odo = _odometer(vehicle, twin)
    ros = await _repair_orders(vehicle.id, db)

    open_cases = list(
        (
            await db.execute(
                select(Case).where(Case.customer_id == customer.id, Case.status != "closed")
            )
        )
        .scalars()
        .all()
    )
    docs = list(
        (await db.execute(select(Document).where(Document.vehicle_id == vehicle.id)))
        .scalars()
        .all()
    )
    loyalty = (
        await db.execute(select(LoyaltyAccount).where(LoyaltyAccount.customer_id == customer.id))
    ).scalar_one_or_none()

    warranty = compute_warranty(vehicle, odo)
    stage = compute_stage(vehicle, warranty, ros, twin)
    health = build_health_card(vehicle, twin, odo, ros)

    model = vehicle.vehicle_model
    return {
        "stage": stage["key"],
        "stage_title": stage["title"],
        "stage_subtitle": stage["subtitle"],
        "vehicle": {
            "id": str(vehicle.id),
            "make": model.make if model else None,
            "model": model.model if model else None,
            "year": model.year if model else None,
            "reg_number": vehicle.reg_number,
            "color": vehicle.color,
            "odometer_km": odo,
        },
        "health_card": health,
        "warranty": warranty,
        "open_complaint": len(open_cases) > 0,
        "in_workshop": bool(twin.in_workshop) if twin else False,
        "loyalty": {
            "tier": loyalty.tier if loyalty else "bronze",
            "points": loyalty.points_balance if loyalty else 0,
        },
        "documents_expiring": [
            {
                "doc_type": d.doc_type.value if hasattr(d.doc_type, "value") else str(d.doc_type),
                "expires_at": d.expires_at.isoformat() if d.expires_at else None,
                "days_to_expiry": (d.expires_at - date.today()).days if d.expires_at else None,
            }
            for d in docs
            if d.expires_at and 0 <= (d.expires_at - date.today()).days <= 60
        ],
    }


@router.get("/timeline")
async def journey_timeline(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
    months: int = 12,
):
    """F17 — the next N months as one plan: services, part checks, document
    renewals, warranty end, booked visits and the upgrade window."""
    customer, vehicle, twin = await _owner_context(owner, db)
    odo = _odometer(vehicle, twin)
    ros = await _repair_orders(vehicle.id, db)

    docs = list(
        (await db.execute(select(Document).where(Document.vehicle_id == vehicle.id)))
        .scalars()
        .all()
    )
    appts = list(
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

    warranty = compute_warranty(vehicle, odo)
    tradein = compute_tradein(vehicle, valuation, deal, odo)
    items = build_timeline(
        vehicle=vehicle,
        twin=twin,
        odometer_km=odo,
        repair_orders=ros,
        documents=docs,
        appointments=appts,
        warranty=warranty,
        tradein=tradein,
        months=months,
    )
    return {"months": months, "items": items}


@router.get("/offers")
async def journey_offers(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """F5 — accessory offers scored against how the car is actually driven and
    the season. Held back entirely while a complaint is open, and gated on the
    owner's marketing consent."""
    customer, vehicle, twin = await _owner_context(owner, db)
    odo = _odometer(vehicle, twin)

    open_case = (
        await db.execute(
            select(Case).where(Case.customer_id == customer.id, Case.status != "closed").limit(1)
        )
    ).scalar_one_or_none()

    if open_case is not None:
        return {
            "offers": [],
            "held": True,
            "hold_reason": "A complaint is open — offers resume once it is resolved.",
        }
    if not customer.marketing_consent:
        return {
            "offers": [],
            "held": True,
            "hold_reason": "Offers are switched off in your preferences.",
        }

    return {"offers": build_offers(vehicle, twin, odo), "held": False, "hold_reason": None}


@router.get("/warranty")
async def journey_warranty(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """F6 — what is covered, what stops being covered and when, by time or by
    estimated distance, whichever comes first."""
    customer, vehicle, twin = await _owner_context(owner, db)
    odo = _odometer(vehicle, twin)
    return compute_warranty(vehicle, odo, detailed=True)


@router.get("/tradein")
async def journey_tradein(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """F7 — the trade-in window: a value range, the loan payoff and the equity
    between them. Always a range, never a promise."""
    customer, vehicle, twin = await _owner_context(owner, db)
    odo = _odometer(vehicle, twin)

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

    open_case = (
        await db.execute(
            select(Case).where(Case.customer_id == customer.id, Case.status != "closed").limit(1)
        )
    ).scalar_one_or_none()

    result = compute_tradein(vehicle, valuation, deal, odo)
    if open_case is not None:
        result["open"] = False
        result["hold_reason"] = "A complaint is open — trade-in talk waits until it is resolved."
    return result


@router.get("/part-health")
async def journey_part_health(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """F13 — per-part health cards for the vehicle profile: status, last
    measurement, today's estimate and the action the owner can take."""
    customer, vehicle, twin = await _owner_context(owner, db)
    odo = _odometer(vehicle, twin)
    ros = await _repair_orders(vehicle.id, db)

    model = vehicle.vehicle_model
    return {
        "vehicle": {
            "id": str(vehicle.id),
            "make": model.make if model else None,
            "model": model.model if model else None,
            "year": model.year if model else None,
            "color": vehicle.color,
            "reg_number": vehicle.reg_number,
            "odometer_km": odo,
        },
        "parts": build_part_health(vehicle, twin, odo, ros),
    }
