"""Owner Twin service — compute and persist the digital profile for a customer+vehicle."""
from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.ai import OwnerTwin
from app.models.owner import Customer
from app.models.vehicle import Vehicle
from app.models.service import RepairOrder


async def get_or_create_twin(session: AsyncSession, customer_id: uuid.UUID) -> OwnerTwin:
    result = await session.execute(
        select(OwnerTwin).where(OwnerTwin.customer_id == customer_id)
    )
    twin = result.scalar_one_or_none()
    if twin:
        return twin

    customer = await session.get(Customer, customer_id)
    if not customer:
        raise ValueError(f"Customer {customer_id} not found")

    twin = OwnerTwin(
        tenant_id=customer.tenant_id,
        customer_id=customer_id,
        created_at=datetime.now(timezone.utc),
        updated_at=datetime.now(timezone.utc),
    )
    session.add(twin)
    await session.flush()
    return twin


async def refresh_twin(session: AsyncSession, customer_id: uuid.UUID) -> OwnerTwin:
    """Recompute Owner Twin from latest data. Idempotent — safe to call repeatedly."""
    twin = await get_or_create_twin(session, customer_id)

    customer = await session.execute(
        select(Customer)
        .options(selectinload(Customer.vehicles))
        .where(Customer.id == customer_id)
    )
    customer_obj = customer.scalar_one_or_none()
    if not customer_obj:
        return twin

    # Pick primary vehicle (most recently delivered)
    vehicles = sorted(
        [v for v in customer_obj.vehicles if not getattr(v, "sold_at", None)],
        key=lambda v: v.delivery_date or date(2000, 1, 1),
        reverse=True,
    )
    if not vehicles:
        twin.updated_at = datetime.now(timezone.utc)
        await session.flush()
        return twin

    vehicle = vehicles[0]
    twin.vehicle_id = vehicle.id

    # Driving profile
    daily_km = vehicle.estimated_daily_km or 20.0
    twin.avg_daily_km = daily_km
    if daily_km >= 50:
        twin.highway_ratio = 0.6
        twin.city_ratio = 0.4
        twin.traffic_intensity = "low"
    elif daily_km >= 25:
        twin.highway_ratio = 0.4
        twin.city_ratio = 0.6
        twin.traffic_intensity = "medium"
    else:
        twin.highway_ratio = 0.1
        twin.city_ratio = 0.9
        twin.traffic_intensity = "high"

    # Estimated odometer
    if vehicle.delivery_date:
        days_since_delivery = (date.today() - vehicle.delivery_date).days
        twin.estimated_odometer_km = int(daily_km * max(days_since_delivery, 0))
        twin.odometer_updated_at = datetime.now(timezone.utc)

    # Service history
    ros = await session.execute(
        select(RepairOrder)
        .where(RepairOrder.vehicle_id == vehicle.id)
        .order_by(RepairOrder.close_date.desc().nullslast(), RepairOrder.open_date.desc())
    )
    all_ros = ros.scalars().all()

    closed_ros = [r for r in all_ros if r.close_date]
    if closed_ros:
        twin.last_service_date = closed_ros[0].close_date

    # Next service: 1 year / 10,000 km from last service (whichever first)
    base_date = twin.last_service_date or vehicle.delivery_date
    if base_date:
        next_by_time = base_date + timedelta(days=365)
        twin.next_service_due_date = next_by_time

    if twin.estimated_odometer_km:
        # Round up to next 10k
        next_km_milestone = ((twin.estimated_odometer_km // 10000) + 1) * 10000
        twin.next_service_due_km = next_km_milestone

    # Determine service trigger
    today = date.today()
    if twin.next_service_due_date and twin.next_service_due_date <= today:
        twin.service_trigger = "overdue"
    elif twin.next_service_due_date and (twin.next_service_due_date - today).days <= 30:
        twin.service_trigger = "time"
    elif twin.next_service_due_km and twin.estimated_odometer_km:
        km_to_next = twin.next_service_due_km - twin.estimated_odometer_km
        if km_to_next <= 1000:
            twin.service_trigger = "distance"

    # Warranty
    if vehicle.warranty_expiry_date:
        days_rem = (vehicle.warranty_expiry_date - today).days
        twin.warranty_days_remaining = days_rem
        if days_rem < 0:
            twin.warranty_stage = "expired"
        elif days_rem <= 60:
            twin.warranty_stage = "expiring_soon"
        else:
            twin.warranty_stage = "active"
    else:
        twin.warranty_stage = "unknown"

    # Churn risk (simple heuristic)
    risk = 0.0
    if twin.last_service_date:
        months_since_service = (today - twin.last_service_date).days / 30
        if months_since_service > 18:
            risk += 0.4
        elif months_since_service > 12:
            risk += 0.2
    if twin.has_open_complaint:
        risk += 0.3
    twin.churn_risk_score = min(risk, 1.0)

    # CLV estimate (placeholder formula)
    base_clv = 50000.0
    service_clv = len(closed_ros) * 3500
    twin.clv_estimate = base_clv + service_clv

    twin.updated_at = datetime.now(timezone.utc)
    await session.flush()
    return twin


async def mark_in_workshop(session: AsyncSession, customer_id: uuid.UUID, in_workshop: bool) -> None:
    twin = await get_or_create_twin(session, customer_id)
    twin.in_workshop = in_workshop
    twin.updated_at = datetime.now(timezone.utc)
    await session.flush()


async def set_open_complaint(session: AsyncSession, customer_id: uuid.UUID, has_complaint: bool) -> None:
    twin = await get_or_create_twin(session, customer_id)
    twin.has_open_complaint = has_complaint
    twin.updated_at = datetime.now(timezone.utc)
    await session.flush()
