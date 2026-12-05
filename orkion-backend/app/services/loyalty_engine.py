"""Loyalty: points that are traceable, a tier that means something, rewards.

The audit's finding was blunt: an owner with a real workshop visit on
28 Jul 2026 saw 0 points. The visit had closed, the ledger was empty, and
nothing ever walked the history. `backfill_from_history` is that walk, and the
API calls it every time the account is read, so the seeded demo history shows
up without anyone running a script.

Three rules hold this together:

* every source event writes exactly ONE ledger row, keyed by an idempotency
  key built from the event's own id, so a replay is a no-op and not an error;
* the ledger is the truth — the account's balance is a running total of rows,
  and every number the owner sees can be traced to a row with a date on it;
* the tier comes from points earned in the LAST 12 MONTHS, not lifetime, so a
  tier is something you keep up rather than something you once reached.
"""
from __future__ import annotations

import secrets
import uuid
from datetime import date, datetime, time, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai import LoyaltyAccount, LoyaltyLedger
from app.models.engine import Redemption, Reward
from app.models.owner import Customer
from app.models.service import (
    Appointment,
    AppointmentStatus,
    RepairOrder,
    RepairOrderStatus,
    WorkshopSlot,
)
from app.models.vehicle import Vehicle
from app.services.clock import now as clock_now
from app.services.clock import today as clock_today

# ── earning ───────────────────────────────────────────────────────────────────

# The spec's earning events. `points` is the default award; a caller may pass a
# different number (a purchase scales with spend), but the event_type stays one
# of these so the ledger reads consistently.
EARN_RULES: dict[str, dict] = {
    "ro.closed": {
        "points": 200,
        "label": "Service visit completed",
        "description": "Points for an on-time service visit.",
    },
    "work.accepted": {
        "points": 150,
        "label": "Recommended work approved",
        "description": "Points for approving work the workshop recommended.",
    },
    "review.left": {
        "points": 100,
        "label": "Review left",
        "description": "Points for leaving a review after a visit.",
    },
    "referral.completed": {
        "points": 500,
        "label": "Friend referred",
        "description": "Points for a referral who bought or serviced with us.",
    },
    "document.uploaded": {
        "points": 25,
        "label": "Document uploaded",
        "description": "Points for keeping your paperwork in the app.",
    },
    "purchase": {
        "points": 250,
        "label": "Purchase",
        "description": "Points for an accessory or parts purchase.",
        # One point per 100 spent, when the caller passes an amount.
        "per_currency_unit": 0.01,
    },
}

# Spend events are negative and never add to lifetime points.
SPEND_EVENT = "reward.redeemed"

# ── tiers ─────────────────────────────────────────────────────────────────────

TIER_ORDER: list[str] = ["bronze", "silver", "gold", "platinum"]
TIER_THRESHOLDS: dict[str, int] = {
    "bronze": 0,
    "silver": 1000,
    "gold": 3000,
    "platinum": 7500,
}

TIER_BENEFITS: dict[str, list[str]] = {
    "bronze": [
        "Free exterior wash with every service visit",
        "Service reminders and a digital service book",
    ],
    "silver": [
        "Free exterior wash with every service visit",
        "5% off labour on paid service",
        "Priority booking on a full workshop day",
    ],
    "gold": [
        "Free exterior wash and interior vacuum with every visit",
        "10% off labour on paid service",
        "Free pickup and drop within the city",
        "Priority booking and a named advisor",
    ],
    "platinum": [
        "Free exterior wash and interior vacuum with every visit",
        "15% off labour on paid service",
        "Free pickup and drop within the city",
        "Courtesy car on a job over a day, subject to availability",
        "A named advisor and a direct line",
    ],
}

TIER_WINDOW_DAYS = 365


class RedeemError(Exception):
    """A redemption the rules refuse. The API turns this into a 400."""


# ── account ───────────────────────────────────────────────────────────────────


