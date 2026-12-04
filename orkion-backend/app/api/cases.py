"""Cases API — owner complaint submission and staff case management."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_owner, get_current_staff
from app.db.session import get_session
from app.models.ai import Case
from app.models.owner import Customer, OwnerAccount
from app.models.staff import StaffUser

router = APIRouter(prefix="/api/v1/cases", tags=["cases"])

VALID_STATUSES = {"open", "in_progress", "resolved", "closed"}


class CaseCreateRequest(BaseModel):
    title: str
    description: str | None = None
    priority: str = "normal"  # low, normal, high, urgent


class CaseUpdateRequest(BaseModel):
    status: str
    notes: str | None = None


def _case_to_dict(c: Case) -> dict:
    return {
        "id": str(c.id),
        "title": c.title,
        "description": c.description,
        "status": c.status,
        "priority": c.priority,
        "created_at": c.created_at.isoformat() if c.created_at else None,
        "updated_at": c.updated_at.isoformat() if c.updated_at else None,
    }


# ── Owner routes ───────────────────────────────────────────────────────────────

@router.post("/", status_code=201)
async def create_case(
    body: CaseCreateRequest,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    cust_result = await session.execute(
        select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
    )
    customer = cust_result.scalar_one_or_none()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer profile not found")

    case = Case(
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        title=body.title,
        description=body.description,
        status="open",
        priority=body.priority,
        created_at=datetime.now(timezone.utc),
        updated_at=datetime.now(timezone.utc),
    )
    session.add(case)
    await session.commit()
    await session.refresh(case)
    return _case_to_dict(case)


@router.get("/my")
async def list_my_cases(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> list[dict]:
    cust_result = await session.execute(
        select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
    )
    customer = cust_result.scalar_one_or_none()
    if not customer:
        return []

    result = await session.execute(
        select(Case)
        .where(Case.customer_id == customer.id)
        .order_by(Case.created_at.desc())
        .limit(20)
    )
    return [_case_to_dict(c) for c in result.scalars().all()]


# ── Staff routes ───────────────────────────────────────────────────────────────

@router.get("/staff")
async def list_staff_cases(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = None,
    limit: int = 50,
) -> list[dict]:
    q = select(Case).where(Case.tenant_id == staff.tenant_id)
    if status:
        q = q.where(Case.status == status)
    q = q.order_by(Case.created_at.desc()).limit(limit)
    result = await session.execute(q)
    return [_case_to_dict(c) for c in result.scalars().all()]


@router.patch("/staff/{case_id}")
async def update_case(
    case_id: uuid.UUID,
    body: CaseUpdateRequest,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    if body.status not in VALID_STATUSES:
        raise HTTPException(status_code=422, detail=f"Invalid status. Must be one of: {', '.join(VALID_STATUSES)}")

    case = await session.get(Case, case_id)
    if not case or case.tenant_id != staff.tenant_id:
        raise HTTPException(status_code=404, detail="Case not found")

    case.status = body.status
    if body.notes:
        case.description = (case.description or "") + f"\n\n[Staff note]: {body.notes}"
    if body.status == "resolved":
        case.resolved_at = datetime.now(timezone.utc)
    case.updated_at = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(case)
    return _case_to_dict(case)
