"""Loyalty API — points you can trace, a tier that pays, rewards you can spend.

The audit found an owner showing 0 points after a real workshop visit on
28 Jul 2026, no rewards catalogue, no way to redeem, and tier benefits that
never appeared at a booking. So reading the account now backfills from the
owner's closed repair orders and recomputes the tier from the last 12 months,
`GET /ledger` shows the rows behind the number, `GET /rewards` is the
catalogue with what this tier can afford, and `GET /benefits` is what the tier
earns at a booking.
"""
from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_owner
from app.db.session import get_session
from app.models.ai import LoyaltyAccount, LoyaltyLedger
from app.models.engine import Redemption, Reward
from app.models.owner import Customer, OwnerAccount
from app.services.clock import today as clock_today
from app.services.loyalty_engine import (
    EARN_RULES,
    TIER_ORDER,
    TIER_THRESHOLDS,
    RedeemError,
    backfill_from_history,
    benefits_for,
    get_or_create_account,
    recompute_tier,
    redeem,
    seed_rewards,
    tier_rank,
)

router = APIRouter(prefix="/api/v1/loyalty", tags=["loyalty"])


async def _customer(owner: OwnerAccount, db: AsyncSession) -> Customer:
    customer = (
        await db.execute(
            select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
        )
    ).scalar_one_or_none()
    if not customer:
        raise HTTPException(status_code=404, detail="No customer record for this account")
    return customer


async def _account_ready(
    owner: OwnerAccount, db: AsyncSession
) -> tuple[Customer, LoyaltyAccount, dict]:
    """Resolve the account, catch it up on history, and recompute the tier.

    Doing the backfill on read is the fix for "0 points after a visit": nobody
    has to remember to run a job, and it is idempotent so it costs one query
    once the history is in.
    """
    customer = await _customer(owner, db)
    account = await get_or_create_account(
        db, customer_id=customer.id, tenant_id=customer.tenant_id
    )
    await backfill_from_history(db, customer_id=customer.id)
    progress = await recompute_tier(db, customer.id)
    return customer, account, progress


