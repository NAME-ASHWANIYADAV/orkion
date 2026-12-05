"""Cases API — the owner's complaint, its status history, and who may close it.

What the audit found here, and what changed:

* Every case was a complaint, so asking to talk to a person paused the owner's
  offers. A case now carries a `case_type`, and only `complaint` touches the
  twin's complaint flag. A hand-off or a question leaves the offers flowing.
* A case had a status and nothing else, so the owner could not see what had
  happened to it. Every status change appends a `CaseEvent` row now, and that
  list is the owner's status history.
* Staff could close a case the owner still considered broken. Staff may
  `resolve`; only the owner's "Yes, it's fixed" closes it — or the 48-hour
  follow-up task running out, so a case cannot be left open forever by silence.
* A complaint reached nobody. Opening one now alerts the service manager and
  books a follow-up for 48 hours later, both keyed so they are written once.
"""
from __future__ import annotations

import uuid
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.deps import get_current_owner, get_current_staff
from app.db.session import get_session
from app.models.ai import Case, Conversation, OwnerTwin
from app.models.engine import CaseEvent, StaffTask
from app.models.owner import Customer, OwnerAccount
from app.models.service import Appointment
from app.models.staff import StaffUser
from app.models.vehicle import Vehicle
from app.services.clock import now as clock_now
from app.services.clock import today as clock_today
from app.services.decisions import log_decision
from app.services.policy import open_complaint

router = APIRouter(prefix="/api/v1/cases", tags=["cases"])

VALID_STATUSES = ("open", "in_progress", "resolved", "closed")
CASE_TYPES = ("complaint", "handoff", "question")

# Statuses from which the owner can say "yes, it's fixed".
CONFIRMABLE_STATUSES = ("in_progress", "resolved")

# How long the owner has to confirm before a person is asked to chase it.
FOLLOW_UP_HOURS = 48


class CaseCreateRequest(BaseModel):
    title: str
    description: str | None = None
    priority: str = "normal"  # low, normal, high, urgent
    case_type: str = "complaint"  # complaint, handoff, question
    vehicle_id: uuid.UUID | None = None
    conversation_id: uuid.UUID | None = None


class CaseUpdateRequest(BaseModel):
    status: str
    notes: str | None = None


class CaseConfirmRequest(BaseModel):
    note: str | None = None


def _case_to_dict(case: Case) -> dict:
    return {
        "id": str(case.id),
        "title": case.title,
        "description": case.description,
        "case_type": case.case_type,
        "status": case.status,
        "priority": case.priority,
        "customer_id": str(case.customer_id),
        "vehicle_id": str(case.vehicle_id) if case.vehicle_id else None,
        "conversation_id": str(case.conversation_id) if case.conversation_id else None,
        "owner_confirmed_at": case.owner_confirmed_at.isoformat() if case.owner_confirmed_at else None,
        "resolved_at": case.resolved_at.isoformat() if case.resolved_at else None,
        "can_confirm": _can_confirm(case),
        "created_at": case.created_at.isoformat() if case.created_at else None,
        "updated_at": case.updated_at.isoformat() if case.updated_at else None,
    }


def _event_to_dict(event: CaseEvent) -> dict:
    return {
        "id": str(event.id),
        "status": event.status,
        "note": event.note,
        "actor_type": event.actor_type,
        "actor_name": event.actor_name,
        "created_at": event.created_at.isoformat() if event.created_at else None,
    }


def _can_confirm(case: Case) -> bool:
    """Whether the owner may say it is fixed. Theirs is the word that closes it."""
    return case.owner_confirmed_at is None and case.status in CONFIRMABLE_STATUSES


def _append_event(
    session: AsyncSession,
    case: Case,
    *,
    status: str,
    note: str | None,
    actor_type: str,
    actor_name: str | None,
) -> CaseEvent:
    """One row per status change. This list is what the owner's case screen shows."""
    event = CaseEvent(
        case_id=case.id,
        status=status,
        note=note,
        actor_type=actor_type,
        actor_name=actor_name,
    )
    session.add(event)
    return event


async def _owner_customer(session: AsyncSession, owner: OwnerAccount) -> Customer:
    customer = (
        await session.execute(
            select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
        )
    ).scalar_one_or_none()
    if customer is None:
        raise HTTPException(status_code=404, detail="Customer profile not found")
    return customer


