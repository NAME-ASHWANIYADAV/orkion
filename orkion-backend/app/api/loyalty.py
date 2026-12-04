"""Loyalty API — owner-facing points, tier, and ledger."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.deps import get_current_owner
from app.db.session import get_session
from app.models.ai import LoyaltyAccount, LoyaltyLedger
from app.models.owner import Customer, OwnerAccount

router = APIRouter(prefix="/api/v1/loyalty", tags=["loyalty"])

TIER_THRESHOLDS = {"bronze": 1000, "silver": 5000, "gold": 99999}


def _tier_for_lifetime(pts: int) -> str:
    if pts >= 5000:
        return "gold"
    if pts >= 1000:
        return "silver"
    return "bronze"


async def _get_account(owner: OwnerAccount, session: AsyncSession) -> LoyaltyAccount | None:
    cust = await session.execute(
        select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
    )
    customer = cust.scalar_one_or_none()
    if not customer:
        return None

    result = await session.execute(
        select(LoyaltyAccount).where(LoyaltyAccount.customer_id == customer.id)
    )
    account = result.scalar_one_or_none()
    if not account:
        # Auto-create on first access
        account = LoyaltyAccount(
            tenant_id=customer.tenant_id,
            customer_id=customer.id,
            tier="bronze",
            points_balance=0,
            lifetime_points=0,
            created_at=datetime.now(timezone.utc),
            updated_at=datetime.now(timezone.utc),
        )
        session.add(account)
        await session.flush()
    return account


@router.get("/me")
async def get_my_loyalty(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    account = await _get_account(owner, session)
    if not account:
        return {"tier": "bronze", "points_balance": 0, "lifetime_points": 0, "ledger": []}

    # Load ledger
    ledger_result = await session.execute(
        select(LoyaltyLedger)
        .where(LoyaltyLedger.loyalty_account_id == account.id)
        .order_by(LoyaltyLedger.created_at.desc())
        .limit(20)
    )
    ledger = ledger_result.scalars().all()

    next_threshold = TIER_THRESHOLDS.get(account.tier, 1000)

    await session.commit()

    return {
        "id": str(account.id),
        "tier": account.tier,
        "points_balance": account.points_balance,
        "lifetime_points": account.lifetime_points,
        "next_tier": {"bronze": "silver", "silver": "gold", "gold": None}.get(account.tier),
        "next_tier_threshold": next_threshold,
        "points_to_next_tier": max(0, next_threshold - account.lifetime_points),
        "ledger": [
            {
                "id": str(l.id),
                "event_type": l.event_type,
                "points": l.points,
                "description": l.description,
                "created_at": l.created_at.isoformat(),
            }
            for l in ledger
        ],
    }
