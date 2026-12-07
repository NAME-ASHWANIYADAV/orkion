"""AI Engine API routes — supervisor trigger, outbox, and the owner's chat.

The chat endpoints here are what the audit was about:

* History came back newest-first and dropped who sent each line, so the app had
  to guess the order and the owner could not tell the AI from an advisor. It is
  oldest-first now, and every message carries `role`, `sender_name` and the
  `decision_id` behind it, which is what "Why am I seeing this?" reads.
* Answers ignored the owner's own records. They go through
  `app.services.chat_brain` now, which reads the service schedule, the warranty
  position, the glovebox and the last bill, and cites every number it uses.
* Every message became a HIGH-priority hand-off, "Hello" included. Only
  `chat_brain.should_hand_off()` can raise one now, and only for the three
  reasons the spec allows.
* A hand-off was filed as a complaint, which silently paused the owner's
  offers. A hand-off is `case_type="handoff"` now; only a real complaint pauses
  anything.
* Staff could not reply in the owner's thread or take it over. They can, and
  while a thread is held the AI stays quiet so the owner is not answered twice.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.ai.supervisor import AISupervsor
from app.core.deps import get_current_owner, get_current_staff
from app.db.session import get_session
from app.models.ai import (
    Case,
    Conversation,
    Decision,
    Message,
    MessageOutbox,
    OwnerTwin,
)
from app.models.engine import CaseEvent, StaffTask
from app.models.owner import Customer, OwnerAccount
from app.models.staff import StaffUser
from app.models.vehicle import Vehicle
from app.services import chat_brain
from app.services.clock import now as clock_now
from app.services.clock import today as clock_today
from app.services.decisions import as_dict, explain, log_decision

router = APIRouter(prefix="/api/v1/ai", tags=["ai"])

# How much of the thread goes into the summary a person reads before picking it up.
SUMMARY_MESSAGES = 8

# The reply is stamped a hair after the question. Both are written in the same
# turn off the same clock reading, and a thread sorted oldest-first on equal
# timestamps can show the answer above the question.
REPLY_GAP = timedelta(milliseconds=1)

# A hand-off for an owner this valuable, or this close to leaving, gets a phone
# call rather than a message in a queue.
CHURN_RISK_CALL_THRESHOLD = 0.6
TOP_DECILE = 0.1


# ── Supervisor trigger ─────────────────────────────────────────────────────────

class SupervisorRequest(BaseModel):
    customer_id: uuid.UUID
    store_id: uuid.UUID | None = None
    trigger_event_id: uuid.UUID | None = None


class SupervisorResponse(BaseModel):
    decision: str
    agent: str | None = None
    action_type: str | None = None
    channel: str | None = None
    message_preview: str | None = None
    score: float | None = None
    outbox_id: str | None = None
    reason_log: dict | None = None


@router.post("/supervisor/run", response_model=SupervisorResponse)
async def run_supervisor(
    body: SupervisorRequest,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> SupervisorResponse:
    supervisor = AISupervsor()
    result = await supervisor.run(
        session=session,
        customer_id=body.customer_id,
        tenant_id=staff.tenant_id,
        trigger_event_id=body.trigger_event_id,
        store_id=body.store_id,
    )
    await session.commit()
    return SupervisorResponse(**result)


@router.post("/supervisor/run-all")
async def run_supervisor_all(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Trigger the AI supervisor for every customer in the tenant (demo use)."""
    customers_result = await session.execute(
        select(Customer).where(Customer.tenant_id == staff.tenant_id).limit(50)
    )
    customers = customers_result.scalars().all()
    supervisor = AISupervsor()
    decisions = []
    for customer in customers:
        try:
            result = await supervisor.run(
                session=session,
                customer_id=customer.id,
                tenant_id=staff.tenant_id,
            )
            await session.commit()
            decisions.append({"customer_id": str(customer.id), "decision": result.get("decision")})
        except Exception:
            await session.rollback()
            decisions.append({"customer_id": str(customer.id), "decision": "error"})
    return {"triggered": len(customers), "decisions": decisions}


# ── Owner Twin ─────────────────────────────────────────────────────────────────

