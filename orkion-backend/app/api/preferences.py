"""Preferences API — owner privacy consent management."""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_owner
from app.db.session import get_session
from app.models.owner import Customer, OwnerAccount

router = APIRouter(prefix="/api/v1/preferences", tags=["preferences"])


class PreferencesUpdate(BaseModel):
    marketing_consent: bool | None = None
    service_consent: bool | None = None
    driving_insights_consent: bool | None = None
    preferred_channel: str | None = None
    preferred_language: str | None = None


@router.get("/")
async def get_preferences(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    result = await session.execute(
        select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
    )
    customer = result.scalar_one_or_none()
    if not customer:
        return {
            "marketing_consent": False,
            "service_consent": True,
            "driving_insights_consent": False,
            "preferred_channel": "email",
            "preferred_language": "en",
        }

    return {
        "marketing_consent": customer.marketing_consent,
        "service_consent": customer.service_consent,
        "driving_insights_consent": customer.driving_insights_consent,
        "preferred_channel": customer.preferred_channel,
        "preferred_language": customer.preferred_language or "en",
    }


@router.put("/")
async def update_preferences(
    body: PreferencesUpdate,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    result = await session.execute(
        select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
    )
    customer = result.scalar_one_or_none()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer profile not found")

    if body.marketing_consent is not None:
        customer.marketing_consent = body.marketing_consent
    if body.service_consent is not None:
        customer.service_consent = body.service_consent
    if body.driving_insights_consent is not None:
        customer.driving_insights_consent = body.driving_insights_consent
    if body.preferred_channel is not None:
        customer.preferred_channel = body.preferred_channel
    if body.preferred_language is not None:
        customer.preferred_language = body.preferred_language

    await session.commit()
    return {
        "marketing_consent": customer.marketing_consent,
        "service_consent": customer.service_consent,
        "driving_insights_consent": customer.driving_insights_consent,
        "preferred_channel": customer.preferred_channel,
        "preferred_language": customer.preferred_language or "en",
    }