async def _sync_complaint_flag(session: AsyncSession, customer_id: uuid.UUID) -> None:
    """Keep the twin's complaint flag equal to "is there an open complaint?".

    Derived, never set by hand: that is how a hand-off used to end up pausing
    offers. `policy.open_complaint` is the single definition of an open
    complaint, so this cannot drift from the gate that reads it.
    """
    twin = (
        await session.execute(select(OwnerTwin).where(OwnerTwin.customer_id == customer_id))
    ).scalar_one_or_none()
    if twin is None:
        return
    complaint = await open_complaint(session, customer_id)
    twin.has_open_complaint = complaint is not None
    twin.open_complaint_case_id = complaint.id if complaint is not None else None


async def _complaint_tasks(session: AsyncSession, case: Case, *, owner_name: str | None) -> list[StaffTask]:
    """A complaint has to reach a person: the manager now, and a chaser in 48 hours.

    Both carry a `supersede_key`, so re-opening or re-saving the case cannot
    bury the console under duplicates.
    """
    when = await clock_now(session, case.tenant_id)
    wanted = [
        {
            "supersede_key": f"case_alert:{case.id}",
            "task_type": "alert",
            "assigned_role": "service_manager",
            "title": f"Complaint opened: {case.title}",
            "summary": case.description,
            "reason": "A complaint was opened by the owner and needs an owner on the dealer side.",
            "due_at": when,
            "priority": case.priority,
        },
        {
            "supersede_key": f"case_followup:{case.id}",
            "task_type": "follow_up",
            "assigned_role": "service_advisor",
            "title": f"Follow up: {case.title}",
            "summary": (
                "If the owner has not confirmed the fix by now, call them before closing."
            ),
            "reason": f"{FOLLOW_UP_HOURS} hours after the complaint was opened.",
            "due_at": when + timedelta(hours=FOLLOW_UP_HOURS),
            "priority": "normal",
        },
    ]

    created: list[StaffTask] = []
    for spec in wanted:
        existing = (
            await session.execute(
                select(StaffTask).where(StaffTask.supersede_key == spec["supersede_key"])
            )
        ).scalar_one_or_none()
        if existing is not None:
            continue
        task = StaffTask(
            tenant_id=case.tenant_id,
            customer_id=case.customer_id,
            vehicle_id=case.vehicle_id,
            case_id=case.id,
            conversation_id=case.conversation_id,
            task_type=spec["task_type"],
            title=spec["title"],
            summary=spec["summary"],
            reason=spec["reason"],
            payload_json={"owner_name": owner_name, "case_id": str(case.id)},
            priority=spec["priority"],
            assigned_role=spec["assigned_role"],
            status="open",
            due_at=spec["due_at"],
            supersede_key=spec["supersede_key"],
        )
        session.add(task)
        created.append(task)
    if created:
        await session.flush()
    return created


async def _follow_up_elapsed(session: AsyncSession, case: Case) -> bool:
    """True once the 48-hour chaser has come due — the one way a case closes
    without the owner saying so, because silence should not hold it open."""
    task = (
        await session.execute(
            select(StaffTask).where(StaffTask.supersede_key == f"case_followup:{case.id}")
        )
    ).scalar_one_or_none()
    if task is None or task.due_at is None:
        return False
    return task.due_at <= await clock_now(session, case.tenant_id)


async def _linked_appointment(session: AsyncSession, case: Case) -> dict | None:
    """The booking made for this case, when a priority slot was given.

    A slot booked for a case is tagged `case:<id>` on the appointment; failing
    that, the car's next live booking is shown, which is what the owner means
    when they ask "when am I going in?".
    """
    appt = (
        await session.execute(
            select(Appointment)
            .options(selectinload(Appointment.slot))
            .where(Appointment.supersede_key == f"case:{case.id}")
            .limit(1)
        )
    ).scalar_one_or_none()

    today = await clock_today(session, case.tenant_id)

    if appt is None:
        if case.vehicle_id is None:
            return None
        try:
            from app.services.service_due import booked_appointment

            return await booked_appointment(session, vehicle_id=case.vehicle_id, today=today)
        except Exception:
            return None

    slot = appt.slot
    status = appt.status.value if hasattr(appt.status, "value") else str(appt.status)
    return {
        "appointment_id": str(appt.id),
        "slot_id": str(appt.slot_id),
        "store_id": str(slot.store_id) if slot and slot.store_id else None,
        "status": status,
        "date": slot.slot_date.isoformat() if slot and slot.slot_date else None,
        "time": slot.slot_time.strftime("%H:%M") if slot and slot.slot_time else None,
        "service_type": appt.service_type or "routine",
        "priority_slot": True,
        "days_away": (slot.slot_date - today).days if slot and slot.slot_date else None,
    }


# ── Owner routes ───────────────────────────────────────────────────────────────

