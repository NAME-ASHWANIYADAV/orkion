"""Analytics API — staff KPI dashboard."""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_staff
from app.db.session import get_session
from app.models.ai import Case, MessageOutbox, OwnerTwin
from app.models.owner import Customer
from app.models.staff import StaffUser
from app.models.vehicle import Vehicle

router = APIRouter(prefix="/api/v1/analytics", tags=["analytics"])


@router.get("/kpis")
async def get_kpis(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    tenant_id = staff.tenant_id

    # Total customers
    total_customers = await session.scalar(
        select(func.count(Customer.id)).where(Customer.tenant_id == tenant_id)
    )

    # Churn risk (score > 0.6)
    high_churn = await session.scalar(
        select(func.count(OwnerTwin.id)).where(
            OwnerTwin.tenant_id == tenant_id,
            OwnerTwin.churn_risk_score > 0.6,
        )
    )

    # Open cases
    open_cases = await session.scalar(
        select(func.count(Case.id)).where(
            Case.tenant_id == tenant_id,
            Case.status == "open",
        )
    )

    # Outbox queue size
    outbox_queued = await session.scalar(
        select(func.count(MessageOutbox.id)).where(
            MessageOutbox.tenant_id == tenant_id,
            MessageOutbox.status == "queued",
        )
    )

    # Avg response rate
    avg_response_rate = await session.scalar(
        select(func.avg(OwnerTwin.response_rate)).where(
            OwnerTwin.tenant_id == tenant_id,
        )
    )

    # Total vehicles
    total_vehicles = await session.scalar(
        select(func.count(Vehicle.id)).where(Vehicle.tenant_id == tenant_id)
    )

    return {
        "total_customers": total_customers or 0,
        "total_vehicles": total_vehicles or 0,
        "high_churn_risk": high_churn or 0,
        "open_cases": open_cases or 0,
        "outbox_queued": outbox_queued or 0,
        "avg_response_rate": round(float(avg_response_rate or 0), 2),
    }


@router.get("/churn-list")
async def get_churn_list(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
    limit: int = 20,
) -> list[dict]:
    result = await session.execute(
        select(OwnerTwin, Customer)
        .join(Customer, OwnerTwin.customer_id == Customer.id)
        .where(
            OwnerTwin.tenant_id == staff.tenant_id,
            OwnerTwin.churn_risk_score > 0.5,
        )
        .order_by(OwnerTwin.churn_risk_score.desc())
        .limit(limit)
    )
    rows = result.all()

    # Enrich with owner names
    from app.models.owner import OwnerAccount
    out = []
    for twin, customer in rows:
        owner = await session.get(OwnerAccount, customer.owner_account_id)
        out.append({
            "customer_id": str(customer.id),
            "full_name": owner.full_name if owner else "Unknown",
            "churn_risk_score": twin.churn_risk_score,
            "loyalty_tier": twin.loyalty_tier,
            "last_service_date": str(twin.last_service_date) if twin.last_service_date else None,
            "days_since_service": (
                (__import__("datetime").date.today() - twin.last_service_date).days
                if twin.last_service_date else None
            ),
            "has_open_complaint": twin.has_open_complaint,
            "in_workshop": twin.in_workshop,
        })
    return out


@router.get("/service-summary")
async def get_service_summary(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    from app.models.service import RepairOrder, RepairOrderStatus

    # Count by status
    status_counts = {}
    for status in RepairOrderStatus:
        count = await session.scalar(
            select(func.count(RepairOrder.id)).where(
                RepairOrder.tenant_id == staff.tenant_id,
                RepairOrder.status == status,
            )
        )
        status_counts[status.value] = count or 0

    return {"repair_orders_by_status": status_counts}
