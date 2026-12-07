"""Service booking: slots, the appointment screen, moving, cancelling, and a
preview of the day-before note.

The third-party audit found booking was the weakest flow in the build: a
booking was a bare date with no time, nothing could be moved or cancelled,
there was no screen to look at afterwards, a second booking for the same day
went through, the day-before note had no leave-by time and nowhere to tap for
directions, the owner was always sent to the selling store however far they had
moved, and loyalty tier was stored but never applied. Every sum behind those
fixes lives in `app.services.scheduling`; this module is the HTTP skin over it.
"""
from __future__ import annotations

import uuid
from datetime import date, time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.deps import get_current_owner
from app.db.session import get_session
from app.models.ai import OwnerTwin
from app.models.engine import Offer
from app.models.owner import Customer, OwnerAccount
from app.models.service import Appointment, AppointmentStatus, WorkshopSlot
from app.models.store import Store
from app.models.vehicle import Vehicle
from app.services import scheduling
from app.services.clock import now as clock_now, today as clock_today
from app.services.decisions import explain, log_decision
from app.services.policy import evaluate

router = APIRouter(prefix="/api/v1/service", tags=["service"])


# ----------------------------------------------------------------- schemas


class BookRequest(BaseModel):
    vehicle_id: uuid.UUID
    service_type: str = "routine"
    preferred_date: date
    slot_id: uuid.UUID | None = None
    notes: str | None = None


class AppointmentPatch(BaseModel):
    action: Literal["move", "cancel"] = "move"
    slot_id: uuid.UUID | None = None


# ----------------------------------------------------------------- helpers


async def _customer(owner: OwnerAccount, db: AsyncSession) -> Customer:
    customer = (
        await db.execute(
            select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
        )
    ).scalar_one_or_none()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer profile not found")
    return customer


async def _owned_vehicle(
    vehicle_id: uuid.UUID | None, customer: Customer, db: AsyncSession
) -> Vehicle:
    """The car asked for, checked against this owner; else their newest car."""
    stmt = (
        select(Vehicle)
        .options(selectinload(Vehicle.vehicle_model))
        .where(Vehicle.customer_id == customer.id)
    )
    if vehicle_id is not None:
        stmt = stmt.where(Vehicle.id == vehicle_id)
    else:
        stmt = stmt.order_by(Vehicle.delivery_date.desc().nullslast())
    vehicle = (await db.execute(stmt.limit(1))).scalar_one_or_none()
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    return vehicle


async def _resolve_store(customer: Customer, vehicle: Vehicle, db: AsyncSession) -> Store:
    try:
        return await scheduling.resolve_store(db, customer=customer, vehicle=vehicle)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _vehicle_label(vehicle: Vehicle) -> str:
    model = getattr(vehicle, "vehicle_model", None)
    if model is None:
        return vehicle.reg_number or str(vehicle.vin)
    parts = [model.make, model.model, model.variant]
    return " ".join(p for p in parts if p)


async def _filled(
    db: AsyncSession,
    appt: Appointment,
    slot,
    customer: Customer,
    store: Store | None,
) -> tuple[str | None, int | None, list]:
    """The leave-by time, the drive and the tier benefits for one appointment.

    A visit booked before the owner's address or their loyalty tier was on file
    was stored with none of these, and the card went on showing a blank where
    the whole point of the day-before note is. They are worked out on read when
    the stored value is missing, and written back so the next read is free.
    """
    leave = _hhmm(appt.leave_by_time)
    drive = appt.drive_minutes
    benefits = list(appt.benefits_json or [])

    if (leave is None or drive is None) and store is not None and slot is not None:
        try:
            leave_time, minutes = await scheduling.leave_by(
                db, store=store, customer=customer, slot=slot
            )
            if leave_time is not None:
                appt.leave_by_time = leave_time
                appt.drive_minutes = minutes
                leave, drive = _hhmm(leave_time), minutes
        except Exception:
            # A missing drive time is worth a blank, never a failed screen.
            pass

    if not benefits:
        try:
            benefits = await scheduling.apply_tier_benefits(db, customer=customer)
            if benefits:
                appt.benefits_json = benefits
        except Exception:
            benefits = []

    return leave, drive, benefits