def _ledger_dict(row: LoyaltyLedger) -> dict:
    return {
        "id": str(row.id),
        "event_type": row.event_type,
        "points": row.points,
        "description": row.description,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


@router.get("/me")
async def get_my_loyalty(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The account: tier, balance, lifetime, the last 12 months and the way up."""
    customer, account, progress = await _account_ready(owner, session)

    ledger = list(
        (
            await session.execute(
                select(LoyaltyLedger)
                .where(LoyaltyLedger.loyalty_account_id == account.id)
                .order_by(LoyaltyLedger.created_at.desc())
                .limit(20)
            )
        ).scalars()
    )
    await session.commit()

    return {
        "id": str(account.id),
        "tier": account.tier,
        "points_balance": account.points_balance,
        "lifetime_points": account.lifetime_points,
        "points_last_12_months": progress["points_last_12_months"],
        "next_tier": progress["next_tier"],
        "next_tier_threshold": progress["next_tier_at"],
        "next_tier_at": progress["next_tier_at"],
        "points_to_next_tier": progress["points_to_next_tier"],
        "progress_pct": progress["progress_pct"],
        "tiers": [{"tier": t, "at": TIER_THRESHOLDS[t]} for t in TIER_ORDER],
        "benefits": benefits_for(account.tier),
        "tier_basis": "Points earned in the last 12 months, not since you joined.",
        "ledger": [_ledger_dict(row) for row in ledger],
    }


@router.get("/ledger")
async def get_ledger(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
    limit: int = 100,
) -> dict:
    """Every row behind the balance, so a number is never unexplained."""
    customer, account, _ = await _account_ready(owner, session)
    rows = list(
        (
            await session.execute(
                select(LoyaltyLedger)
                .where(LoyaltyLedger.loyalty_account_id == account.id)
                .order_by(LoyaltyLedger.created_at.desc())
                .limit(max(1, min(limit, 500)))
            )
        ).scalars()
    )
    await session.commit()
    return {
        "points_balance": account.points_balance,
        "lifetime_points": account.lifetime_points,
        "earned": sum(r.points for r in rows if r.points > 0),
        "spent": -sum(r.points for r in rows if r.points < 0),
        "count": len(rows),
        "entries": [_ledger_dict(r) for r in rows],
        "earn_rules": [
            {"event_type": code, "label": rule["label"], "points": rule["points"]}
            for code, rule in EARN_RULES.items()
        ],
    }


@router.get("/rewards")
async def get_rewards(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The catalogue, each entry saying whether this tier and balance reach it."""
    customer, account, _ = await _account_ready(owner, session)
    await seed_rewards(session, customer.tenant_id)
    rewards = list(
        (
            await session.execute(
                select(Reward)
                .where(Reward.tenant_id == customer.tenant_id, Reward.active.is_(True))
                .order_by(Reward.points_cost.asc())
            )
        ).scalars()
    )
    redemptions = list(
        (
            await session.execute(
                select(Redemption)
                .where(Redemption.customer_id == customer.id)
                .order_by(Redemption.created_at.desc())
                .limit(20)
            )
        ).scalars()
    )
    balance = int(account.points_balance or 0)
    await session.commit()

    out = []
    for r in rewards:
        tier_ok = tier_rank(account.tier) >= tier_rank(r.min_tier)
        points_ok = balance >= int(r.points_cost)
        if not tier_ok:
            blocked = f"Opens at {r.min_tier}."
        elif not points_ok:
            blocked = f"{int(r.points_cost) - balance} points short."
        else:
            blocked = None
        out.append(
            {
                "id": str(r.id),
                "code": r.code,
                "title": r.title,
                "description": r.description,
                "points_cost": int(r.points_cost),
                "category": r.category,
                "min_tier": r.min_tier,
                "affordable": tier_ok and points_ok,
                "tier_ok": tier_ok,
                "points_short": max(int(r.points_cost) - balance, 0),
                "blocked_reason": blocked,
            }
        )

    return {
        "tier": account.tier,
        "points_balance": balance,
        "rewards": out,
        "redemptions": [
            {
                "id": str(x.id),
                "reward_id": str(x.reward_id),
                "points_spent": x.points_spent,
                "status": x.status,
                "voucher_code": x.voucher_code,
                "applied_appointment_id": (
                    str(x.applied_appointment_id) if x.applied_appointment_id else None
                ),
                "created_at": x.created_at.isoformat() if x.created_at else None,
            }
            for x in redemptions
        ],
    }


@router.post("/rewards/{reward_id}/redeem")
async def post_redeem(
    reward_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Spend points. Refused on tier or balance; otherwise a voucher comes back."""
    customer, account, _ = await _account_ready(owner, session)
    await seed_rewards(session, customer.tenant_id)
    today = await clock_today(session, customer.tenant_id)
    try:
        redemption = await redeem(
            session, customer=customer, reward_id=reward_id, today=today
        )
    except RedeemError as exc:
        await session.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    reward = (
        await session.execute(select(Reward).where(Reward.id == redemption.reward_id))
    ).scalar_one()
    account = (
        await session.execute(
            select(LoyaltyAccount).where(LoyaltyAccount.customer_id == customer.id)
        )
    ).scalar_one()
    out = {
        "id": str(redemption.id),
        "reward_id": str(reward.id),
        "reward_title": reward.title,
        "points_spent": redemption.points_spent,
        "status": redemption.status,
        "voucher_code": redemption.voucher_code,
        "applied_appointment_id": (
            str(redemption.applied_appointment_id)
            if redemption.applied_appointment_id
            else None
        ),
        "points_balance": account.points_balance,
        "tier": account.tier,
        "message": (
            f"Show {redemption.voucher_code} at the store."
            if redemption.applied_appointment_id is None
            else f"{redemption.voucher_code} is attached to your next visit."
        ),
    }
    await session.commit()
    return out


@router.get("/benefits")
async def get_benefits(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """What this tier earns at a booking — the lines a confirmation should show."""
    customer, account, progress = await _account_ready(owner, session)
    await session.commit()
    return {
        "tier": account.tier,
        "benefits": benefits_for(account.tier),
        "all_tiers": [
            {"tier": t, "at": TIER_THRESHOLDS[t], "benefits": benefits_for(t)}
            for t in TIER_ORDER
        ],
        "next_tier": progress["next_tier"],
        "points_to_next_tier": progress["points_to_next_tier"],
        "applies_to": "Every service booking you make from the app.",
    }
