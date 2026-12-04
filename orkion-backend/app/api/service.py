"""Service booking API — owner can book a service appointment."""
from __future__ import annotations

import uuid
from datetime import date, datetime, time, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_owner
from app.db.session import get_session
from app.models.owner import Customer, OwnerAccount
from app.models.service import Appointment, AppointmentStatus, RepairOrder, WorkshopSlot
from app.models.store import Store
from app.models.vehicle import Vehicle

router = APIRouter(prefix="/api/v1/service", tags=["service"])


class BookRequest(BaseModel):
    vehicle_id: uuid.UUID
    service_type: str = "routine"
    preferred_date: date
    notes: str | None = None


@router.post("/book", status_code=201)
async def book_appointment(
    body: BookRequest,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    # Resolve customer
    cust_result = await session.execute(
        select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
    )
    customer = cust_result.scalar_one_or_none()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer profile not found")

    # Verify vehicle belongs to this customer
    vehicle = await session.get(Vehicle, body.vehicle_id)
    if not vehicle or vehicle.customer_id != customer.id:
        raise HTTPException(status_code=404, detail="Vehicle not found")

    # A car is not tied to one store, so book at the store that last serviced it
    # and fall back to the first store in the owner's dealer group.
    store_id = (
        await session.execute(
            select(RepairOrder.store_id)
            .where(RepairOrder.vehicle_id == vehicle.id)
            .order_by(RepairOrder.open_date.desc().nullslast())
            .limit(1)
        )
    ).scalar_one_or_none()
    if store_id is None:
        store_id = (
            await session.execute(
                select(Store.id).where(Store.tenant_id == customer.tenant_id).limit(1)
            )
        ).scalar_one_or_none()
    if store_id is None:
        raise HTTPException(status_code=404, detail="No store available to book at")

    # Find or create a workshop slot for the preferred date
    slot_result = await session.execute(
        select(WorkshopSlot)
        .where(
            WorkshopSlot.store_id == store_id,
            WorkshopSlot.slot_date == body.preferred_date,
            WorkshopSlot.is_available == True,
        )
        .limit(1)
    )
    slot = slot_result.scalar_one_or_none()

    if not slot:
        # Create a synthetic slot for the requested date at 9am
        slot = WorkshopSlot(
            store_id=store_id,
            slot_date=body.preferred_date,
            slot_time=time(9, 0),
            duration_minutes=60,
            is_available=True,
        )
        session.add(slot)
        await session.flush()

    # Create appointment
    appointment = Appointment(
        tenant_id=customer.tenant_id,
        vehicle_id=body.vehicle_id,
        customer_id=customer.id,
        slot_id=slot.id,
        status=AppointmentStatus.pending,
        service_notes=body.notes,
    )
    session.add(appointment)

    # Mark slot unavailable
    slot.is_available = False
    await session.commit()
    await session.refresh(appointment)

    return {
        "id": str(appointment.id),
        "vehicle_id": str(body.vehicle_id),
        "appointment_date": str(body.preferred_date),
        "slot_time": str(slot.slot_time),
        "status": appointment.status.value,
        "service_type": body.service_type,
    }


@router.get("/my-appointments")
async def list_my_appointments(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> list[dict]:
    cust_result = await session.execute(
        select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
    )
    customer = cust_result.scalar_one_or_none()
    if not customer:
        return []

    result = await session.execute(
        select(Appointment, WorkshopSlot)
        .join(WorkshopSlot, Appointment.slot_id == WorkshopSlot.id)
        .where(Appointment.customer_id == customer.id)
        .order_by(WorkshopSlot.slot_date.desc())
        .limit(20)
    )
    rows = result.all()

    return [
        {
            "id": str(appt.id),
            "vehicle_id": str(appt.vehicle_id),
            "appointment_date": str(slot.slot_date),
            "slot_time": str(slot.slot_time),
            "status": appt.status.value,
            "service_notes": appt.service_notes,
        }
        for appt, slot in rows
    ]