async def get_or_create_account(
    db: AsyncSession, *, customer_id: uuid.UUID, tenant_id: uuid.UUID
) -> LoyaltyAccount:
    account = (
        await db.execute(
            select(LoyaltyAccount).where(LoyaltyAccount.customer_id == customer_id)
        )
    ).scalar_one_or_none()
    if account is not None:
        return account
    account = LoyaltyAccount(
        tenant_id=tenant_id,
        customer_id=customer_id,
        tier="bronze",
        points_balance=0,
        lifetime_points=0,
    )
    db.add(account)
    await db.flush()
    return account


# ── awarding ──────────────────────────────────────────────────────────────────


async def award(
    db: AsyncSession,
    *,
    customer_id: uuid.UUID,
    tenant_id: uuid.UUID,
    event_type: str,
    points: int,
    description: str | None,
    idempotency_key: str,
    occurred_at: datetime | None = None,
) -> LoyaltyLedger | None:
    """One ledger row per source event. A repeat key is a no-op, never an error.

    `occurred_at` lets a backfill date a row by the visit it came from instead
    of by the moment the backfill ran — which is what makes "points earned in
    the last 12 months" mean anything.
    """
    account = await get_or_create_account(
        db, customer_id=customer_id, tenant_id=tenant_id
    )

    already = (
        await db.execute(
            select(LoyaltyLedger).where(LoyaltyLedger.idempotency_key == idempotency_key)
        )
    ).scalar_one_or_none()
    if already is not None:
        return None

    stamp = occurred_at or await clock_now(db, tenant_id)
    row = LoyaltyLedger(
        loyalty_account_id=account.id,
        event_type=event_type,
        points=points,
        description=description,
        idempotency_key=idempotency_key,
        created_at=stamp,
    )
    db.add(row)
    try:
        # A savepoint, so losing a race on the unique key does not poison the
        # whole request's transaction.
        async with db.begin_nested():
            await db.flush()
    except IntegrityError:
        # Someone else wrote the same source event first. That is the no-op the
        # spec asks for, not an error — drop our row and leave theirs standing.
        if row in db:
            db.expunge(row)
        return None

    account.points_balance = int(account.points_balance or 0) + int(points)
    if points > 0:
        account.lifetime_points = int(account.lifetime_points or 0) + int(points)
    await db.flush()
    return row


