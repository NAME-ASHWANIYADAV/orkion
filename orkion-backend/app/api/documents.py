"""Documents API — Digital Glovebox for owners."""
from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from typing import Annotated

import aiofiles
import pathlib
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.deps import get_current_owner, get_current_staff
from app.db.session import get_session
from app.models.document import Document, DocType
from app.models.owner import Customer, OwnerAccount
from app.models.vehicle import Vehicle

router = APIRouter(prefix="/api/v1/documents", tags=["documents"])


class DocumentOut(BaseModel):
    id: uuid.UUID
    doc_type: str
    file_name: str | None
    expiry_date: str | None
    is_expired: bool
    days_to_expiry: int | None
    file_url: str | None

    model_config = {"from_attributes": True}


def _doc_to_out(doc: Document) -> dict:
    today = date.today()
    expiry = doc.expires_at
    is_expired = bool(expiry and expiry < today)
    days = (expiry - today).days if expiry else None
    file_url = f"/files/{doc.file_path}" if doc.file_path else None
    return {
        "id": str(doc.id),
        "doc_type": doc.doc_type.value if hasattr(doc.doc_type, "value") else doc.doc_type,
        "file_name": doc.original_filename,
        "expiry_date": str(expiry) if expiry else None,
        "is_expired": is_expired,
        "days_to_expiry": days,
        "file_url": file_url,
    }


async def _owner_customer(owner: OwnerAccount, session: AsyncSession) -> Customer | None:
    result = await session.execute(
        select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
    )
    return result.scalar_one_or_none()


@router.get("/my")
async def list_my_documents(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> list[dict]:
    customer = await _owner_customer(owner, session)
    if not customer:
        return []

    result = await session.execute(
        select(Document)
        .where(Document.customer_id == customer.id)
        .order_by(Document.expires_at.asc().nullslast())
    )
    docs = result.scalars().all()
    return [_doc_to_out(d) for d in docs]


@router.get("/vehicle/{vehicle_id}")
async def list_vehicle_documents(
    vehicle_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> list[dict]:
    customer = await _owner_customer(owner, session)
    if not customer:
        return []

    result = await session.execute(
        select(Document)
        .where(Document.vehicle_id == vehicle_id, Document.customer_id == customer.id)
        .order_by(Document.expires_at.asc().nullslast())
    )
    docs = result.scalars().all()
    return [_doc_to_out(d) for d in docs]


@router.post("/vehicle/{vehicle_id}/upload", status_code=201)
async def upload_document(
    vehicle_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
    file: UploadFile = File(...),
    doc_type: str = Form("other"),
    expiry_date: str | None = Form(None),
) -> dict:
    customer = await _owner_customer(owner, session)
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")

    # Verify vehicle belongs to this customer
    vehicle = await session.execute(
        select(Vehicle).where(Vehicle.id == vehicle_id, Vehicle.customer_id == customer.id)
    )
    if not vehicle.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Vehicle not found")

    # Save file
    upload_dir = pathlib.Path(settings.UPLOAD_DIR) / "documents" / str(customer.id)
    upload_dir.mkdir(parents=True, exist_ok=True)
    file_id = uuid.uuid4()
    suffix = pathlib.Path(file.filename or "doc.pdf").suffix
    file_path = upload_dir / f"{file_id}{suffix}"

    contents = await file.read()
    async with aiofiles.open(file_path, "wb") as f:
        await f.write(contents)

    relative_path = f"documents/{customer.id}/{file_id}{suffix}"

    # Parse expiry
    expiry = None
    if expiry_date:
        try:
            expiry = date.fromisoformat(expiry_date)
        except ValueError:
            pass

    # Save document record
    doc_type_enum = DocType(doc_type) if doc_type in DocType._value2member_map_ else DocType.other
    doc = Document(
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        vehicle_id=vehicle_id,
        doc_type=doc_type_enum,
        file_path=relative_path,
        original_filename=file.filename,
        expires_at=expiry,
        created_at=datetime.now(timezone.utc),
        updated_at=datetime.now(timezone.utc),
    )
    session.add(doc)
    await session.commit()
    await session.refresh(doc)
    return _doc_to_out(doc)


@router.delete("/{document_id}", status_code=200)
async def delete_document(
    document_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    customer = await _owner_customer(owner, session)
    if not customer:
        raise HTTPException(status_code=404, detail="Not found")

    doc = await session.get(Document, document_id)
    if not doc or doc.customer_id != customer.id:
        raise HTTPException(status_code=404, detail="Not found")

    await session.delete(doc)
    await session.commit()
    return {"deleted": True}