async def _store_dict(db: AsyncSession, store: Store, customer: Customer) -> dict:
    minutes = await scheduling.drive_minutes_between(db, store=store, customer=customer)
    return {
        "id": str(store.id),
        "name": store.name,
        "address": store.address,
        "city": store.city,
        "drive_minutes": minutes,
        "maps_url": scheduling.maps_url(store),
    }


def _hhmm(value: time | None) -> str | None:
    return value.strftime("%H:%M") if value else None


async def _accessory_lines(
    db: AsyncSession, *, customer: Customer, vehicle: Vehicle, appointment_id: uuid.UUID | None
) -> list[dict]:
    """Accessories the owner said yes to that are waiting to be fitted.

    An accepted offer rides along on the next visit instead of becoming a
    second trip, and the appointment screen has to say so.
    """
    stmt = select(Offer).where(
        Offer.customer_id == customer.id,
        Offer.status == "accepted",
    )
    offers = list((await db.execute(stmt)).scalars())
    lines = []
    for offer in offers:
        if offer.vehicle_id is not None and offer.vehicle_id != vehicle.id:
            continue
        if offer.fitted_appointment_id not in (None, appointment_id):
            continue
        lines.append(
            {
                "offer_id": str(offer.id),
                "title": offer.title,
                "price": float(offer.price) if offer.price is not None else None,
                "reason": offer.reason,
            }
        )
    return lines


async def _twin(customer: Customer, db: AsyncSession) -> OwnerTwin | None:
    return (
        await db.execute(select(OwnerTwin).where(OwnerTwin.customer_id == customer.id))
    ).scalar_one_or_none()


def _can_change(appt: Appointment, slot: WorkshopSlot | None, now_date: date) -> bool:
    """A booking can still be moved or cancelled while it is live and ahead."""
    if appt.status not in scheduling.LIVE_STATUSES:
        return False
    if slot is None or slot.slot_date is None:
        return False
    return slot.slot_date >= now_date


async def _appointment_payload(
    db: AsyncSession,
    *,
    appt: Appointment,
    slot: WorkshopSlot | None,
    customer: Customer,
    vehicle: Vehicle,
    store: Store,
    now_date: date,
) -> dict:
    changeable = _can_change(appt, slot, now_date)
    leave, drive, benefits = await _filled(db, appt, slot, customer, store)
    return {
        "id": str(appt.id),
        "status": appt.status.value,
        "service_type": appt.service_type,
        "vehicle": {
            "id": str(vehicle.id),
            "label": _vehicle_label(vehicle),
            "reg_number": vehicle.reg_number,
            "vin": vehicle.vin,
        },
        "store": await _store_dict(db, store, customer),
        "slot": scheduling.slot_dict(slot) if slot else None,
        "appointment_date": slot.slot_date.isoformat() if slot and slot.slot_date else None,
        "slot_time": _hhmm(slot.slot_time) if slot else None,
        "leave_by_time": leave,
        "drive_minutes": drive,
        "benefits": benefits,
        "fitting_lines": list(appt.fitting_lines_json or []),
        "pickup_drop": bool(appt.pickup_drop),
        "notes": appt.service_notes,
        "can_move": changeable,
        "can_cancel": changeable,
    }


# ------------------------------------------------------------------- slots


@router.get("/slots")
async def available_slots(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
    vehicle_id: uuid.UUID | None = Query(default=None),
    from_date: date | None = Query(default=None),
    days: int = Query(default=14, ge=1, le=60),
) -> dict:
    """Bookable times, and the store they are at.

    The store is resolved for this owner, not for whoever sold the car — the
    audit's missing address-based store switch.
    """
    customer = await _customer(owner, session)
    vehicle = await _owned_vehicle(vehicle_id, customer, session)
    store = await _resolve_store(customer, vehicle, session)

    now = await clock_now(session, customer.tenant_id)
    start = from_date or now.date()
    slots = await scheduling.find_slots(
        session, store_id=store.id, from_date=start, days=days, now=now
    )
    # find_slots fills in a day's board the first time anyone looks at it.
    await session.commit()

    return {
        "store": await _store_dict(session, store, customer),
        "from_date": start.isoformat(),
        "days": days,
        "slots": slots,
    }


# -------------------------------------------------------------------- book


