"""MCP Tool servers — data access layer for AI agents (mock-safe, async)."""
from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.owner import Customer
from app.models.vehicle import Vehicle
from app.models.service import RepairOrder, WorkshopSlot, Appointment
from app.models.document import Document
from app.models.ai import OwnerTwin, LoyaltyAccount, Valuation
from app.services.clock import real_today
from app.services.policy import open_complaint, open_handoff


# ── CRM Tool ──────────────────────────────────────────────────────────────────

async def crm_get_customer(session: AsyncSession, customer_id: uuid.UUID) -> dict[str, Any]:
    customer = await session.execute(
        select(Customer)
        .options(selectinload(Customer.owner_account))
        .where(Customer.id == customer_id)
    )
    obj = customer.scalar_one_or_none()
    if not obj:
        return {}
    return {
        "id": str(obj.id),
        "tenant_id": str(obj.tenant_id),
        "full_name": obj.owner_account.full_name if obj.owner_account else "Unknown",
        "email": obj.owner_account.email if obj.owner_account else None,
        "phone": obj.owner_account.phone if obj.owner_account else None,
        "preferred_channel": obj.preferred_channel,
        "preferred_language": obj.preferred_language or "en",
        "marketing_consent": obj.marketing_consent,
        "service_consent": obj.service_consent,
        "driving_insights_consent": obj.driving_insights_consent,
    }


async def crm_get_owner_twin(session: AsyncSession, customer_id: uuid.UUID) -> dict[str, Any]:
    result = await session.execute(
        select(OwnerTwin).where(OwnerTwin.customer_id == customer_id)
    )
    twin = result.scalar_one_or_none()
    if not twin:
        return {}
    return {
        "avg_daily_km": twin.avg_daily_km,
        "highway_ratio": twin.highway_ratio,
        "city_ratio": twin.city_ratio,
        "traffic_intensity": twin.traffic_intensity,
        "estimated_odometer_km": twin.estimated_odometer_km,
        "last_service_date": str(twin.last_service_date) if twin.last_service_date else None,
        "next_service_due_date": str(twin.next_service_due_date) if twin.next_service_due_date else None,
        "next_service_due_km": twin.next_service_due_km,
        "service_trigger": twin.service_trigger,
        "warranty_stage": twin.warranty_stage,
        "warranty_days_remaining": twin.warranty_days_remaining,
        "churn_risk_score": twin.churn_risk_score,
        "loyalty_tier": twin.loyalty_tier,
        "loyalty_points": twin.loyalty_points,
        "has_open_complaint": twin.has_open_complaint,
        "in_workshop": twin.in_workshop,
        "holdout_group": twin.holdout_group,
        "response_rate": twin.response_rate,
        "preferred_send_hour": twin.preferred_send_hour,
    }


# ── Cases Tool ─────────────────────────────────────────────────────────────────

async def crm_get_open_cases(session: AsyncSession, customer_id: uuid.UUID) -> dict[str, Any]:
    """What is open for this owner, split by type.

    The audit found every open case being treated as a complaint, so asking to
    speak to a person chased the owner with "sorry your complaint is not
    resolved" and hid their offers. The two are different things and this tool
    keeps them apart — `app.services.policy` holds the single definition of each.
    """
    complaint = await open_complaint(session, customer_id)
    handoff = await open_handoff(session, customer_id)

    def _brief(case) -> dict[str, Any] | None:
        if case is None:
            return None
        return {
            "id": str(case.id),
            "case_type": case.case_type,
            "title": case.title,
            "status": case.status,
            "priority": case.priority,
            "owner_confirmed_at": case.owner_confirmed_at.isoformat()
            if case.owner_confirmed_at
            else None,
        }

    return {
        "complaint": _brief(complaint),
        "handoff": _brief(handoff),
        "has_open_complaint": complaint is not None,
        "has_open_handoff": handoff is not None,
    }


# ── Service History Tool ───────────────────────────────────────────────────────

async def service_get_history(session: AsyncSession, vehicle_id: uuid.UUID) -> list[dict[str, Any]]:
    result = await session.execute(
        select(RepairOrder)
        .where(RepairOrder.vehicle_id == vehicle_id)
        .order_by(RepairOrder.open_date.desc())
        .limit(20)
    )
    ros = result.scalars().all()
    return [
        {
            "ro_number": r.ro_number,
            "type": r.service_type,
            "status": r.status,
            "open_date": str(r.open_date) if r.open_date else None,
            "closed_date": str(r.close_date) if r.close_date else None,
            "mileage_in": r.odometer_in,
            "total_amount": float(r.total_amount) if r.total_amount else 0,
            "summary": r.notes or "",
        }
        for r in ros
    ]


async def service_get_vehicle(session: AsyncSession, vehicle_id: uuid.UUID) -> dict[str, Any]:
    result = await session.get(Vehicle, vehicle_id)
    if not result:
        return {}
    v = result
    return {
        "id": str(v.id),
        "vin": v.vin,
        "reg_number": v.reg_number,
        "color": v.color,
        "delivery_date": str(v.delivery_date) if v.delivery_date else None,
        "warranty_expiry_date": str(v.warranty_expiry_date) if v.warranty_expiry_date else None,
        "estimated_daily_km": v.estimated_daily_km,
        "ownership_stage": str(v.ownership_stage),
    }