@router.post("/", status_code=201)
async def create_case(
    body: CaseCreateRequest,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Open a case. Its type decides what else happens.

    Only a complaint pauses the owner's offers and pages the service manager.
    A hand-off or a question is logged and routed, and nothing of the owner's is
    hidden from them while it is open.
    """
    if body.case_type not in CASE_TYPES:
        raise HTTPException(
            status_code=422, detail=f"case_type must be one of: {', '.join(CASE_TYPES)}"
        )

    customer = await _owner_customer(session, owner)
    when = await clock_now(session, customer.tenant_id)

    # The ids come off the phone, so they are checked against this owner's own
    # rows. Without this, a case could be hung off someone else's car or
    # someone else's thread just by sending a different uuid.
    if body.vehicle_id is not None:
        owns_vehicle = (
            await session.execute(
                select(Vehicle.id).where(
                    Vehicle.id == body.vehicle_id, Vehicle.customer_id == customer.id
                )
            )
        ).scalar_one_or_none()
        if owns_vehicle is None:
            raise HTTPException(status_code=404, detail="That car is not on your account.")

    if body.conversation_id is not None:
        owns_thread = (
            await session.execute(
                select(Conversation.id).where(
                    Conversation.id == body.conversation_id,
                    Conversation.customer_id == customer.id,
                )
            )
        ).scalar_one_or_none()
        if owns_thread is None:
            raise HTTPException(status_code=404, detail="That conversation is not yours.")

    case = Case(
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        conversation_id=body.conversation_id,
        vehicle_id=body.vehicle_id,
        title=body.title,
        description=body.description,
        status="open",
        priority=body.priority,
        case_type=body.case_type,
        created_at=when,
        updated_at=when,
    )
    session.add(case)
    await session.flush()

    _append_event(
        session,
        case,
        status="open",
        note=body.description,
        actor_type="owner",
        actor_name=owner.full_name,
    )

    tasks: list[StaffTask] = []
    rule_ids = [f"case.opened_{body.case_type}"]
    if body.case_type == "complaint":
        await _sync_complaint_flag(session, customer.id)
        tasks = await _complaint_tasks(session, case, owner_name=owner.full_name)
        rule_ids.append("case.complaint_open")

    await log_decision(
        session,
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        decision="act",
        rule_ids=rule_ids,
        summary=f"A {body.case_type} was opened: {body.title}",
        facts={
            "case_id": str(case.id),
            "case_type": body.case_type,
            "priority": body.priority,
            "tasks_created": [t.task_type for t in tasks],
        },
    )

    await session.commit()
    await session.refresh(case)
    return {
        **_case_to_dict(case),
        "tasks_created": [
            {"id": str(t.id), "task_type": t.task_type, "assigned_role": t.assigned_role}
            for t in tasks
        ],
    }


@router.get("/my")
async def list_my_cases(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
    limit: int = 20,
) -> list[dict]:
    customer = (
        await session.execute(
            select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
        )
    ).scalar_one_or_none()
    if customer is None:
        return []

    rows = (
        await session.execute(
            select(Case)
            .where(Case.customer_id == customer.id)
            .order_by(Case.created_at.desc())
            .limit(limit)
        )
    ).scalars()
    return [_case_to_dict(c) for c in rows]


# ── Staff routes ───────────────────────────────────────────────────────────────
# Declared before /{case_id} so that /staff is not read as a case id.

@router.get("/staff")
async def list_staff_cases(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = None,
    case_type: str | None = None,
    limit: int = 50,
) -> list[dict]:
    """The staff case list, scoped by `app.api.staff` and nothing else.

    This route used to run its own `tenant_id`-only query, which is how the
    audit got "the header shows 2 open cases while the board shows 1" — the
    board was scoped to the advisor's store and this was not. The scope comes
    from `case_board_terms()` now, the same terms behind `/api/v1/staff/cases`
    and its header count, so the two cannot drift.

    Asking for a specific `status` steps outside the open board, so that branch
    rebuilds the terms around the requested status — reusing `customer_scope()`,
    which is the actual row-level-security rule, rather than restating it.
    """
    # Imported inside the handler: `app.api.staff` is the other side of this
    # pair and importing it at module load would risk a cycle.
    from app.api.staff import case_board_terms, customer_scope

    if status:
        in_scope = select(Customer.id).where(*customer_scope(staff)).scalar_subquery()
        terms = [
            Case.tenant_id == staff.tenant_id,
            Case.customer_id.in_(in_scope),
            Case.status == status,
        ]
    else:
        terms = case_board_terms(staff)

    query = select(Case).where(*terms)
    if case_type:
        query = query.where(Case.case_type == case_type)
    rows = (
        await session.execute(query.order_by(Case.created_at.desc()).limit(limit))
    ).scalars()
    return [_case_to_dict(c) for c in rows]


@router.patch("/staff/{case_id}")
async def update_case(
    case_id: uuid.UUID,
    body: CaseUpdateRequest,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Staff move a case along — as far as `resolved`.

    Closing is the owner's call. Staff may close only once the owner has
    confirmed the fix, or once the 48-hour follow-up has come due, so that a
    case cannot be marked done over the owner's head.
    """
    if body.status not in VALID_STATUSES:
        raise HTTPException(
            status_code=422, detail=f"Invalid status. Must be one of: {', '.join(VALID_STATUSES)}"
        )

    case = await session.get(Case, case_id)
    if not case or case.tenant_id != staff.tenant_id:
        raise HTTPException(status_code=404, detail="Case not found")

    # The board is store-scoped, so moving a case must be too, or the scoping
    # is decoration: anyone could patch a case id they were never shown.
    from app.api.staff import scoped_customer

    await scoped_customer(session, staff, case.customer_id)

    if body.status == "closed" and case.owner_confirmed_at is None:
        if not await _follow_up_elapsed(session, case):
            raise HTTPException(
                status_code=409,
                detail=(
                    "Only the owner's confirmation closes a case. Set it to 'resolved' and "
                    f"the owner will be asked to confirm; after {FOLLOW_UP_HOURS} hours the "
                    "follow-up task lets you close it yourself."
                ),
            )

    when = await clock_now(session, case.tenant_id)
    changed = case.status != body.status
    case.status = body.status
    if body.notes:
        case.description = (case.description or "") + f"\n\n[Staff note]: {body.notes}"
    if body.status == "resolved" and case.resolved_at is None:
        case.resolved_at = when
    case.updated_at = when

    if changed or body.notes:
        _append_event(
            session,
            case,
            status=body.status,
            note=body.notes,
            actor_type="staff",
            actor_name=staff.full_name,
        )

    if case.case_type == "complaint":
        await _sync_complaint_flag(session, case.customer_id)

    await session.commit()
    await session.refresh(case)
    return _case_to_dict(case)


# ── The owner's case screen ────────────────────────────────────────────────────

@router.get("/{case_id}")
async def get_case(
    case_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """One case as the owner sees it: what it is, where it has got to, and the
    booking that came out of it."""
    customer = await _owner_customer(session, owner)
    case = await session.get(Case, case_id)
    if not case or case.customer_id != customer.id:
        raise HTTPException(status_code=404, detail="Case not found")

    events = (
        await session.execute(
            select(CaseEvent)
            .where(CaseEvent.case_id == case.id)
            .order_by(CaseEvent.created_at, CaseEvent.id)
        )
    ).scalars()

    return {
        **_case_to_dict(case),
        "events": [_event_to_dict(e) for e in events],
        "appointment": await _linked_appointment(session, case),
        "confirm_prompt": (
            "Is it fixed?" if _can_confirm(case) else None
        ),
    }


@router.post("/{case_id}/confirm")
async def confirm_case(
    case_id: uuid.UUID,
    body: CaseConfirmRequest,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """"Yes, it's fixed" — the only thing that closes a case from the owner's side."""
    customer = await _owner_customer(session, owner)
    case = await session.get(Case, case_id)
    if not case or case.customer_id != customer.id:
        raise HTTPException(status_code=404, detail="Case not found")

    if case.owner_confirmed_at is not None or case.status == "closed":
        raise HTTPException(status_code=409, detail="This case is already closed")
    if case.status not in CONFIRMABLE_STATUSES:
        raise HTTPException(
            status_code=409,
            detail="There is nothing to confirm yet — the workshop has not reported a fix.",
        )

    when = await clock_now(session, case.tenant_id)
    case.owner_confirmed_at = when
    case.status = "closed"
    if case.resolved_at is None:
        case.resolved_at = when
    case.updated_at = when

    _append_event(
        session,
        case,
        status="closed",
        note=body.note or "The owner confirmed the fix.",
        actor_type="owner",
        actor_name=owner.full_name,
    )

    # The complaint is over, so whatever it was holding back starts flowing again.
    if case.case_type == "complaint":
        await _sync_complaint_flag(session, case.customer_id)

    await log_decision(
        session,
        tenant_id=case.tenant_id,
        customer_id=case.customer_id,
        decision="act",
        rule_ids=["case.owner_confirmed", "case.closed"],
        summary=f"The owner confirmed the fix on: {case.title}",
        facts={"case_id": str(case.id), "case_type": case.case_type},
    )

    await session.commit()
    await session.refresh(case)
    return _case_to_dict(case)
