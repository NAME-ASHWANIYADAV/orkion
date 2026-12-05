"""Driving insights API — wear forecast, weather recommendations."""
from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai import mcp_tools
from app.core.deps import get_current_owner, get_current_staff
from app.db.session import get_session
from app.models.ai import OwnerTwin
from app.models.owner import Customer
from app.models.staff import StaffUser
from app.services.driving_insights import compute_wear_forecast, get_weather_recommendations
from sqlalchemy import select

router = APIRouter(prefix="/api/v1/insights", tags=["insights"])


@router.get("/wear-forecast")
async def owner_wear_forecast(
    owner_account=Depends(get_current_owner),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Owner-facing wear forecast for their primary vehicle."""
    cust_result = await session.execute(
        select(Customer).where(Customer.owner_account_id == owner_account.id).limit(1)
    )
    customer = cust_result.scalar_one_or_none()
    if not customer:
        return {"error": "No customer record found"}

    twin_result = await session.execute(
        select(OwnerTwin).where(OwnerTwin.customer_id == customer.id)
    )
    twin = twin_result.scalar_one_or_none()
    if not twin or not twin.estimated_odometer_km:
        return {"error": "Owner Twin not ready. Run supervisor first."}

    forecast = compute_wear_forecast(
        avg_daily_km=twin.avg_daily_km or 20,
        estimated_odometer_km=twin.estimated_odometer_km,
        highway_ratio=twin.highway_ratio or 0.5,
        rough_road_exposure=twin.rough_road_exposure or 0.0,
    )
    return {"odometer_km": twin.estimated_odometer_km, "wear": forecast}


@router.get("/weather-tips")
async def weather_tips(
    owner_account=Depends(get_current_owner),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Season and forecast tips for this owner's own car and city.

    The audit found generic cold-climate advice hard-coded to Delhi here. A tip
    is only worth sending when the weather and the car agree, so this returns
    `care_rules`: the same part-linked checks `/care/season` shows, in the
    owner's real city, with the part each one is about. One answer, one place.
    """
    from app.api.care import _context
    from app.services.part_health import build_part_health
    from app.services.service_due import odometer_estimate
    from app.services.weather import care_rules

    ctx = await _context(owner_account, session)
    odo = await odometer_estimate(
        session, vehicle=ctx.vehicle, twin=ctx.twin, today=ctx.today
    )
    cards = await build_part_health(
        session, vehicle=ctx.vehicle, twin=ctx.twin, odometer_km=odo, today=ctx.today
    )
    tips = await care_rules(
        session,
        vehicle=ctx.vehicle,
        twin=ctx.twin,
        part_health=cards,
        city=ctx.customer.city,
        today=ctx.today,
    )
    return {
        "city": ctx.customer.city,
        "as_of": ctx.today.isoformat(),
        "count": len(tips),
        "tips": tips,
        # The old key, so nothing that already reads it breaks.
        "recommendations": tips,
    }


@router.get("/staff/wear-forecast/{customer_id}")
async def staff_wear_forecast(
    customer_id: uuid.UUID,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: AsyncSession = Depends(get_session),
) -> dict:
    twin_result = await session.execute(
        select(OwnerTwin).where(
            OwnerTwin.customer_id == customer_id,
            OwnerTwin.tenant_id == staff.tenant_id,
        )
    )
    twin = twin_result.scalar_one_or_none()
    if not twin or not twin.estimated_odometer_km:
        return {"error": "Owner Twin not ready"}

    forecast = compute_wear_forecast(
        avg_daily_km=twin.avg_daily_km or 20,
        estimated_odometer_km=twin.estimated_odometer_km,
        highway_ratio=twin.highway_ratio or 0.5,
        rough_road_exposure=twin.rough_road_exposure or 0.0,
    )
    return {"customer_id": str(customer_id), "odometer_km": twin.estimated_odometer_km, "wear": forecast}
