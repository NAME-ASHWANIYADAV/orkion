import hashlib
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.staff import LANDING_BY_ROLE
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
from app.models.store import Store
from app.models.tenant import Tenant
from app.schemas.auth import (
    OwnerLoginRequest,
    OwnerRegisterRequest,
    RefreshRequest,
    StaffLoginRequest,
    TokenResponse,
)

router = APIRouter(prefix="/auth", tags=["auth"])


class StaffTokenResponse(TokenResponse):
    """A staff token, plus who the holder is.

    The audit found the console never showing the signed-in name or role, and
    every staff member landing on the same three tabs. The claims below travel
    in the JWT so the API can scope a query without a round trip, and the same
    values come back in the body so the app can draw the header and pick a
    landing page before it calls anything.
    """

    staff_id: str
    full_name: str
    email: str
    role: str
    store_id: str
    store_name: str | None = None
    tenant_id: str
    dealer_group: str | None = None
    landing: str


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


def _staff_claims(staff: StaffUser) -> dict:
    """The role, store and dealer group, carried in the token itself."""
    return {
        "role": staff.role.value if hasattr(staff.role, "value") else str(staff.role),
        "store_id": str(staff.store_id),
        "tenant_id": str(staff.tenant_id),
        "full_name": staff.full_name,
    }


@router.post("/staff/login", response_model=StaffTokenResponse)
async def staff_login(
    body: StaffLoginRequest,
    db: Annotated[AsyncSession, Depends(get_session)],
):
    result = await db.execute(select(StaffUser).where(StaffUser.email == body.email))
    staff = result.scalar_one_or_none()
    if not staff or not verify_password(body.password, staff.hashed_password):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    if not staff.is_active:
        raise HTTPException(status_code=403, detail="This account is no longer active")

    claims = _staff_claims(staff)
    store = await db.get(Store, staff.store_id)
    tenant = await db.get(Tenant, staff.tenant_id)
    return {
        **_make_token_pair(staff.id, "staff", **claims),
        "staff_id": str(staff.id),
        "full_name": staff.full_name,
        "email": staff.email,
        "role": claims["role"],
        "store_id": claims["store_id"],
        "store_name": store.name if store else None,
        "tenant_id": claims["tenant_id"],
        "dealer_group": tenant.name if tenant else None,
        "landing": LANDING_BY_ROLE.get(claims["role"], "customers"),
    }


@router.post("/staff/refresh", response_model=StaffTokenResponse)
async def staff_refresh(
    body: RefreshRequest,
    db: Annotated[AsyncSession, Depends(get_session)],
):
    try:
        payload = decode_token(body.refresh_token)
        if payload.get("token_type") != "refresh" or payload.get("type") != "staff":
            raise ValueError
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid refresh token")

    # Read the claims back off the row rather than the old token: a person who
    # has moved store or changed role gets the scope they have now, not the one
    # they had when they first signed in.
    staff = (
        await db.execute(select(StaffUser).where(StaffUser.id == payload["sub"]))
    ).scalar_one_or_none()
    if not staff or not staff.is_active:
        raise HTTPException(status_code=401, detail="Invalid refresh token")

    claims = _staff_claims(staff)
    store = await db.get(Store, staff.store_id)
    tenant = await db.get(Tenant, staff.tenant_id)
    return {
        **_make_token_pair(staff.id, "staff", **claims),
        "staff_id": str(staff.id),
        "full_name": staff.full_name,
        "email": staff.email,
        "role": claims["role"],
        "store_id": claims["store_id"],
        "store_name": store.name if store else None,
        "tenant_id": claims["tenant_id"],
        "dealer_group": tenant.name if tenant else None,
        "landing": LANDING_BY_ROLE.get(claims["role"], "customers"),
    }