@router.post("/book", status_code=201)
async def book_appointment(
    body: BookRequest,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    customer = await _customer(owner, session)
    vehicle = await _owned_vehicle(body.vehicle_id, customer, session)
    store = await _resolve_store(customer, vehicle, session)

    # One visit per service, not two. The audit booked the same car twice on
    # the same day; anything inside a week of an existing booking is that
    # booking, so we send the owner to it instead of making a second one.
    clash = await scheduling.existing_booking_near(
        session, vehicle_id=vehicle.id, target=body.preferred_date
    )
    if clash is not None:
        existing, existing_slot = clash
        raise HTTPException(
            status_code=409,
            detail={
                "message": "This car is already booked in around that date.",
                "rule_ids": ["service.already_booked"],
                "plain": explain(["service.already_booked"]),
                "appointment_id": str(existing.id),
                "appointment_date": existing_slot.slot_date.isoformat()
                if existing_slot.slot_date
                else None,
                "slot_time": _hhmm(existing_slot.slot_time),
                "status": existing.status.value,
            },
        )

    try:
        slot = await scheduling.ensure_slot(
            session, store_id=store.id, day=body.preferred_date, slot_id=body.slot_id
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    benefits = await scheduling.apply_tier_benefits(session, customer=customer)
    leave_time, drive_minutes = await scheduling.leave_by(
        session, slot=slot, store=store, customer=customer
    )

    twin = await _twin(customer, session)
    cycle = scheduling.service_cycle(
        twin.next_service_due_date if twin else None, slot.slot_date or body.preferred_date
    )

    appointment = Appointment(
        tenant_id=customer.tenant_id,
        vehicle_id=vehicle.id,
        customer_id=customer.id,
        slot_id=slot.id,
        status=AppointmentStatus.pending,
        service_notes=body.notes,
        service_type=body.service_type,
        benefits_json=benefits,
        fitting_lines_json=[],
        leave_by_time=leave_time,
        drive_minutes=drive_minutes,
        pickup_drop=scheduling.has_benefit(benefits, "pickup_drop"),
        supersede_key=scheduling.reminder_supersede_key(customer.id, cycle),
    )
    session.add(appointment)
    await scheduling.take_slot(session, slot)
    await session.flush()

    # Accessories the owner already accepted ride along on this visit.
    lines = await _accessory_lines(
        session, customer=customer, vehicle=vehicle, appointment_id=appointment.id
    )
    appointment.fitting_lines_json = lines
    for line in lines:
        offer = await session.get(Offer, uuid.UUID(line["offer_id"]))
        if offer is not None:
            offer.fitted_appointment_id = appointment.id

    # booking.created: once it is booked, a queued "your service is due" note
    # is wrong. Every pending cycle for this owner goes, not just this one.
    cancelled = await scheduling.cancel_pending_reminders(
        session,
        customer_id=customer.id,
        supersede_key=scheduling.reminder_key_prefix(customer.id),
    )

    await log_decision(
        session,
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        decision="act",
        rule_ids=["service.already_booked"],
        summary="Booking created; pending reminders cancelled",
        facts={
            "appointment_id": str(appointment.id),
            "store_id": str(store.id),
            "slot_date": slot.slot_date.isoformat() if slot.slot_date else None,
            "slot_time": _hhmm(slot.slot_time),
            "service_type": body.service_type,
            "reminders_cancelled": cancelled,
            "supersede_key": appointment.supersede_key,
        },
    )

    await session.commit()
    await session.refresh(appointment)

    now_date = await clock_today(session, customer.tenant_id)
    payload = await _appointment_payload(
        session,
        appt=appointment,
        slot=slot,
        customer=customer,
        vehicle=vehicle,
        store=store,
        now_date=now_date,
    )
    payload["reminders_cancelled"] = cancelled
    payload["vehicle_id"] = str(vehicle.id)
    return payload


# ---------------------------------------------------------- my appointments


@router.get("/my-appointments")
async def list_my_appointments(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> list[dict]:
    customer = (
        await session.execute(
            select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
        )
    ).scalar_one_or_none()
    if not customer:
        return []

    rows = (
        await session.execute(
            select(Appointment, WorkshopSlot)
            .join(WorkshopSlot, Appointment.slot_id == WorkshopSlot.id)
            .where(Appointment.customer_id == customer.id)
            .order_by(WorkshopSlot.slot_date.desc())
            .limit(20)
        )
    ).all()

    now_date = await clock_today(session, customer.tenant_id)
    out = []
    store_cache: dict = {}
    for appt, slot in rows:
        changeable = _can_change(appt, slot, now_date)
        # A booking carries no store of its own; the slot it sits in does.
        store_id = slot.store_id if slot is not None else None
        store = store_cache.get(store_id)
        if store is None and store_id is not None:
            store = await session.get(Store, store_id)
            store_cache[store_id] = store
        leave, drive, benefits = await _filled(session, appt, slot, customer, store)
        out.append(
            {
                "id": str(appt.id),
                "vehicle_id": str(appt.vehicle_id),
                "appointment_date": slot.slot_date.isoformat() if slot.slot_date else None,
                "slot_time": _hhmm(slot.slot_time),
                "status": appt.status.value,
                "service_type": appt.service_type,
                "service_notes": appt.service_notes,
                "leave_by_time": leave,
                "drive_minutes": drive,
                "benefits": benefits,
                "can_move": changeable,
                "can_cancel": changeable,
            }
        )
    await session.commit()
    return out


# ------------------------------------------------------- appointment screen


async def _load_appointment(
    appointment_id: uuid.UUID, customer: Customer, db: AsyncSession
) -> tuple[Appointment, WorkshopSlot | None]:
    row = (
        await db.execute(
            select(Appointment, WorkshopSlot)
            .outerjoin(WorkshopSlot, Appointment.slot_id == WorkshopSlot.id)
            .where(Appointment.id == appointment_id, Appointment.customer_id == customer.id)
        )
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Appointment not found")
    return row[0], row[1]


@router.get("/appointments/{appointment_id}")
async def get_appointment(
    appointment_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The screen the audit found missing: everything about one visit."""
    customer = await _customer(owner, session)
    appt, slot = await _load_appointment(appointment_id, customer, session)
    vehicle = await _owned_vehicle(appt.vehicle_id, customer, session)
    store = (
        await session.get(Store, slot.store_id)
        if slot is not None
        else None
    ) or await _resolve_store(customer, vehicle, session)

    now_date = await clock_today(session, customer.tenant_id)
    return await _appointment_payload(
        session,
        appt=appt,
        slot=slot,
        customer=customer,
        vehicle=vehicle,
        store=store,
        now_date=now_date,
    )


@router.patch("/appointments/{appointment_id}")
async def change_appointment(
    appointment_id: uuid.UUID,
    body: AppointmentPatch,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Move a booking to another slot, or cancel it."""
    customer = await _customer(owner, session)
    appt, slot = await _load_appointment(appointment_id, customer, session)
    vehicle = await _owned_vehicle(appt.vehicle_id, customer, session)
    now_date = await clock_today(session, customer.tenant_id)

    if not _can_change(appt, slot, now_date):
        raise HTTPException(
            status_code=409,
            detail="This booking can no longer be changed. Call the store instead.",
        )

    store = (
        await session.get(Store, slot.store_id) if slot is not None else None
    ) or await _resolve_store(customer, vehicle, session)

    if body.action == "cancel":
        appt.status = AppointmentStatus.cancelled
        appt.cancelled_at = await clock_now(session, customer.tenant_id)
        await scheduling.release_slot(session, slot)
        await log_decision(
            session,
            tenant_id=customer.tenant_id,
            customer_id=customer.id,
            decision="act",
            rule_ids=["service.booking_cancelled"],
            summary="Booking cancelled by the owner",
            facts={
                "appointment_id": str(appt.id),
                "slot_date": slot.slot_date.isoformat() if slot and slot.slot_date else None,
                "slot_time": _hhmm(slot.slot_time) if slot else None,
            },
        )
        await session.commit()
        await session.refresh(appt)
        return await _appointment_payload(
            session,
            appt=appt,
            slot=slot,
            customer=customer,
            vehicle=vehicle,
            store=store,
            now_date=now_date,
        )

    if body.slot_id is None:
        raise HTTPException(status_code=422, detail="slot_id is required to move a booking")

    try:
        new_slot = await scheduling.ensure_slot(
            session, store_id=store.id, day=now_date, slot_id=body.slot_id
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    old_slot = slot
    appt.slot_id = new_slot.id
    await scheduling.release_slot(session, old_slot)
    await scheduling.take_slot(session, new_slot)

    leave_time, drive_minutes = await scheduling.leave_by(
        session, slot=new_slot, store=store, customer=customer
    )
    appt.leave_by_time = leave_time
    appt.drive_minutes = drive_minutes

    await log_decision(
        session,
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        decision="act",
        rule_ids=["service.booking_moved"],
        summary="Booking moved to another slot",
        facts={
            "appointment_id": str(appt.id),
            "from_date": old_slot.slot_date.isoformat()
            if old_slot and old_slot.slot_date
            else None,
            "from_time": _hhmm(old_slot.slot_time) if old_slot else None,
            "to_date": new_slot.slot_date.isoformat() if new_slot.slot_date else None,
            "to_time": _hhmm(new_slot.slot_time),
        },
    )
    await session.commit()
    await session.refresh(appt)

    return await _appointment_payload(
        session,
        appt=appt,
        slot=new_slot,
        customer=customer,
        vehicle=vehicle,
        store=store,
        now_date=now_date,
    )


# --------------------------------------------------------- reminder preview


@router.get("/reminder-preview")
async def reminder_preview(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
    vehicle_id: uuid.UUID | None = Query(default=None),
) -> dict:
    """Exactly what the day-before note will say, and whether it may go.

    The audit found the note had no leave-by time and no map link. It has both
    now, and the gate's rule ids come back so the app can answer "Why am I
    seeing this?" without a second call.
    """
    customer = await _customer(owner, session)
    vehicle = await _owned_vehicle(vehicle_id, customer, session)
    now_date = await clock_today(session, customer.tenant_id)

    appt, slot = None, None
    row = (
        await session.execute(
            select(Appointment, WorkshopSlot)
            .join(WorkshopSlot, Appointment.slot_id == WorkshopSlot.id)
            .where(
                Appointment.vehicle_id == vehicle.id,
                Appointment.status.in_(scheduling.LIVE_STATUSES),
                WorkshopSlot.slot_date >= now_date,
            )
            .order_by(WorkshopSlot.slot_date, WorkshopSlot.slot_time)
            .limit(1)
        )
    ).first()
    if row is not None:
        appt, slot = row[0], row[1]

    if slot is not None:
        store = await session.get(Store, slot.store_id)
    else:
        store = None
    if store is None:
        store = await _resolve_store(customer, vehicle, session)

    source = "booking" if appt is not None else "proposed"
    if slot is None:
        free = await scheduling.find_slots(
            session, store_id=store.id, from_date=now_date, days=14
        )
        await session.commit()
        if free:
            slot = await session.get(WorkshopSlot, uuid.UUID(free[0]["slot_id"]))

    if appt is not None:
        benefits = list(appt.benefits_json or [])
    else:
        benefits = await scheduling.apply_tier_benefits(session, customer=customer)

    if appt is not None and appt.leave_by_time is not None:
        leave_time, drive_minutes = appt.leave_by_time, appt.drive_minutes
    elif slot is not None:
        leave_time, drive_minutes = await scheduling.leave_by(
            session, slot=slot, store=store, customer=customer
        )
    else:
        leave_time, drive_minutes = None, None

    twin = await _twin(customer, session)
    gate = await evaluate(
        session,
        customer=customer,
        purpose="reminder",
        channel=customer.preferred_channel.value,
        twin=twin,
        check_quiet_hours=True,
    )

    slot_time = _hhmm(slot.slot_time) if slot else None
    slot_date = slot.slot_date.isoformat() if slot and slot.slot_date else None
    url = scheduling.maps_url(store)

    if slot_time and leave_time:
        body = (
            f"Your {_vehicle_label(vehicle)} is booked at {store.name} tomorrow at "
            f"{slot_time}. Leave by {_hhmm(leave_time)} — about {drive_minutes} minutes."
        )
    elif slot_time:
        body = f"Your {_vehicle_label(vehicle)} is booked at {store.name} tomorrow at {slot_time}."
    else:
        body = f"Your {_vehicle_label(vehicle)} is due a service at {store.name}."

    return {
        "source": source,
        "appointment_id": str(appt.id) if appt is not None else None,
        "vehicle": {"id": str(vehicle.id), "label": _vehicle_label(vehicle)},
        "store": await _store_dict(session, store, customer),
        "slot_date": slot_date,
        "slot_time": slot_time,
        "leave_by_time": _hhmm(leave_time),
        "drive_minutes": drive_minutes,
        "maps_url": url,
        "benefits": benefits,
        "body": body,
        "allowed": gate.allowed,
        "rule_ids": gate.rule_ids,
        "plain": explain(gate.rule_ids),
        "deferred_until_hour": gate.deferred_until_hour,
    }
