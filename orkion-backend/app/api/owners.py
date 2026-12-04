from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_owner, get_session
from app.models.owner import OwnerAccount
from app.schemas.owner import OwnerProfile

router = APIRouter(prefix="/api/v1/owners", tags=["owners"])


@router.get("/me", response_model=OwnerProfile)
async def get_my_profile(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
):
    return owner
