import hashlib
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_session
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    verify_password,
)
from app.models.auth import RefreshToken
from app.models.owner import OwnerAccount
from app.models.staff import StaffUser
from app.schemas.auth import (
    OwnerLoginRequest,
    OwnerRegisterRequest,
    RefreshRequest,
    StaffLoginRequest,
    TokenResponse,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _make_token_pair(sub: str, token_type: str, **extra) -> dict:
    payload = {"sub": str(sub), "type": token_type, **extra}
    return {
        "access_token": create_access_token(payload),
        "refresh_token": create_refresh_token(payload),
        "token_type": "bearer",
    }


@router.post("/owner/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def owner_register(
    body: OwnerRegisterRequest,
    db: Annotated[AsyncSession, Depends(get_session)],
):
    existing = await db.execute(select(OwnerAccount).where(OwnerAccount.email == body.email))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Email already registered")

    owner = OwnerAccount(
        email=body.email,
        hashed_password=hash_password(body.password),
        full_name=body.full_name,
        phone=body.phone,
    )
    db.add(owner)
    await db.flush()
    tokens = _make_token_pair(owner.id, "owner")
    await db.commit()
    return tokens


@router.post("/owner/login", response_model=TokenResponse)
async def owner_login(
    body: OwnerLoginRequest,
    db: Annotated[AsyncSession, Depends(get_session)],
):
    result = await db.execute(select(OwnerAccount).where(OwnerAccount.email == body.email))
    owner = result.scalar_one_or_none()
    if not owner or not verify_password(body.password, owner.hashed_password):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    return _make_token_pair(owner.id, "owner")


@router.post("/owner/refresh", response_model=TokenResponse)
async def owner_refresh(body: RefreshRequest):
    try:
        payload = decode_token(body.refresh_token)
        if payload.get("token_type") != "refresh" or payload.get("type") != "owner":
            raise ValueError
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid refresh token")
    return _make_token_pair(payload["sub"], "owner")


@router.post("/staff/login", response_model=TokenResponse)
async def staff_login(
    body: StaffLoginRequest,
    db: Annotated[AsyncSession, Depends(get_session)],
):
    result = await db.execute(select(StaffUser).where(StaffUser.email == body.email))
    staff = result.scalar_one_or_none()
    if not staff or not verify_password(body.password, staff.hashed_password):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    return _make_token_pair(
        staff.id,
        "staff",
        role=staff.role.value,
        tenant_id=str(staff.tenant_id),
        store_id=str(staff.store_id),
    )


@router.post("/staff/refresh", response_model=TokenResponse)
async def staff_refresh(body: RefreshRequest):
    try:
        payload = decode_token(body.refresh_token)
        if payload.get("token_type") != "refresh" or payload.get("type") != "staff":
            raise ValueError
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid refresh token")
    return _make_token_pair(
        payload["sub"],
        "staff",
        role=payload.get("role"),
        tenant_id=payload.get("tenant_id"),
        store_id=payload.get("store_id"),
    )