def points_for(event_type: str, *, amount: float | None = None) -> int:
    """The default award for an event, scaled by spend where that applies."""
    rule = EARN_RULES.get(event_type)
    if rule is None:
        return 0
    rate = rule.get("per_currency_unit")
    if rate and amount:
        return max(int(round(float(amount) * float(rate))), rule["points"] // 10)
    return int(rule["points"])


# ── the fix for "0 points after a visit" ──────────────────────────────────────


async def backfill_from_history(db: AsyncSession, *, customer_id: uuid.UUID) -> int:
    """Award points for every closed repair order this owner already has.

    Idempotent on `ro.closed:<ro_id>`, so calling it on every account read costs
    one query and awards nothing twice. Each row is dated by the visit's close
    date, not by now, so a visit on 28 Jul 2026 lands in July 2026.
    """
    customer = (
        await db.execute(select(Customer).where(Customer.id == customer_id))
    ).scalar_one_or_none()
    if customer is None:
        return 0

    orders = list(
        (
            await db.execute(
                select(RepairOrder)
                .join(Vehicle, Vehicle.id == RepairOrder.vehicle_id)
                .where(
                    Vehicle.customer_id == customer_id,
                    RepairOrder.status == RepairOrderStatus.closed,
                )
                .order_by(RepairOrder.close_date.asc().nullslast())
            )
        ).scalars()
    )

    awarded = 0
    for ro in orders:
        when = ro.close_date or ro.open_date
        occurred_at = (
            datetime.combine(when, time(10, 0), tzinfo=timezone.utc) if when else None
        )
        label = when.isoformat() if when else "an earlier date"
        row = await award(
            db,
            customer_id=customer_id,
            tenant_id=customer.tenant_id,
            event_type="ro.closed",
            points=points_for("ro.closed"),
            description=f"Service visit {ro.ro_number} on {label}",
            idempotency_key=f"ro.closed:{ro.id}",
            occurred_at=occurred_at,
        )
        if row is not None:
            awarded += 1
    return awarded


# ── tiers ─────────────────────────────────────────────────────────────────────


async def tier_for(lifetime_points_last_12_months: int) -> str:
    """The tier a number of points earned in the last 12 months buys."""
    points = int(lifetime_points_last_12_months or 0)
    tier = "bronze"
    for name in TIER_ORDER:
        if points >= TIER_THRESHOLDS[name]:
            tier = name
    return tier


def next_tier_of(tier: str) -> str | None:
    idx = TIER_ORDER.index(tier) if tier in TIER_ORDER else 0
    return TIER_ORDER[idx + 1] if idx + 1 < len(TIER_ORDER) else None


async def points_last_12_months(
    db: AsyncSession, *, account: LoyaltyAccount, as_of: date | None = None
) -> int:
    day = as_of or await clock_today(db, account.tenant_id)
    since = datetime.combine(
        day - timedelta(days=TIER_WINDOW_DAYS), time(0, 0), tzinfo=timezone.utc
    )
    total = (
        await db.execute(
            select(func.coalesce(func.sum(LoyaltyLedger.points), 0)).where(
                LoyaltyLedger.loyalty_account_id == account.id,
                LoyaltyLedger.points > 0,
                LoyaltyLedger.created_at >= since,
            )
        )
    ).scalar()
    return int(total or 0)


async def recompute_tier(db: AsyncSession, customer_id: uuid.UUID) -> dict:
    """Set the tier from the last 12 months and describe the way to the next one."""
    account = (
        await db.execute(
            select(LoyaltyAccount).where(LoyaltyAccount.customer_id == customer_id)
        )
    ).scalar_one_or_none()
    if account is None:
        return {
            "tier": "bronze",
            "points_last_12_months": 0,
            "next_tier": "silver",
            "next_tier_at": TIER_THRESHOLDS["silver"],
            "points_to_next_tier": TIER_THRESHOLDS["silver"],
            "progress_pct": 0,
        }

    earned = await points_last_12_months(db, account=account)
    tier = await tier_for(earned)
    if account.tier != tier:
        account.tier = tier
        await db.flush()

    nxt = next_tier_of(tier)
    floor = TIER_THRESHOLDS[tier]
    if nxt is None:
        return {
            "tier": tier,
            "points_last_12_months": earned,
            "next_tier": None,
            "next_tier_at": None,
            "points_to_next_tier": 0,
            "progress_pct": 100,
        }
    ceiling = TIER_THRESHOLDS[nxt]
    span = max(ceiling - floor, 1)
    return {
        "tier": tier,
        "points_last_12_months": earned,
        "next_tier": nxt,
        "next_tier_at": ceiling,
        "points_to_next_tier": max(ceiling - earned, 0),
        "progress_pct": min(int(round((earned - floor) / span * 100)), 100),
    }


def benefits_for(tier: str) -> list[str]:
    return list(TIER_BENEFITS.get(tier, TIER_BENEFITS["bronze"]))


# ── rewards catalogue ─────────────────────────────────────────────────────────

SEED_REWARDS: list[dict] = [
    {
        "code": "wash_free",
        "title": "Free exterior wash",
        "description": "A full exterior wash at your service store, on us.",
        "points_cost": 500,
        "category": "service",
        "min_tier": "bronze",
    },
    {
        "code": "labour_10_off",
        "title": "10% off labour",
        "description": "Ten per cent off the labour line on your next paid service.",
        "points_cost": 1200,
        "category": "service",
        "min_tier": "bronze",
    },
    {
        "code": "wheel_alignment_free",
        "title": "Free wheel alignment",
        "description": "A four-wheel alignment and balance, free.",
        "points_cost": 2000,
        "category": "service",
        "min_tier": "silver",
    },
    {
        "code": "cabin_filter_free",
        "title": "Cabin filter fitted free",
        "description": "A genuine cabin air filter, part and fitting included.",
        "points_cost": 2500,
        "category": "parts",
        "min_tier": "silver",
    },
    {
        "code": "warranty_month",
        "title": "One extra month of extended warranty",
        "description": "Adds a month to your extended warranty cover.",
        "points_cost": 5000,
        "category": "warranty",
        "min_tier": "gold",
    },
]


async def seed_rewards(db: AsyncSession, tenant_id: uuid.UUID) -> list[Reward]:
    """The catalogue the audit found missing. Idempotent on `code`."""
    existing = {
        row.code: row
        for row in (
            await db.execute(select(Reward).where(Reward.tenant_id == tenant_id))
        ).scalars()
    }
    created: list[Reward] = []
    for spec in SEED_REWARDS:
        if spec["code"] in existing:
            continue
        row = Reward(
            tenant_id=tenant_id,
            code=spec["code"],
            title=spec["title"],
            description=spec["description"],
            points_cost=spec["points_cost"],
            category=spec["category"],
            min_tier=spec["min_tier"],
            active=True,
        )
        db.add(row)
        created.append(row)
    if created:
        await db.flush()
    return list(existing.values()) + created


def _voucher_code() -> str:
    """Short enough to read down a phone line, long enough not to collide."""
    alphabet = "ACDEFGHJKLMNPQRTUVWXY2346789"
    return "ORK-" + "".join(secrets.choice(alphabet) for _ in range(6))


def tier_rank(tier: str) -> int:
    return TIER_ORDER.index(tier) if tier in TIER_ORDER else 0


async def _next_appointment(
    db: AsyncSession, *, customer_id: uuid.UUID, today: date
) -> Appointment | None:
    return (
        await db.execute(
            select(Appointment)
            .join(WorkshopSlot, WorkshopSlot.id == Appointment.slot_id)
            .where(
                Appointment.customer_id == customer_id,
                Appointment.status.in_(
                    (AppointmentStatus.pending, AppointmentStatus.confirmed)
                ),
                WorkshopSlot.slot_date >= today,
            )
            .order_by(WorkshopSlot.slot_date.asc(), WorkshopSlot.slot_time.asc())
            .limit(1)
        )
    ).scalar_one_or_none()


async def redeem(
    db: AsyncSession, *, customer: Customer, reward_id: uuid.UUID, today: date
) -> Redemption:
    """Spend points for a reward: debit the ledger, issue a code, attach it.

    Refuses on balance or tier rather than going negative, and the debit goes
    through the same ledger as the earning, so the balance stays traceable.
    """
    reward = (
        await db.execute(
            select(Reward).where(
                Reward.id == reward_id, Reward.tenant_id == customer.tenant_id
            )
        )
    ).scalar_one_or_none()
    if reward is None:
        raise RedeemError("That reward is not in this dealer's catalogue.")
    if not reward.active:
        raise RedeemError("That reward is no longer available.")

    account = await get_or_create_account(
        db, customer_id=customer.id, tenant_id=customer.tenant_id
    )
    await recompute_tier(db, customer.id)

    if tier_rank(account.tier) < tier_rank(reward.min_tier):
        raise RedeemError(
            f"{reward.title} is a {reward.min_tier} reward, and you are {account.tier}."
        )
    balance = int(account.points_balance or 0)
    if balance < int(reward.points_cost):
        short = int(reward.points_cost) - balance
        raise RedeemError(
            f"{reward.title} costs {reward.points_cost} points and you have "
            f"{balance} — {short} short."
        )

    redemption = Redemption(
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        reward_id=reward.id,
        points_spent=int(reward.points_cost),
        status="issued",
        voucher_code=_voucher_code(),
    )
    db.add(redemption)
    await db.flush()

    await award(
        db,
        customer_id=customer.id,
        tenant_id=customer.tenant_id,
        event_type=SPEND_EVENT,
        points=-int(reward.points_cost),
        description=f"Redeemed: {reward.title} ({redemption.voucher_code})",
        idempotency_key=f"redeem:{redemption.id}",
    )

    appointment = await _next_appointment(db, customer_id=customer.id, today=today)
    if appointment is not None:
        benefits = list(appointment.benefits_json or [])
        benefits.append(
            {
                "type": "reward",
                "title": reward.title,
                "voucher_code": redemption.voucher_code,
                "points_spent": int(reward.points_cost),
                "source": "loyalty_redemption",
            }
        )
        appointment.benefits_json = benefits
        redemption.applied_appointment_id = appointment.id
        redemption.status = "attached"

    await recompute_tier(db, customer.id)
    await db.flush()
    return redemption
