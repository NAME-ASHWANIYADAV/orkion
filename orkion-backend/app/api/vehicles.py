import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.deps import get_current_owner, get_session
from app.models.owner import Customer, OwnerAccount
from app.models.vehicle import Vehicle
from app.schemas.vehicle import VehicleDetailOut, VehicleOut

router = APIRouter(prefix="/api/v1/vehicles", tags=["vehicles"])


async def _get_customer_for_owner(
    owner: OwnerAccount, db: AsyncSession
) -> Customer | None:
    result = await db.execute(
        select(Customer).where(Customer.owner_account_id == owner.id)
    )
    return result.scalars().first()


@router.get("/", response_model=list[VehicleOut])
async def list_vehicles(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    customer = await _get_customer_for_owner(owner, db)
    if not customer:
        return []

    result = await db.execute(
        select(Vehicle)
        .where(Vehicle.customer_id == customer.id)
        .options(selectinload(Vehicle.vehicle_model))
        .order_by(Vehicle.delivery_date.desc())
    )
    return result.scalars().all()


@router.get("/{vehicle_id}", response_model=VehicleDetailOut)
async def get_vehicle(
    vehicle_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    customer = await _get_customer_for_owner(owner, db)
    if not customer:
        raise HTTPException(status_code=404, detail="Vehicle not found")

    result = await db.execute(
        select(Vehicle)
        .where(Vehicle.id == vehicle_id, Vehicle.customer_id == customer.id)
        .options(selectinload(Vehicle.vehicle_model), selectinload(Vehicle.repair_orders))
    )
    vehicle = result.scalar_one_or_none()
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    return vehicle