# ── Scheduler Tool ─────────────────────────────────────────────────────────────

async def scheduler_get_available_slots(
    session: AsyncSession,
    store_id: uuid.UUID,
    from_date: date | None = None,
    days_ahead: int = 14,
    *,
    today: date | None = None,
) -> list[dict[str, Any]]:
    if from_date is None:
        from_date = today or real_today()
    to_date = from_date + timedelta(days=days_ahead)

    result = await session.execute(
        select(WorkshopSlot)
        .where(
            WorkshopSlot.store_id == store_id,
            WorkshopSlot.slot_date >= from_date,
            WorkshopSlot.slot_date <= to_date,
            WorkshopSlot.is_available == True,
        )
        .order_by(WorkshopSlot.slot_date, WorkshopSlot.slot_time)
        .limit(10)
    )
    slots = result.scalars().all()
    return [
        {
            "id": str(s.id),
            "date": str(s.slot_date),
            "time": str(s.slot_time),
            "duration_minutes": s.duration_minutes,
        }
        for s in slots
    ]


# ── Documents Tool ─────────────────────────────────────────────────────────────

async def docs_get_for_vehicle(
    session: AsyncSession, vehicle_id: uuid.UUID, *, today: date | None = None
) -> list[dict[str, Any]]:
    """Pass `today` from `app.services.clock` — the demo clock moves renewal dates."""
    today = today or real_today()
    result = await session.execute(
        select(Document).where(Document.vehicle_id == vehicle_id)
    )
    docs = result.scalars().all()
    return [
        {
            "id": str(d.id),
            "doc_type": d.doc_type.value if hasattr(d.doc_type, "value") else d.doc_type,
            "file_name": d.original_filename,
            "expiry_date": str(d.expires_at) if d.expires_at else None,
            "is_expired": (d.expires_at < today) if d.expires_at else False,
            "days_to_expiry": (d.expires_at - today).days if d.expires_at else None,
        }
        for d in docs
    ]


# ── Offers Tool (mock) ─────────────────────────────────────────────────────────

def offers_get_for_customer(twin: dict[str, Any]) -> list[dict[str, Any]]:
    """Generate contextual offers based on Owner Twin profile. Mock implementation."""
    offers = []
    daily_km = twin.get("avg_daily_km", 20)

    if daily_km >= 50:
        offers.append({
            "id": "offer-highway-tyre",
            "type": "accessory",
            "title": "Long-haul Tyre Protection Plan",
            "description": "Highway driving puts extra wear on tyres. Protect them with our plan.",
            "relevance_score": 0.85,
        })
        offers.append({
            "id": "offer-premium-oil",
            "type": "service",
            "title": "Premium Synthetic Oil Upgrade",
            "description": "For high-mileage drivers, full synthetic reduces engine wear.",
            "relevance_score": 0.80,
        })

    if twin.get("warranty_stage") == "expiring_soon":
        offers.append({
            "id": "offer-extended-warranty",
            "type": "warranty",
            "title": "Extended Warranty — Act Now",
            "description": f"Your warranty expires in {twin.get('warranty_days_remaining', 0)} days. Extend for peace of mind.",
            "relevance_score": 0.95,
        })

    return offers


# ── Loyalty Tool ───────────────────────────────────────────────────────────────

async def loyalty_get_account(session: AsyncSession, customer_id: uuid.UUID) -> dict[str, Any]:
    result = await session.execute(
        select(LoyaltyAccount).where(LoyaltyAccount.customer_id == customer_id)
    )
    acct = result.scalar_one_or_none()
    if not acct:
        return {"tier": "bronze", "points_balance": 0, "lifetime_points": 0}
    return {
        "id": str(acct.id),
        "tier": acct.tier,
        "points_balance": acct.points_balance,
        "lifetime_points": acct.lifetime_points,
        "next_tier_threshold": _next_tier_threshold(acct.tier),
        "points_to_next_tier": max(0, _next_tier_threshold(acct.tier) - acct.lifetime_points),
    }


def _next_tier_threshold(tier: str) -> int:
    return {"bronze": 1000, "silver": 5000, "gold": 99999}.get(tier, 1000)


# ── Valuation Tool (mock) ──────────────────────────────────────────────────────

def valuation_estimate_mock(
    vehicle: dict[str, Any], odometer_km: int | None, *, today: date | None = None
) -> dict[str, Any]:
    """Mock valuation based on vehicle age + mileage."""
    base_price = 1_200_000  # INR base
    today = today or real_today()
    if vehicle.get("delivery_date"):
        try:
            delivery = date.fromisoformat(vehicle["delivery_date"])
            age_months = (today - delivery).days / 30
            depreciation = age_months * 0.008  # ~0.8% per month
            base_price = base_price * max(0.3, 1 - depreciation)
        except Exception:
            pass
    if odometer_km:
        km_factor = max(0.6, 1 - (odometer_km / 300_000))
        base_price = base_price * km_factor

    low = round(base_price * 0.9, -3)
    high = round(base_price * 1.05, -3)
    return {
        "estimated_low": low,
        "estimated_high": high,
        "source": "mock",
        "valid_days": 7,
    }
