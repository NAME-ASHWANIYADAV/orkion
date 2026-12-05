"""Privacy: why am I seeing this, what have you sent me, and delete it all.

Three of the audit's findings live on this router. There was no "Why am I
seeing this?" anywhere, so every proactive message in the app was unexplained;
there was no count of what ORKION had sent, so an owner could not tell whether
the fatigue cap was real; and there was no way to be forgotten.

Nothing here invents an explanation. `GET /why/{decision_id}` reads the reason
log the engine already wrote and turns its rule ids into sentences with
`app.services.decisions.explain`, so the owner and the dealer console are
reading the same row.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_owner
from app.db.session import get_session
from app.models.ai import (
    Conversation,
    Decision,
    LoyaltyAccount,
    Message,
    MessageOutbox,
    OwnerTwin,
)
from app.models.document import Document
from app.models.engine import Offer, PushToken, Trip, VehicleRecall
from app.models.owner import Customer, OwnerAccount
from app.models.service import Appointment, RepairOrder
from app.models.vehicle import Deal, Vehicle
from app.services import consent as consent_service
from app.services.clock import now as clock_now, today as clock_today
from app.services.decisions import as_dict, explain, latest_for_customer
from app.services.policy import WEEKLY_MESSAGE_LIMIT

router = APIRouter(prefix="/api/v1/privacy", tags=["privacy"])


class DeleteMyDataRequest(BaseModel):
    confirm: str


async def _customer_for(db: AsyncSession, owner: OwnerAccount) -> Customer:
    customer = (
        await db.execute(
            select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
        )
    ).scalar_one_or_none()
    if customer is None:
        raise HTTPException(status_code=404, detail="Customer profile not found")
    return customer


# ------------------------------------------------- why am I seeing this?


@router.get("/why/{decision_id}")
async def why_am_i_seeing_this(
    decision_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The reason behind one message, offer or silence, in plain words."""
    customer = await _customer_for(db, owner)
    row = await db.get(Decision, decision_id)
    if row is None or row.customer_id != customer.id:
        raise HTTPException(status_code=404, detail="Decision not found")

    log = row.reason_log or {}
    rule_ids = log.get("rule_ids", [])
    return {
        "decision_id": str(row.id),
        "title": "Why am I seeing this?",
        "decision": row.decision,
        "summary": log.get("summary"),
        "reasons": log.get("plain") or explain(rule_ids),
        "rule_ids": rule_ids,
        "facts": log.get("facts", {}),
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "footer": (
            "Every one of these came from a rule you can switch off in Preferences."
        ),
    }


@router.get("/decisions")
async def my_decisions(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
    limit: int = 20,
) -> dict:
    """Recent decisions, so every message in the app can link to its reason."""
    customer = await _customer_for(db, owner)
    rows = await latest_for_customer(db, customer.id, limit=max(1, min(limit, 100)))
    return {"decisions": [as_dict(row) for row in rows], "count": len(rows)}


# --------------------------------------------------------- message count


