"""AI Engine API routes — supervisor trigger, outbox, conversations."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.supervisor import AISupervsor
from app.ai.llm_gateway import complete as llm_complete
from app.core.deps import get_current_staff, get_current_owner
from app.db.session import get_session
from app.models.ai import Conversation, Message, MessageOutbox, OwnerTwin
from app.models.owner import Customer, OwnerAccount
from app.models.staff import StaffUser

router = APIRouter(prefix="/api/v1/ai", tags=["ai"])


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


# ── Conversations ──────────────────────────────────────────────────────────────

class ConversationStartRequest(BaseModel):
    customer_id: uuid.UUID


@router.post("/conversations", status_code=201)
async def start_conversation(
    body: ConversationStartRequest,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    conv = Conversation(
        tenant_id=staff.tenant_id,
        customer_id=body.customer_id,
        status="active",
        created_at=datetime.now(timezone.utc),
        updated_at=datetime.now(timezone.utc),
    )
    session.add(conv)
    await session.commit()
    await session.refresh(conv)
    return {"id": str(conv.id), "status": conv.status}


class SendMessageRequest(BaseModel):
    role: str = "owner"
    content: str
    channel: str = "app"


@router.post("/conversations/{conversation_id}/messages", status_code=201)
async def send_message(
    conversation_id: uuid.UUID,
    body: SendMessageRequest,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    conv = await session.get(Conversation, conversation_id)
    if not conv or conv.tenant_id != staff.tenant_id:
        raise HTTPException(status_code=404, detail="Conversation not found")

    msg = Message(
        conversation_id=conversation_id,
        role=body.role,
        content=body.content,
        channel=body.channel,
        created_at=datetime.now(timezone.utc),
    )
    session.add(msg)
    await session.commit()
    await session.refresh(msg)
    return {"id": str(msg.id), "role": msg.role, "content": msg.content}


# ── Owner Chat ─────────────────────────────────────────────────────────────────

class OwnerChatRequest(BaseModel):
    message: str


@router.post("/chat")
async def owner_chat(
    body: OwnerChatRequest,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Owner-facing AI chat. Gets or creates a persistent conversation per owner."""
    # Get or create conversation
    cust_result = await session.execute(
        select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
    )
    customer = cust_result.scalar_one_or_none()

    conv = None
    if customer:
        conv_result = await session.execute(
            select(Conversation)
            .where(Conversation.customer_id == customer.id, Conversation.status == "active")
            .order_by(Conversation.created_at.desc())
            .limit(1)
        )
        conv = conv_result.scalar_one_or_none()

    if not conv:
        tenant_id = customer.tenant_id if customer else uuid.uuid4()
        conv = Conversation(
            tenant_id=tenant_id,
            customer_id=customer.id if customer else uuid.uuid4(),
            status="active",
            created_at=datetime.now(timezone.utc),
            updated_at=datetime.now(timezone.utc),
        )
        session.add(conv)
        await session.flush()

    # Save owner message
    user_msg = Message(
        conversation_id=conv.id,
        role="owner",
        content=body.message,
        channel="app",
        created_at=datetime.now(timezone.utc),
    )
    session.add(user_msg)

    # Get AI response
    system_prompt = (
        "You are ORKION Assistant, a helpful AI for automobile owners. "
        "Help with service queries, warranty questions, and general vehicle advice. "
        "Be concise, friendly, and use metric units. Owner's name: "
        + (owner.full_name or "there")
    )
    ai_response = await llm_complete(system=system_prompt, user=body.message, max_tokens=300)

    # Save AI message
    ai_msg = Message(
        conversation_id=conv.id,
        role="assistant",
        content=ai_response,
        channel="app",
        created_at=datetime.now(timezone.utc),
    )
    session.add(ai_msg)
    await session.commit()

    return {
        "conversation_id": str(conv.id),
        "reply": ai_response,
    }


@router.get("/chat/history")
async def owner_chat_history(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> list[dict]:
    cust_result = await session.execute(
        select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
    )
    customer = cust_result.scalar_one_or_none()
    if not customer:
        return []

    conv_result = await session.execute(
        select(Conversation)
        .where(Conversation.customer_id == customer.id, Conversation.status == "active")
        .order_by(Conversation.created_at.desc())
        .limit(1)
    )
    conv = conv_result.scalar_one_or_none()
    if not conv:
        return []

    result = await session.execute(
        select(Message)
        .where(Message.conversation_id == conv.id)
        .order_by(Message.created_at)
        .limit(50)
    )
    msgs = result.scalars().all()
    return [
        {"role": m.role, "content": m.content, "created_at": m.created_at.isoformat()}
        for m in msgs
    ]


@router.get("/conversations/{conversation_id}/messages")
async def list_messages(
    conversation_id: uuid.UUID,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> list[dict]:
    conv = await session.get(Conversation, conversation_id)
    if not conv or conv.tenant_id != staff.tenant_id:
        raise HTTPException(status_code=404, detail="Conversation not found")
    result = await session.execute(
        select(Message)
        .where(Message.conversation_id == conversation_id)
        .order_by(Message.created_at)
    )
    msgs = result.scalars().all()
    return [
        {"id": str(m.id), "role": m.role, "content": m.content, "channel": m.channel, "created_at": m.created_at.isoformat()}
        for m in msgs
    ]
