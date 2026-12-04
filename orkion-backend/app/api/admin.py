import hmac
import logging
import subprocess
import uuid
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.deps import get_current_staff, get_session
from app.models.events import Event
from app.models.staff import StaffRole, StaffUser

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])

_log = logging.getLogger(__name__)


class EventPayload(BaseModel):
    event_type: str
    payload: dict = {}
    idempotency_key: str | None = None


class EventResponse(BaseModel):
    id: uuid.UUID
    event_type: str
    idempotency_key: str
    created: bool  # False if duplicate


@router.post("/events", response_model=EventResponse)
async def inject_event(
    body: EventPayload,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    ikey = body.idempotency_key or f"{body.event_type}:{uuid.uuid4()}"

    existing = await db.execute(select(Event).where(Event.idempotency_key == ikey))
    if existing.scalar_one_or_none():
        ex = existing.scalar_one_or_none()
        # Re-fetch since scalar consumed it
        ex_result = await db.execute(select(Event).where(Event.idempotency_key == ikey))
        ex = ex_result.scalar_one_or_none()
        if ex:
            return EventResponse(id=ex.id, event_type=ex.event_type, idempotency_key=ikey, created=False)

    event = Event(
        tenant_id=staff.tenant_id,
        event_type=body.event_type,
        payload_json=body.payload,
        idempotency_key=ikey,
        created_at=datetime.now(timezone.utc),
    )
    db.add(event)
    await db.commit()
    await db.refresh(event)
    return EventResponse(id=event.id, event_type=event.event_type, idempotency_key=ikey, created=True)


@router.get("/demo-status")
async def demo_status(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    """Return counts of key tables for demo readiness check."""
    from app.models.owner import Customer
    from app.models.vehicle import Vehicle
    from app.models.events import Event
    from sqlalchemy import func

    cust_count = (await db.execute(
        select(func.count()).select_from(Customer).where(Customer.tenant_id == staff.tenant_id)
    )).scalar_one()
    veh_count = (await db.execute(
        select(func.count()).select_from(Vehicle).where(Vehicle.tenant_id == staff.tenant_id)
    )).scalar_one()
    event_count = (await db.execute(
        select(func.count()).select_from(Event).where(Event.tenant_id == staff.tenant_id)
    )).scalar_one()

    return {
        "tenant_id": str(staff.tenant_id),
        "customers": cust_count,
        "vehicles": veh_count,
        "events": event_count,
        "seed_enabled": settings.SEED_ENABLED,
    }


@router.post("/bootstrap-seed")
async def bootstrap_seed(
    x_bootstrap_token: Annotated[str | None, Header()] = None,
    db: Annotated[AsyncSession, Depends(get_session)] = None,
):
    """One-time seed when no staff users exist. Requires X-Bootstrap-Token header."""
    token = getattr(settings, "BOOTSTRAP_TOKEN", None)
    if not token or not x_bootstrap_token or not hmac.compare_digest(x_bootstrap_token, token):
        raise HTTPException(status_code=403, detail="Invalid or missing bootstrap token")
    count = (await db.execute(select(StaffUser))).scalars().all()
    if count:
        raise HTTPException(status_code=403, detail="Already seeded — use /seed with dealer_admin token")
    result = subprocess.run(
        ["python", "scripts/seed.py"],
        capture_output=True, text=True, cwd="/app",
    )
    _log.info("bootstrap-seed stdout: %s", result.stdout[-2000:])
    if result.returncode != 0:
        _log.error("bootstrap-seed stderr: %s", result.stderr[-500:])
    return {"status": "ok" if result.returncode == 0 else "error"}


@router.post("/seed")
async def trigger_seed(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
):
    if not settings.SEED_ENABLED:
        raise HTTPException(status_code=403, detail="Seeding disabled in this environment")
    if staff.role != StaffRole.dealer_admin:
        raise HTTPException(status_code=403, detail="Only dealer_admin can trigger seed")

    result = subprocess.run(
        ["python", "scripts/seed.py"],
        capture_output=True,
        text=True,
        cwd="/app",
    )
    return {
        "status": "ok" if result.returncode == 0 else "error",
        "stdout": result.stdout[-2000:],
        "stderr": result.stderr[-2000:],
    }