@router.get("/message-count")
async def message_count(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """How many messages went out this month, by channel, against the cap."""
    customer = await _customer_for(db, owner)
    day = await clock_today(db, customer.tenant_id)
    month_start = datetime(day.year, day.month, 1, tzinfo=timezone.utc)
    week_start = (await clock_now(db, customer.tenant_id)) - timedelta(days=7)

    rows = (
        await db.execute(
            select(MessageOutbox.channel, func.count(MessageOutbox.id))
            .where(
                MessageOutbox.customer_id == customer.id,
                MessageOutbox.status == "sent",
                MessageOutbox.sent_at >= month_start,
            )
            .group_by(MessageOutbox.channel)
        )
    ).all()
    by_channel = {channel: int(count) for channel, count in rows}

    last_7 = int(
        (
            await db.execute(
                select(func.count(MessageOutbox.id)).where(
                    MessageOutbox.customer_id == customer.id,
                    MessageOutbox.status == "sent",
                    MessageOutbox.sent_at >= week_start,
                )
            )
        ).scalar()
        or 0
    )

    return {
        "month": f"{day.year:04d}-{day.month:02d}",
        "total": sum(by_channel.values()),
        "by_channel": by_channel,
        "sent_last_7_days": last_7,
        "weekly_limit": WEEKLY_MESSAGE_LIMIT,
        "weekly_remaining": max(0, WEEKLY_MESSAGE_LIMIT - last_7),
        "note": (
            f"We never send more than {WEEKLY_MESSAGE_LIMIT} proactive messages a week. "
            "Safety recalls and replies to you are not counted."
        ),
    }


# --------------------------------------------------------- consent ledger


@router.get("/consent-ledger")
async def consent_ledger(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The append-only history. A withdrawal is a new row, never an edit."""
    customer = await _customer_for(db, owner)
    entries = await consent_service.history(db, customer.id)
    return {
        "entries": entries,
        "count": len(entries),
        "append_only": True,
        "current": await consent_service.current(db, customer),
    }


# -------------------------------------------------------- delete my data


@router.post("/delete-my-data")
async def delete_my_data(
    body: DeleteMyDataRequest,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Irreversible. Requires `{"confirm": "DELETE"}` and nothing else."""
    if body.confirm != "DELETE":
        raise HTTPException(
            status_code=400,
            detail='This cannot be undone. Send {"confirm": "DELETE"} to go ahead.',
        )
    customer = await _customer_for(db, owner)
    summary = await consent_service.delete_my_data(
        db, customer=customer, owner_account=owner
    )
    await db.commit()
    return summary


# ---------------------------------------------------------------- export


@router.get("/export")
async def export_my_data(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Everything ORKION holds on this owner, as one JSON payload."""
    customer = await _customer_for(db, owner)
    stamp = await clock_now(db, customer.tenant_id)

    vehicles = list(
        (
            await db.execute(select(Vehicle).where(Vehicle.customer_id == customer.id))
        ).scalars()
    )
    vehicle_ids = [v.id for v in vehicles]

    twin = (
        await db.execute(select(OwnerTwin).where(OwnerTwin.customer_id == customer.id))
    ).scalar_one_or_none()

    trips = (
        list(
            (
                await db.execute(
                    select(Trip)
                    .where(Trip.customer_id == customer.id)
                    .order_by(Trip.started_at.desc())
                )
            ).scalars()
        )
        if customer.driving_insights_consent
        else []
    )

    conversation_ids = list(
        (
            await db.execute(
                select(Conversation.id).where(Conversation.customer_id == customer.id)
            )
        ).scalars()
    )
    messages = (
        list(
            (
                await db.execute(
                    select(Message)
                    .where(Message.conversation_id.in_(conversation_ids))
                    .order_by(Message.created_at)
                )
            ).scalars()
        )
        if conversation_ids
        else []
    )

    decisions = await latest_for_customer(db, customer.id, limit=200)
    documents = list(
        (
            await db.execute(select(Document).where(Document.customer_id == customer.id))
        ).scalars()
    )
    appointments = list(
        (
            await db.execute(
                select(Appointment).where(Appointment.customer_id == customer.id)
            )
        ).scalars()
    )
    repair_orders = (
        list(
            (
                await db.execute(
                    select(RepairOrder).where(RepairOrder.vehicle_id.in_(vehicle_ids))
                )
            ).scalars()
        )
        if vehicle_ids
        else []
    )
    deals = list(
        (await db.execute(select(Deal).where(Deal.customer_id == customer.id))).scalars()
    )
    offers = list(
        (
            await db.execute(select(Offer).where(Offer.customer_id == customer.id))
        ).scalars()
    )
    recalls = list(
        (
            await db.execute(
                select(VehicleRecall).where(VehicleRecall.customer_id == customer.id)
            )
        ).scalars()
    )
    loyalty = (
        await db.execute(
            select(LoyaltyAccount).where(LoyaltyAccount.customer_id == customer.id)
        )
    ).scalar_one_or_none()
    tokens = list(
        (
            await db.execute(
                select(PushToken).where(PushToken.customer_id == customer.id)
            )
        ).scalars()
    )
    sent = list(
        (
            await db.execute(
                select(MessageOutbox).where(MessageOutbox.customer_id == customer.id)
            )
        ).scalars()
    )

    return {
        "generated_at": stamp.isoformat(),
        "owner": {
            "id": str(owner.id),
            "full_name": owner.full_name,
            "email": owner.email,
            "phone": owner.phone,
            "created_at": owner.created_at.isoformat() if owner.created_at else None,
        },
        "customer": {
            "id": str(customer.id),
            "tenant_id": str(customer.tenant_id),
            "preferred_channel": getattr(
                customer.preferred_channel, "value", customer.preferred_channel
            ),
            "preferred_language": customer.preferred_language,
            "address": customer.address,
            "city": customer.city,
            "latitude": customer.latitude,
            "longitude": customer.longitude,
            "quiet_hours": {
                "start": customer.quiet_hours_start,
                "end": customer.quiet_hours_end,
            },
            "topics": customer.topics_json or {},
        },
        "consents": {
            "current": await consent_service.current(db, customer),
            "ledger": await consent_service.history(db, customer.id),
        },
        "vehicles": [
            {
                "id": str(v.id),
                "vin": v.vin,
                "reg_number": v.reg_number,
                "color": v.color,
                "purchase_date": v.purchase_date.isoformat() if v.purchase_date else None,
                "delivery_date": v.delivery_date.isoformat() if v.delivery_date else None,
                "ownership_stage": getattr(
                    v.ownership_stage, "value", v.ownership_stage
                ),
                "warranty_expiry_date": (
                    v.warranty_expiry_date.isoformat() if v.warranty_expiry_date else None
                ),
            }
            for v in vehicles
        ],
        "owner_twin": None
        if twin is None
        else {
            "avg_daily_km": twin.avg_daily_km,
            "highway_ratio": twin.highway_ratio,
            "city_ratio": twin.city_ratio,
            "traffic_intensity": twin.traffic_intensity,
            "rough_road_exposure": twin.rough_road_exposure,
            "estimated_odometer_km": twin.estimated_odometer_km,
            "next_service_due_date": (
                twin.next_service_due_date.isoformat()
                if twin.next_service_due_date
                else None
            ),
            "next_service_due_km": twin.next_service_due_km,
            "service_trigger": twin.service_trigger,
            "warranty_stage": twin.warranty_stage,
            "loyalty_tier": twin.loyalty_tier,
            "loyalty_points": twin.loyalty_points,
            "holdout_group": twin.holdout_group,
        },
        "trips": [
            {
                "id": str(t.id),
                "started_at": t.started_at.isoformat() if t.started_at else None,
                "ended_at": t.ended_at.isoformat() if t.ended_at else None,
                "distance_km": t.distance_km,
                "duration_min": t.duration_min,
                "slow_traffic_min": t.slow_traffic_min,
                "highway_ratio": t.highway_ratio,
                "rough_score": t.rough_score,
                "hard_braking_events": t.hard_braking_events,
                "start_label": t.start_label,
                "end_label": t.end_label,
                "source": t.source,
            }
            for t in trips
        ],
        "trips_withheld": not customer.driving_insights_consent,
        "messages": [
            {
                "id": str(m.id),
                "conversation_id": str(m.conversation_id),
                "role": m.role,
                "content": m.content,
                "channel": m.channel,
                "decision_id": str(m.decision_id) if m.decision_id else None,
                "created_at": m.created_at.isoformat() if m.created_at else None,
            }
            for m in messages
        ],
        "messages_sent": [
            {
                "id": str(o.id),
                "channel": o.channel,
                "content": o.content,
                "status": o.status,
                "decision_id": str(o.decision_id) if o.decision_id else None,
                "sent_at": o.sent_at.isoformat() if o.sent_at else None,
            }
            for o in sent
        ],
        "decisions": [as_dict(row) for row in decisions],
        "documents": [
            {
                "id": str(d.id),
                "doc_type": getattr(d.doc_type, "value", d.doc_type),
                "original_filename": d.original_filename,
                "doc_number": d.doc_number,
                "issuer": d.issuer,
                "expires_at": d.expires_at.isoformat() if d.expires_at else None,
                "verified": d.verified,
                "ocr_data": d.ocr_data_json,
            }
            for d in documents
        ],
        "appointments": [
            {
                "id": str(a.id),
                "vehicle_id": str(a.vehicle_id),
                "status": getattr(a.status, "value", a.status),
                "service_type": a.service_type,
                "service_notes": a.service_notes,
                "confirmed_at": a.confirmed_at.isoformat() if a.confirmed_at else None,
            }
            for a in appointments
        ],
        "repair_orders": [
            {
                "id": str(r.id),
                "ro_number": r.ro_number,
                "vehicle_id": str(r.vehicle_id),
                "status": getattr(r.status, "value", r.status),
                "service_type": getattr(r.service_type, "value", r.service_type),
                "open_date": r.open_date.isoformat() if r.open_date else None,
                "close_date": r.close_date.isoformat() if r.close_date else None,
                "odometer_in": r.odometer_in,
                "total_amount": float(r.total_amount) if r.total_amount else None,
            }
            for r in repair_orders
        ],
        "deals": [
            {
                "id": str(d.id),
                "vehicle_id": str(d.vehicle_id),
                "sale_date": d.sale_date.isoformat() if d.sale_date else None,
                "sale_price": float(d.sale_price) if d.sale_price else None,
                "loan_outstanding": (
                    float(d.loan_outstanding) if d.loan_outstanding else None
                ),
            }
            for d in deals
        ],
        "offers": [
            {
                "id": str(o.id),
                "title": o.title,
                "body": o.body,
                "reason": o.reason,
                "price": float(o.price) if o.price else None,
                "status": o.status,
                "decision_id": str(o.decision_id) if o.decision_id else None,
                "created_at": o.created_at.isoformat() if o.created_at else None,
            }
            for o in offers
        ],
        "recalls": [
            {
                "id": str(r.id),
                "recall_id": str(r.recall_id),
                "vehicle_id": str(r.vehicle_id),
                "status": r.status,
                "notified_at": r.notified_at.isoformat() if r.notified_at else None,
                "completed_at": r.completed_at.isoformat() if r.completed_at else None,
            }
            for r in recalls
        ],
        "loyalty": None
        if loyalty is None
        else {
            "tier": loyalty.tier,
            "points_balance": loyalty.points_balance,
            "lifetime_points": loyalty.lifetime_points,
        },
        "push_tokens": [
            {"id": str(t.id), "platform": t.platform, "token": t.token} for t in tokens
        ],
    }
