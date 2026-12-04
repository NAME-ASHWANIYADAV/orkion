import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.deps import get_current_staff, get_session
from app.models.owner import Customer, OwnerAccount
from app.models.staff import StaffUser
from app.models.vehicle import Vehicle
from pydantic import BaseModel

router = APIRouter(prefix="/api/v1/staff", tags=["staff"])


class CustomerListItem(BaseModel):
    id: uuid.UUID
    owner_account_id: uuid.UUID
    full_name: str
    email: str
    preferred_channel: str
    vehicle_count: int

    model_config = {"from_attributes": True}


class CustomerDetail(BaseModel):
    id: uuid.UUID
    owner_account_id: uuid.UUID
    full_name: str
    email: str
    phone: str | None
    preferred_channel: str
    preferred_language: str
    marketing_consent: bool
    service_consent: bool
    vehicles: list[dict]

    model_config = {"from_attributes": True}


@router.get("/customers/", response_model=list[CustomerListItem])
async def list_customers(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
):
    result = await db.execute(
        select(Customer, OwnerAccount, func.count(Vehicle.id).label("vehicle_count"))
        .join(OwnerAccount, Customer.owner_account_id == OwnerAccount.id)
        .outerjoin(Vehicle, Vehicle.customer_id == Customer.id)
        .where(Customer.tenant_id == staff.tenant_id)
        .group_by(Customer.id, OwnerAccount.id)
        .offset(skip)
        .limit(limit)
    )
    rows = result.all()
    items = []
    for customer, owner, vehicle_count in rows:
        items.append(
            CustomerListItem(
                id=customer.id,
                owner_account_id=owner.id,
                full_name=owner.full_name,
                email=owner.email,
                preferred_channel=customer.preferred_channel.value,
                vehicle_count=vehicle_count,
            )
        )
    return items


@router.get("/customers/{customer_id}", response_model=CustomerDetail)
async def get_customer(
    customer_id: uuid.UUID,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    result = await db.execute(
        select(Customer, OwnerAccount)
        .join(OwnerAccount, Customer.owner_account_id == OwnerAccount.id)
        .where(Customer.id == customer_id, Customer.tenant_id == staff.tenant_id)
    )
    row = result.first()
    if not row:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Customer not found")

    customer, owner = row

    vehicles_result = await db.execute(
        select(Vehicle).where(Vehicle.customer_id == customer.id)
    )
    vehicles = [
        {"id": str(v.id), "vin": v.vin, "reg_number": v.reg_number, "ownership_stage": v.ownership_stage.value}
        for v in vehicles_result.scalars().all()
    ]

    return CustomerDetail(
        id=customer.id,
        owner_account_id=owner.id,
        full_name=owner.full_name,
        email=owner.email,
        phone=owner.phone,
        preferred_channel=customer.preferred_channel.value,
        preferred_language=customer.preferred_language,
        marketing_consent=customer.marketing_consent,
        service_consent=customer.service_consent,
        vehicles=vehicles,
    )
