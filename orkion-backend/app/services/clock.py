"""The one clock every feature reads.

The ideation spec's demo runs on a movable clock: a judge jumps three weeks
forward and the monsoon check, the service reminder and the warranty stage all
move with it. Nothing in the app may call `date.today()` directly, or screens
would disagree with each other the moment the clock is nudged.

The offset lives in `tenant_settings` under the key `demo_clock`, as
`{"offset_days": 21}`. With no row, the offset is zero and this is just the
real date.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.engine import TenantSetting

CLOCK_KEY = "demo_clock"

# Offsets are cached per tenant for the life of the process. The demo panel
# clears this when it moves the clock, so a judge sees the jump at once.
_cache: dict[str, int] = {}


def _key(tenant_id: uuid.UUID | None) -> str:
    return str(tenant_id) if tenant_id else "_global"


def clear_cache(tenant_id: uuid.UUID | None = None) -> None:
    if tenant_id is None:
        _cache.clear()
    else:
        _cache.pop(_key(tenant_id), None)


async def offset_days(db: AsyncSession, tenant_id: uuid.UUID | None) -> int:
    if tenant_id is None:
        return 0
    cached = _cache.get(_key(tenant_id))
    if cached is not None:
        return cached
    row = (
        await db.execute(
            select(TenantSetting).where(
                TenantSetting.tenant_id == tenant_id, TenantSetting.key == CLOCK_KEY
            )
        )
    ).scalar_one_or_none()
    value = int((row.value_json or {}).get("offset_days", 0)) if row else 0
    _cache[_key(tenant_id)] = value
    return value


async def set_offset(db: AsyncSession, tenant_id: uuid.UUID, days: int) -> int:
    row = (
        await db.execute(
            select(TenantSetting).where(
                TenantSetting.tenant_id == tenant_id, TenantSetting.key == CLOCK_KEY
            )
        )
    ).scalar_one_or_none()
    if row is None:
        row = TenantSetting(tenant_id=tenant_id, key=CLOCK_KEY, value_json={"offset_days": days})
        db.add(row)
    else:
        row.value_json = {"offset_days": days}
    await db.flush()
    clear_cache(tenant_id)
    return days


async def today(db: AsyncSession, tenant_id: uuid.UUID | None = None) -> date:
    """The date the whole app agrees it is."""
    return real_today() + timedelta(days=await offset_days(db, tenant_id))


async def now(db: AsyncSession, tenant_id: uuid.UUID | None = None) -> datetime:
    return real_now() + timedelta(days=await offset_days(db, tenant_id))


def real_today() -> date:
    return datetime.now(timezone.utc).date()


def real_now() -> datetime:
    return datetime.now(timezone.utc)