@router.get("/owner-twin/{customer_id}")
async def get_owner_twin(
    customer_id: uuid.UUID,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    result = await session.execute(
        select(OwnerTwin).where(
            OwnerTwin.customer_id == customer_id,
            OwnerTwin.tenant_id == staff.tenant_id,
        )
    )
    twin = result.scalar_one_or_none()
    if not twin:
        raise HTTPException(status_code=404, detail="Owner Twin not found")
    return {
        "customer_id": str(twin.customer_id),
        "avg_daily_km": twin.avg_daily_km,
        "estimated_odometer_km": twin.estimated_odometer_km,
        "last_service_date": str(twin.last_service_date) if twin.last_service_date else None,
        "next_service_due_date": str(twin.next_service_due_date) if twin.next_service_due_date else None,
        "service_trigger": twin.service_trigger,
        "warranty_stage": twin.warranty_stage,
        "warranty_days_remaining": twin.warranty_days_remaining,
        "churn_risk_score": twin.churn_risk_score,
        "clv_estimate": float(twin.clv_estimate) if twin.clv_estimate else None,
        "loyalty_tier": twin.loyalty_tier,
        "loyalty_points": twin.loyalty_points,
        "has_open_complaint": twin.has_open_complaint,
        "in_workshop": twin.in_workshop,
        "updated_at": twin.updated_at.isoformat() if twin.updated_at else None,
    }


# ── Outbox ─────────────────────────────────────────────────────────────────────

@router.get("/outbox")
async def list_outbox(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
    status: str = "queued",
    limit: int = 50,
) -> list[dict]:
    result = await session.execute(
        select(MessageOutbox)
        .where(
            MessageOutbox.tenant_id == staff.tenant_id,
            MessageOutbox.status == status,
        )
        .order_by(MessageOutbox.created_at.desc())
        .limit(limit)
    )
    rows = result.scalars().all()
    return [
        {
            "id": str(r.id),
            "customer_id": str(r.customer_id),
            "channel": r.channel,
            "content": r.content[:100] + "..." if len(r.content) > 100 else r.content,
            "status": r.status,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]


@router.post("/outbox/dispatch")
async def dispatch_outbox(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Run the sender now, for this store. The worker does this on its own
    every half minute; this is here so a demo does not have to wait."""
    from app.services.dispatcher import dispatch_once

    return await dispatch_once(session, tenant_id=staff.tenant_id)


@router.post("/outbox/{outbox_id}/mark-sent")
async def mark_sent(
    outbox_id: uuid.UUID,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    msg = await session.get(MessageOutbox, outbox_id)
    if not msg or msg.tenant_id != staff.tenant_id:
        raise HTTPException(status_code=404, detail="Not found")
    msg.status = "sent"
    msg.sent_at = datetime.now(timezone.utc)
    await session.commit()
    return {"id": str(msg.id), "status": "sent"}


# ── Shared chat plumbing ───────────────────────────────────────────────────────

# Roles the app knows: the owner, the AI, and a person. "assistant" is what the
# old chat wrote; it is read back as "ai" so old threads still render.
_ROLE_ALIASES = {"assistant": "ai", "bot": "ai", "system": "ai", "advisor": "staff"}


def _role(value: str | None) -> str:
    return _ROLE_ALIASES.get((value or "ai").lower(), (value or "ai").lower())


def _message_dict(msg: Message) -> dict:
    # The citations are what let the app show where each figure came from. They
    # were written onto the message when it was answered, so they must be read
    # back with it — otherwise "show your sources" goes blank the moment the
    # owner reopens the app.
    meta = msg.metadata_json or {}
    return {
        "id": str(msg.id),
        "role": _role(msg.role),
        "content": msg.content,
        "channel": msg.channel,
        "sender_name": msg.sender_name,
        "decision_id": str(msg.decision_id) if msg.decision_id else None,
        "citations": meta.get("citations") or [],
        "intent": meta.get("intent"),
        "created_at": msg.created_at.isoformat() if msg.created_at else None,
    }


async def _held_state(session: AsyncSession, conv: Conversation | None) -> dict:
    """Who has the thread, if anyone. The app shows "An advisor is with you"."""
    if conv is None or conv.held_by_id is None:
        return {"held": False, "held_by": None, "held_at": None}
    name = (
        await session.execute(
            select(StaffUser.full_name).where(StaffUser.id == conv.held_by_id)
        )
    ).scalar_one_or_none()
    return {
        "held": True,
        "held_by": {"id": str(conv.held_by_id), "name": name},
        "held_at": conv.held_at.isoformat() if conv.held_at else None,
    }


async def _owner_scope(
    session: AsyncSession, owner: OwnerAccount
) -> tuple[Customer, Vehicle | None, OwnerTwin | None]:
    """The owner's dealer relationship, their car and their twin, in one go.

    `owner_account` is eager-loaded because `chat_brain` reads the owner's name
    off it, and a lazy load on an async session would blow up mid-answer.
    """
    customer = (
        await session.execute(
            select(Customer)
            .options(selectinload(Customer.owner_account))
            .where(Customer.owner_account_id == owner.id)
            .limit(1)
        )
    ).scalar_one_or_none()
    if customer is None:
        raise HTTPException(status_code=404, detail="Customer profile not found")

    vehicle = (
        await session.execute(
            select(Vehicle)
            .where(Vehicle.customer_id == customer.id)
            .order_by(Vehicle.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    twin = (
        await session.execute(select(OwnerTwin).where(OwnerTwin.customer_id == customer.id))
    ).scalar_one_or_none()

    return customer, vehicle, twin


async def _active_conversation(
    session: AsyncSession, customer: Customer, *, create: bool, when: datetime | None = None
) -> Conversation | None:
    conv = (
        await session.execute(
            select(Conversation)
            .where(Conversation.customer_id == customer.id, Conversation.status == "active")
            .order_by(Conversation.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if conv is not None or not create:
        return conv

    stamp = when or datetime.now(timezone.utc)
    conv = Conversation(
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        status="active",
        created_at=stamp,
        updated_at=stamp,
    )
    session.add(conv)
    await session.flush()
    return conv


async def _thread(session: AsyncSession, conversation_id: uuid.UUID, limit: int = 100) -> list[Message]:
    """The last `limit` messages of a thread, oldest first.

    Oldest first is the order the app renders in, but ordering that way and
    then taking `limit` rows takes the FIRST ones, so a thread longer than the
    limit froze on its opening lines: an owner stopped seeing new answers, and
    an advisor's reply appeared to vanish. The newest rows are taken first and
    turned back the right way round here.
    """
    rows = list(
        (
            await session.execute(
                select(Message)
                .where(Message.conversation_id == conversation_id)
                .order_by(Message.created_at.desc(), Message.id.desc())
                .limit(limit)
            )
        ).scalars()
    )
    rows.reverse()
    return rows


def _draft_summary(messages: list[Message], owner_name: str | None) -> str:
    """What a person reads before picking the thread up: the last few turns, as
    they were actually written, not a paraphrase."""
    lines = []
    for msg in messages[-SUMMARY_MESSAGES:]:
        role = _role(msg.role)
        who = (owner_name or "Owner") if role == "owner" else (msg.sender_name or "ORKION")
        body = " ".join((msg.content or "").split())
        if len(body) > 240:
            body = body[:237] + "..."
        lines.append(f"{who}: {body}")
    return "\n".join(lines) if lines else "No messages in the thread yet."


async def _is_high_value_at_risk(session: AsyncSession, twin: OwnerTwin | None) -> bool:
    """A top-decile owner, or one who looks like leaving, gets a call.

    The decile is measured against this dealer's own owners, not a fixed rupee
    figure, so it still means something in a small tenant.
    """
    if twin is None:
        return False
    if (twin.churn_risk_score or 0.0) >= CHURN_RISK_CALL_THRESHOLD:
        return True
    if not twin.clv_estimate:
        return False

    total = int(
        (
            await session.execute(
                select(func.count(OwnerTwin.id)).where(
                    OwnerTwin.tenant_id == twin.tenant_id,
                    OwnerTwin.clv_estimate.is_not(None),
                )
            )
        ).scalar()
        or 0
    )
    if total < 10:
        return False
    above = int(
        (
            await session.execute(
                select(func.count(OwnerTwin.id)).where(
                    OwnerTwin.tenant_id == twin.tenant_id,
                    OwnerTwin.clv_estimate > twin.clv_estimate,
                )
            )
        ).scalar()
        or 0
    )
    return above <= total * TOP_DECILE


async def _open_handoff(
    session: AsyncSession,
    *,
    customer: Customer,
    owner_name: str | None,
    vehicle: Vehicle | None,
    twin: OwnerTwin | None,
    conversation: Conversation,
    messages: list[Message],
    reason: str,
    priority: str,
    classification: dict | None,
    when: datetime,
) -> dict:
    """Put the thread in front of a person.

    A hand-off is `case_type="handoff"`, never a complaint: an owner who asks to
    speak to someone has not complained, and filing it as one used to pause
    their offers behind their back.
    """
    from app.services.policy import open_handoff as find_open_handoff

    case = await find_open_handoff(session, customer.id)
    created_case = False
    if case is None:
        case = Case(
            tenant_id=customer.tenant_id,
            customer_id=customer.id,
            conversation_id=conversation.id,
            vehicle_id=vehicle.id if vehicle is not None else None,
            status="open",
            priority=priority,
            case_type="handoff",
            title="Owner asked for a person",
            description=reason,
            supersede_key=f"handoff:{conversation.id}",
            created_at=when,
            updated_at=when,
        )
        session.add(case)
        await session.flush()
        created_case = True
        session.add(
            CaseEvent(
                case_id=case.id,
                status="open",
                note=reason,
                actor_type="ai",
                actor_name="ORKION",
            )
        )
    else:
        # An owner who asks twice should not end up with two cases, but the
        # second ask can still raise the priority.
        if priority == "high" and case.priority != "urgent":
            case.priority = "high"
        case.updated_at = when

    summary = _draft_summary(messages, owner_name)
    task_type = "call" if await _is_high_value_at_risk(session, twin) else "handoff"
    supersede_key = f"handoff_task:{case.id}"

    task = (
        await session.execute(select(StaffTask).where(StaffTask.supersede_key == supersede_key))
    ).scalar_one_or_none()
    if task is None:
        title = (
            f"Call {owner_name or 'owner'} — they asked for a person"
            if task_type == "call"
            else f"{owner_name or 'Owner'} asked for a person"
        )
        task = StaffTask(
            tenant_id=customer.tenant_id,
            customer_id=customer.id,
            vehicle_id=vehicle.id if vehicle is not None else None,
            case_id=case.id,
            conversation_id=conversation.id,
            task_type=task_type,
            title=title,
            summary=summary,
            reason=reason,
            payload_json={
                "owner_name": owner_name,
                "intent": (classification or {}).get("intent"),
                "tone": (classification or {}).get("tone"),
                "wants_person": (classification or {}).get("wants_person"),
                "channel": "app",
            },
            priority=priority,
            assigned_role="service_manager" if task_type == "call" else "service_advisor",
            status="open",
        )
        session.add(task)
        await session.flush()
    else:
        task.summary = summary
        task.reason = reason
        if priority == "high":
            task.priority = priority

    return {
        "case_id": str(case.id),
        "case_type": case.case_type,
        "case_created": created_case,
        "task_id": str(task.id),
        "task_type": task.task_type,
        "assigned_role": task.assigned_role,
        "priority": task.priority,
        "reason": reason,
        "summary": summary,
    }


# ── Owner chat ─────────────────────────────────────────────────────────────────

class OwnerChatRequest(BaseModel):
    message: str


class OwnerHandoffRequest(BaseModel):
    reason: str | None = None
    message: str | None = None


@router.get("/chat/history")
async def owner_chat_history(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
    limit: int = 100,
) -> dict:
    """The owner's thread, oldest first, with who sent each line.

    Oldest first because that is the order it is read in, and because the app
    was reversing a newest-first list and losing the pairing between a question
    and its answer.
    """
    # Reading a thread is not worth an error: an owner with no dealer
    # relationship yet simply has an empty one.
    customer = (
        await session.execute(
            select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
        )
    ).scalar_one_or_none()

    conv = (
        await _active_conversation(session, customer, create=False)
        if customer is not None
        else None
    )
    if conv is None:
        return {
            "conversation_id": None,
            "held": False,
            "held_by": None,
            "held_at": None,
            "messages": [],
        }

    messages = await _thread(session, conv.id, limit=limit)
    return {
        "conversation_id": str(conv.id),
        **(await _held_state(session, conv)),
        "messages": [_message_dict(m) for m in messages],
    }


@router.post("/chat")
async def owner_chat(
    body: OwnerChatRequest,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """One turn of the owner's chat: classify, answer from their records, log why."""
    customer, vehicle, twin = await _owner_scope(session, owner)
    when = await clock_now(session, customer.tenant_id)
    today = await clock_today(session, customer.tenant_id)

    conv = await _active_conversation(session, customer, create=True, when=when)
    history = await _thread(session, conv.id)

    owner_message = Message(
        conversation_id=conv.id,
        role="owner",
        content=body.message,
        channel="app",
        sender_name=owner.full_name,
        created_at=when,
    )
    session.add(owner_message)
    await session.flush()
    history.append(owner_message)
    conv.updated_at = when

    # A person has the thread. The AI does not talk over them.
    if conv.held_by_id is not None:
        decision = await log_decision(
            session,
            tenant_id=customer.tenant_id,
            customer_id=customer.id,
            decision="hold",
            rule_ids=["case.handoff_open", "chat.held_by_advisor"],
            summary="An advisor has this thread, so the AI did not reply.",
            facts={"conversation_id": str(conv.id)},
        )
        await session.commit()
        return {
            "conversation_id": str(conv.id),
            **(await _held_state(session, conv)),
            "message_id": str(owner_message.id),
            "reply": None,
            "reply_message_id": None,
            "decision_id": str(decision.id),
            "intent": None,
            "tone": None,
            "confidence": None,
            "citations": [],
            "rule_ids": ["case.handoff_open", "chat.held_by_advisor"],
            "why": explain(["case.handoff_open", "chat.held_by_advisor"]),
            "handed_off": False,
            "handoff": None,
            "quick_replies": [],
            "created_at": when.isoformat(),
        }

    classification = chat_brain.classify(body.message)
    answer = await chat_brain.answer(
        session,
        customer=customer,
        vehicle=vehicle,
        twin=twin,
        question=body.message,
        intent=classification["intent"],
        today=today,
    )
    hand_off, reason = chat_brain.should_hand_off(classification, answer["confidence"])

    reply = answer["reply"]
    if hand_off:
        if classification["wants_person"]:
            reply = (
                "Of course. I am passing this to one of our advisors, and they will come "
                "back to you right here in this chat."
            )
        else:
            reply = reply + " I have also asked an advisor to look at this with you."

    rule_ids = list(answer["rule_ids"])
    rule_ids.append("chat.handoff_opened" if hand_off else "chat.answered_in_chat")

    decision = await log_decision(
        session,
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        decision="act" if hand_off else "send",
        rule_ids=rule_ids,
        summary=reason if hand_off else f"Answered a {classification['intent']} question in chat.",
        facts={
            "conversation_id": str(conv.id),
            "question": body.message,
            "intent": classification["intent"],
            "tone": classification["tone"],
            "intent_confidence": classification["confidence"],
            "retrieval_confidence": answer["confidence"],
            "wants_person": classification["wants_person"],
            "citations": answer["citations"],
            "handoff_reason": reason if hand_off else None,
        },
    )

    ai_message = Message(
        conversation_id=conv.id,
        role="ai",
        content=reply,
        channel="app",
        sender_name="ORKION",
        decision_id=decision.id,
        metadata_json={
            "intent": classification["intent"],
            "citations": answer["citations"],
            "confidence": answer["confidence"],
        },
        created_at=when + REPLY_GAP,
    )
    session.add(ai_message)
    await session.flush()
    history.append(ai_message)

    handoff = None
    if hand_off:
        handoff = await _open_handoff(
            session,
            customer=customer,
            owner_name=owner.full_name,
            vehicle=vehicle,
            twin=twin,
            conversation=conv,
            messages=history,
            reason=reason,
            priority=chat_brain.priority_for(classification),
            classification=classification,
            when=when,
        )

    await session.commit()
    return {
        "conversation_id": str(conv.id),
        "held": False,
        "held_by": None,
        "held_at": None,
        "message_id": str(owner_message.id),
        "reply": reply,
        "reply_message_id": str(ai_message.id),
        "decision_id": str(decision.id),
        "intent": classification["intent"],
        "tone": classification["tone"],
        "confidence": answer["confidence"],
        "citations": answer["citations"],
        "rule_ids": rule_ids,
        "why": explain(rule_ids),
        "handed_off": hand_off,
        "handoff": handoff,
        "quick_replies": _quick_replies(classification["intent"], hand_off),
        "created_at": when.isoformat(),
    }


def _quick_replies(intent: str, handed_off: bool) -> list[str]:
    """The four chips the spec names, minus the one that makes no sense here.

    "Talk to a person" is dropped once a person already has the thread, and
    "Book" leads the list whenever the answer was about service, because that is
    the tap the reply is steering towards.
    """
    if handed_off:
        return ["Book", "Another time", "Not now"]
    chips = ["Book", "Another time", "Not now", "Talk to a person"]
    if intent not in ("service", "warranty"):
        # Booking is still offered, but it stops leading an answer that was
        # never about a visit.
        chips = ["Another time", "Not now", "Book", "Talk to a person"]
    return chips


@router.get("/chat/why/{decision_id}")
async def owner_chat_why(
    decision_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """"Why am I seeing this?" — the reason log behind one reply, in plain words.

    Every AI message carries the `decision_id` this reads, which is the whole
    point of writing one row per decision.
    """
    customer, _, _ = await _owner_scope(session, owner)
    row = await session.get(Decision, decision_id)
    if row is None or row.customer_id != customer.id:
        raise HTTPException(status_code=404, detail="Decision not found")
    return as_dict(row)


@router.post("/chat/handoff", status_code=201)
async def owner_request_handoff(
    body: OwnerHandoffRequest,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """"Talk to a person" — the owner's own button, not a guess from a keyword."""
    customer, vehicle, twin = await _owner_scope(session, owner)
    when = await clock_now(session, customer.tenant_id)
    conv = await _active_conversation(session, customer, create=True, when=when)

    if body.message:
        session.add(
            Message(
                conversation_id=conv.id,
                role="owner",
                content=body.message,
                channel="app",
                sender_name=owner.full_name,
                created_at=when,
            )
        )
        await session.flush()

    history = await _thread(session, conv.id)
    classification = chat_brain.classify(body.message or body.reason or "")
    classification["wants_person"] = True
    reason = body.reason or "The owner asked to speak to a person."
    priority = chat_brain.priority_for(classification)

    decision = await log_decision(
        session,
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        decision="act",
        rule_ids=["chat.handoff_requested", "chat.handoff_opened"],
        summary=reason,
        facts={
            "conversation_id": str(conv.id),
            "tone": classification["tone"],
            "requested_by": "owner",
        },
    )

    reply = (
        "Done — one of our advisors will pick this up and reply right here in the chat."
    )
    ai_message = Message(
        conversation_id=conv.id,
        role="ai",
        content=reply,
        channel="app",
        sender_name="ORKION",
        decision_id=decision.id,
        created_at=when + REPLY_GAP,
    )
    session.add(ai_message)
    await session.flush()
    history.append(ai_message)

    handoff = await _open_handoff(
        session,
        customer=customer,
        owner_name=owner.full_name,
        vehicle=vehicle,
        twin=twin,
        conversation=conv,
        messages=history,
        reason=reason,
        priority=priority,
        classification=classification,
        when=when,
    )
    conv.updated_at = when
    await session.commit()

    return {
        "conversation_id": str(conv.id),
        "reply": reply,
        "reply_message_id": str(ai_message.id),
        "decision_id": str(decision.id),
        "handoff": handoff,
        "why": explain(["chat.handoff_requested", "chat.handoff_opened"]),
        "created_at": when.isoformat(),
    }


# ── Conversations: the console's side ──────────────────────────────────────────

class ConversationStartRequest(BaseModel):
    customer_id: uuid.UUID


class SendMessageRequest(BaseModel):
    role: str = "owner"
    content: str
    channel: str = "app"


class StaffReplyRequest(BaseModel):
    content: str


@router.post("/conversations", status_code=201)
async def start_conversation(
    body: ConversationStartRequest,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    when = await clock_now(session, staff.tenant_id)
    conv = Conversation(
        tenant_id=staff.tenant_id,
        customer_id=body.customer_id,
        status="active",
        created_at=when,
        updated_at=when,
    )
    session.add(conv)
    await session.commit()
    await session.refresh(conv)
    return {"id": str(conv.id), "status": conv.status}


@router.get("/conversations")
async def list_conversations(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
    held: bool | None = None,
    limit: int = 50,
) -> list[dict]:
    """The console's Conversations tab.

    `unread` counts the owner's messages since the last time a person wrote in
    the thread — the thing an advisor actually needs to know, there being no
    read receipt to go on.
    """
    from app.api.staff import customer_scope

    in_scope = select(Customer.id).where(*customer_scope(staff)).scalar_subquery()
    query = (
        select(Conversation, OwnerAccount.full_name)
        .join(Customer, Customer.id == Conversation.customer_id)
        .join(OwnerAccount, OwnerAccount.id == Customer.owner_account_id)
        .where(
            Conversation.tenant_id == staff.tenant_id,
            Conversation.customer_id.in_(in_scope),
        )
    )
    if held is True:
        query = query.where(Conversation.held_by_id.is_not(None))
    elif held is False:
        query = query.where(Conversation.held_by_id.is_(None))
    rows = list(
        (await session.execute(query.order_by(Conversation.updated_at.desc()).limit(limit))).all()
    )
    if not rows:
        return []

    conv_ids = [conv.id for conv, _ in rows]

    by_conversation: dict[uuid.UUID, list[Message]] = {cid: [] for cid in conv_ids}
    for msg in (
        await session.execute(
            select(Message)
            .where(Message.conversation_id.in_(conv_ids))
            .order_by(Message.created_at, Message.id)
        )
    ).scalars():
        by_conversation[msg.conversation_id].append(msg)

    cases: dict[uuid.UUID, Case] = {}
    for case in (
        await session.execute(
            select(Case)
            .where(Case.conversation_id.in_(conv_ids))
            .order_by(Case.created_at.desc())
        )
    ).scalars():
        cases.setdefault(case.conversation_id, case)

    holder_ids = {conv.held_by_id for conv, _ in rows if conv.held_by_id}
    holders: dict[uuid.UUID, str] = {}
    if holder_ids:
        holders = {
            row.id: row.full_name
            for row in (
                await session.execute(
                    select(StaffUser.id, StaffUser.full_name).where(StaffUser.id.in_(holder_ids))
                )
            ).all()
        }

    out = []
    for conv, owner_name in rows:
        messages = by_conversation.get(conv.id, [])
        last_staff_at = None
        for msg in messages:
            if _role(msg.role) == "staff":
                last_staff_at = msg.created_at
        unread = sum(
            1
            for msg in messages
            if _role(msg.role) == "owner"
            and (last_staff_at is None or (msg.created_at and msg.created_at > last_staff_at))
        )
        last = messages[-1] if messages else None
        case = cases.get(conv.id)
        out.append(
            {
                "id": str(conv.id),
                "customer_id": str(conv.customer_id),
                "owner_name": owner_name,
                "status": conv.status,
                "last_message": _message_dict(last) if last else None,
                "message_count": len(messages),
                "unread": unread,
                "held": conv.held_by_id is not None,
                "held_by": (
                    {"id": str(conv.held_by_id), "name": holders.get(conv.held_by_id)}
                    if conv.held_by_id
                    else None
                ),
                "held_at": conv.held_at.isoformat() if conv.held_at else None,
                "case": (
                    {
                        "id": str(case.id),
                        "case_type": case.case_type,
                        "status": case.status,
                        "priority": case.priority,
                        "title": case.title,
                    }
                    if case
                    else None
                ),
                "updated_at": conv.updated_at.isoformat() if conv.updated_at else None,
            }
        )
    return out


async def _staff_conversation(
    session: AsyncSession, conversation_id: uuid.UUID, staff: StaffUser
) -> Conversation:
    conv = await session.get(Conversation, conversation_id)
    if not conv or conv.tenant_id != staff.tenant_id:
        raise HTTPException(status_code=404, detail="Conversation not found")
    # The same row-level rule the customer lists use: an advisor at one store
    # does not get to read another store's threads by id. Lazily imported so
    # this module and app.api.staff stay independent.
    if conv.customer_id is not None:
        from app.api.staff import scoped_customer

        await scoped_customer(session, staff, conv.customer_id)
    return conv


@router.get("/conversations/{conversation_id}/messages")
async def list_messages(
    conversation_id: uuid.UUID,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> list[dict]:
    conv = await _staff_conversation(session, conversation_id, staff)
    return [_message_dict(m) for m in await _thread(session, conv.id, limit=500)]


@router.post("/conversations/{conversation_id}/messages", status_code=201)
async def send_message(
    conversation_id: uuid.UUID,
    body: SendMessageRequest,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    conv = await _staff_conversation(session, conversation_id, staff)
    msg = Message(
        conversation_id=conv.id,
        role=body.role,
        content=body.content,
        channel=body.channel,
        sender_name=staff.full_name if _role(body.role) == "staff" else None,
        created_at=await clock_now(session, staff.tenant_id),
    )
    session.add(msg)
    await session.commit()
    await session.refresh(msg)
    return _message_dict(msg)


@router.post("/conversations/{conversation_id}/reply", status_code=201)
async def staff_reply(
    conversation_id: uuid.UUID,
    body: StaffReplyRequest,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """An advisor's reply, in the owner's own thread, signed with their name.

    Replying takes the thread over if nobody holds it yet: a person and the AI
    both answering the same owner is the bug this closes, not a feature.
    """
    from app.api.staff import require_capability

    conv = await _staff_conversation(session, conversation_id, staff)
    # Replying holds the thread, so it needs the same capability as taking it
    # over. The rule lives in `app.api.staff`; this does not invent its own.
    require_capability(staff, "take_over_conversation")
    when = await clock_now(session, staff.tenant_id)

    msg = Message(
        conversation_id=conv.id,
        role="staff",
        content=body.content,
        channel="app",
        sender_name=staff.full_name,
        created_at=when,
    )
    session.add(msg)

    if conv.held_by_id is None:
        conv.held_by_id = staff.id
        conv.held_at = when
    conv.assigned_staff_id = staff.id
    conv.updated_at = when
    await session.commit()
    await session.refresh(msg)

    return {
        "conversation_id": str(conv.id),
        "message": _message_dict(msg),
        **(await _held_state(session, conv)),
    }


@router.post("/conversations/{conversation_id}/take-over")
async def take_over_conversation(
    conversation_id: uuid.UUID,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """A person takes the thread. The AI stops replying until it is handed back.

    Who may do this is a role question, and the role's capabilities are already
    defined in `app.api.staff` — a salesperson, for instance, does not get a
    service thread. Imported inside the handler to keep the two modules from
    importing each other at load.
    """
    from app.api.staff import require_capability

    conv = await _staff_conversation(session, conversation_id, staff)
    require_capability(staff, "take_over_conversation")
    if conv.held_by_id is not None and conv.held_by_id != staff.id:
        holder = (
            await session.execute(
                select(StaffUser.full_name).where(StaffUser.id == conv.held_by_id)
            )
        ).scalar_one_or_none()
        raise HTTPException(
            status_code=409, detail=f"{holder or 'Another advisor'} already has this thread"
        )

    when = await clock_now(session, staff.tenant_id)
    conv.held_by_id = staff.id
    conv.held_at = when
    conv.assigned_staff_id = staff.id
    conv.updated_at = when

    await log_decision(
        session,
        tenant_id=conv.tenant_id,
        customer_id=conv.customer_id,
        decision="hold",
        rule_ids=["chat.taken_over"],
        summary=f"{staff.full_name} took over the owner's chat.",
        facts={"conversation_id": str(conv.id), "staff_id": str(staff.id)},
    )
    await session.commit()
    return {"conversation_id": str(conv.id), **(await _held_state(session, conv))}


@router.post("/conversations/{conversation_id}/hand-back")
async def hand_back_conversation(
    conversation_id: uuid.UUID,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The person is done; the AI may answer again.

    Deliberately not gated on a capability: letting go of a thread must never be
    the thing that fails, or an owner sits waiting on an advisor who has left.
    """
    conv = await _staff_conversation(session, conversation_id, staff)
    when = await clock_now(session, staff.tenant_id)
    conv.held_by_id = None
    conv.held_at = None
    conv.updated_at = when

    await log_decision(
        session,
        tenant_id=conv.tenant_id,
        customer_id=conv.customer_id,
        decision="act",
        rule_ids=["chat.handed_back"],
        summary=f"{staff.full_name} handed the chat back to ORKION.",
        facts={"conversation_id": str(conv.id), "staff_id": str(staff.id)},
    )
    await session.commit()
    return {"conversation_id": str(conv.id), "held": False, "held_by": None, "held_at": None}


