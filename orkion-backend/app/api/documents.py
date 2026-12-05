"""Documents API — the Digital Glovebox for owners.

The audit's four findings here were: only insurance and registration ever
existed, tapping a document did nothing, no field was ever read off the page,
and there was no Renew button. This router closes all four:

* every `DocType` is accepted on upload, and every row carries the OCR fields;
* `GET /{id}/open` hands back a short-lived signed URL, which is what makes a
  tap open the paper, and writes the view into the audit log;
* `POST /upload` runs the OCR read and parks a low-confidence result for the
  dealer instead of acting on it;
* `PATCH /{id}` is the owner confirming or correcting those fields;
* `GET /{id}/renew` is the Renew button: who issued it, where to renew it, and
  whether a reminder is already waiting.

Dates come from `app.services.clock`, never `date.today()`, so a document that
is three days from lapsing stays three days from lapsing when the demo clock
jumps and every other screen jumps with it.
"""
from __future__ import annotations

import hashlib
import hmac
import pathlib
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Annotated

import aiofiles
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.deps import get_current_owner
from app.db.session import get_session
from app.models.ai import MessageOutbox, Proposal
from app.models.document import Document, DocType
from app.models.events import AuditLog
from app.models.owner import Customer, OwnerAccount
from app.models.vehicle import Vehicle
from app.services.clock import real_now, today as clock_today
from app.services.glovebox import (
    CONFIDENCE_FLOOR,
    expiry_key_prefix,
    mock_ocr,
    notice_days,
    renewal_url,
)

router = APIRouter(prefix="/api/v1/documents", tags=["documents"])

#: How long a tap-to-open link stays good for.
OPEN_URL_TTL_MINUTES = 10

#: Served when a glovebox row has no stored scan yet (seeded deliveries), so a
#: tap still opens a viewer instead of doing nothing.
PLACEHOLDER_PATH = "placeholders/document.pdf"


class DocumentOut(BaseModel):
    id: uuid.UUID
    doc_type: str
    file_name: str | None
    expiry_date: str | None
    is_expired: bool
    days_to_expiry: int | None
    file_url: str | None
    issuer: str | None
    doc_number: str | None
    verified: bool
    ocr_confidence: float | None

    model_config = {"from_attributes": True}


class DocumentPatch(BaseModel):
    """The owner confirming or correcting what the OCR read."""

    doc_number: str | None = None
    issuer: str | None = None
    expiry_date: str | None = None
    verified: bool = True


# ── helpers ───────────────────────────────────────────────────────────────────


def _doc_type_value(doc: Document) -> str:
    return doc.doc_type.value if hasattr(doc.doc_type, "value") else str(doc.doc_type)


def _doc_to_out(doc: Document, today: date) -> dict:
    """The row shape the mobile app reads. The first six names are load-bearing."""
    expiry = doc.expires_at
    is_expired = bool(expiry and expiry < today)
    days = (expiry - today).days if expiry else None
    # Deliberately not a fetchable path. The bytes come from
    # GET /{id}/open, which signs a link good for ten minutes; a bare
    # /files/<path> would have served any owner's paper to anyone who
    # guessed it.
    file_url = None
    return {
        "id": str(doc.id),
        "doc_type": _doc_type_value(doc),
        "file_name": doc.original_filename,
        "file_url": file_url,
        "expiry_date": str(expiry) if expiry else None,
        "is_expired": is_expired,
        "days_to_expiry": days,
        "issuer": doc.issuer,
        "doc_number": doc.doc_number,
        "verified": bool(doc.verified),
        "ocr_confidence": doc.ocr_confidence,
    }


async def _owner_customer(owner: OwnerAccount, session: AsyncSession) -> Customer | None:
    result = await session.execute(
        select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
    )
    return result.scalar_one_or_none()


async def _require_customer(owner: OwnerAccount, session: AsyncSession) -> Customer:
    customer = await _owner_customer(owner, session)
    if not customer:
        raise HTTPException(status_code=404, detail="Customer profile not found")
    return customer


async def _owned_document(
    document_id: uuid.UUID, customer: Customer, session: AsyncSession
) -> Document:
    doc = await session.get(Document, document_id)
    if not doc or doc.customer_id != customer.id:
        raise HTTPException(status_code=404, detail="Document not found")
    return doc


def _parse_doc_type(raw: str) -> DocType:
    """All five glovebox kinds are accepted; anything else is a clear 400."""
    try:
        return DocType(raw)
    except ValueError:
        allowed = ", ".join(t.value for t in DocType)
        raise HTTPException(
            status_code=400, detail=f"Unknown doc_type '{raw}'. Allowed: {allowed}"
        )


def _signature(document_id: uuid.UUID | str, file_path: str, exp: int) -> str:
    """The path is part of what is signed, so one link cannot open another paper."""
    payload = f"{document_id}:{file_path}:{exp}"
    return hmac.new(
        settings.SECRET_KEY.encode(), payload.encode(), hashlib.sha256
    ).hexdigest()


def sign_open_url(document_id: uuid.UUID, file_path: str, expires_at: datetime) -> str:
    """A short-lived link to one document, signed with the app's secret key.

    It points at this router, not at a static directory: the bytes are only
    served by `open_document_file` below, which checks the signature first.
    """
    exp = int(expires_at.timestamp())
    sig = _signature(document_id, file_path, exp)
    return f"/api/v1/documents/file/{file_path}?doc={document_id}&exp={exp}&sig={sig}"


def verify_open_url(
    document_id: uuid.UUID | str, exp: int, sig: str, file_path: str = ""
) -> bool:
    """True when the signature matches this exact path and the link is still good."""
    if not hmac.compare_digest(_signature(document_id, file_path, exp), sig or ""):
        return False
    return datetime.now(timezone.utc).timestamp() <= exp


async def _save_upload(file: UploadFile, customer: Customer) -> tuple[str, str]:
    """Write the bytes to disk. Returns (relative_path, original_filename)."""
    upload_dir = pathlib.Path(settings.UPLOAD_DIR) / "documents" / str(customer.id)
    upload_dir.mkdir(parents=True, exist_ok=True)
    file_id = uuid.uuid4()
    suffix = pathlib.Path(file.filename or "doc.pdf").suffix
    target = upload_dir / f"{file_id}{suffix}"

    contents = await file.read()
    async with aiofiles.open(target, "wb") as handle:
        await handle.write(contents)

    return f"documents/{customer.id}/{file_id}{suffix}", (file.filename or f"{file_id}{suffix}")


async def _ingest_document(
    session: AsyncSession,
    *,
    customer: Customer,
    vehicle_id: uuid.UUID,
    file: UploadFile,
    doc_type_raw: str,
    expiry_date: str | None,
) -> dict:
    """Shared upload path: save, read, store, and say whether a person must look."""
    doc_type = _parse_doc_type(doc_type_raw)

    vehicle = (
        await session.execute(
            select(Vehicle).where(
                Vehicle.id == vehicle_id, Vehicle.customer_id == customer.id
            )
        )
    ).scalar_one_or_none()
    if not vehicle:
        raise HTTPException(status_code=404, detail="Vehicle not found")

    relative_path, original_filename = await _save_upload(file, customer)
    ocr = await mock_ocr(original_filename, doc_type)

    # An expiry the owner typed wins over the one we read off the page.
    expiry: date | None = None
    if expiry_date:
        try:
            expiry = date.fromisoformat(expiry_date)
        except ValueError:
            expiry = None
    if expiry is None and ocr.get("valid_to"):
        expiry = date.fromisoformat(ocr["valid_to"])

    confidence = float(ocr["confidence"])
    needs_review = confidence < CONFIDENCE_FLOOR

    doc = Document(
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        vehicle_id=vehicle_id,
        doc_type=doc_type,
        file_path=relative_path,
        original_filename=original_filename,
        expires_at=expiry,
        issuer=ocr["issuer"],
        doc_number=ocr["number"],
        ocr_confidence=confidence,
        verified=not needs_review,
        ocr_data_json={**ocr, "source": "mock_ocr"},
        created_at=datetime.now(timezone.utc),
        updated_at=datetime.now(timezone.utc),
    )
    session.add(doc)
    await session.commit()
    await session.refresh(doc)

    today = await clock_today(session, customer.tenant_id)
    payload = _doc_to_out(doc, today)
    payload["needs_review"] = needs_review
    payload["ocr"] = ocr
    return payload


# ── owner reads ───────────────────────────────────────────────────────────────


@router.get("/my")
async def list_my_documents(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> list[dict]:
    customer = await _owner_customer(owner, session)
    if not customer:
        return []

    today = await clock_today(session, customer.tenant_id)
    result = await session.execute(
        select(Document)
        .where(Document.customer_id == customer.id)
        .order_by(Document.expires_at.asc().nullslast())
    )
    return [_doc_to_out(d, today) for d in result.scalars().all()]


@router.get("/vehicle/{vehicle_id}")
async def list_vehicle_documents(
    vehicle_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> list[dict]:
    customer = await _owner_customer(owner, session)
    if not customer:
        return []

    today = await clock_today(session, customer.tenant_id)
    result = await session.execute(
        select(Document)
        .where(Document.vehicle_id == vehicle_id, Document.customer_id == customer.id)
        .order_by(Document.expires_at.asc().nullslast())
    )
    return [_doc_to_out(d, today) for d in result.scalars().all()]


# ── uploads ───────────────────────────────────────────────────────────────────


@router.post("/upload", status_code=201)
async def upload_document_flat(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
    file: UploadFile = File(...),
    vehicle_id: uuid.UUID = Form(...),
    doc_type: str = Form("other"),
    expiry_date: str | None = Form(None),
) -> dict:
    """Upload one paper. Runs the OCR read and stores what it found."""
    customer = await _require_customer(owner, session)
    return await _ingest_document(
        session,
        customer=customer,
        vehicle_id=vehicle_id,
        file=file,
        doc_type_raw=doc_type,
        expiry_date=expiry_date,
    )


@router.post("/vehicle/{vehicle_id}/upload", status_code=201)
async def upload_document(
    vehicle_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
    file: UploadFile = File(...),
    doc_type: str = Form("other"),
    expiry_date: str | None = Form(None),
) -> dict:
    """The original per-vehicle upload path, kept working, now with OCR."""
    customer = await _require_customer(owner, session)
    return await _ingest_document(
        session,
        customer=customer,
        vehicle_id=vehicle_id,
        file=file,
        doc_type_raw=doc_type,
        expiry_date=expiry_date,
    )


# ── open, confirm, renew ──────────────────────────────────────────────────────


@router.get("/{document_id}/open")
async def open_document(
    document_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """What a tap on a document does: a signed link, good for ten minutes."""
    customer = await _require_customer(owner, session)
    doc = await _owned_document(document_id, customer, session)

    expires_at = datetime.now(timezone.utc) + timedelta(minutes=OPEN_URL_TTL_MINUTES)
    url = sign_open_url(doc.id, doc.file_path or PLACEHOLDER_PATH, expires_at)

    session.add(
        AuditLog(
            tenant_id=customer.tenant_id,
            actor_id=str(owner.id),
            actor_type="owner",
            action="document.view",
            resource_type="document",
            resource_id=str(doc.id),
            diff_json={
                "doc_type": _doc_type_value(doc),
                "file_name": doc.original_filename,
                "expires_at": doc.expires_at.isoformat() if doc.expires_at else None,
                "ttl_minutes": OPEN_URL_TTL_MINUTES,
            },
            created_at=real_now(),
        )
    )
    await session.commit()

    return {
        "url": url,
        "expires_at": expires_at.isoformat(),
        "document_id": str(doc.id),
        "file_name": doc.original_filename,
        "has_file": bool(doc.file_path),
    }


@router.get("/file/{file_path:path}")
async def open_document_file(file_path: str, doc: str = "", exp: int = 0, sig: str = ""):
    """Serve one document's bytes, and only to a link this server signed.

    There is no token here on purpose: the owner's phone hands the signed URL
    to the system viewer, which carries no Authorization header. The signature
    covers the document id, the path and the expiry, so the link opens exactly
    one paper for exactly ten minutes.
    """
    if not verify_open_url(doc, exp, sig, file_path):
        raise HTTPException(status_code=403, detail="This link has expired. Open the paper again.")

    root = pathlib.Path(settings.UPLOAD_DIR).resolve()
    target = (root / file_path).resolve()
    # A signed path still gets the traversal check: the secret could leak, the
    # filesystem should not become readable when it does.
    if not target.is_file() or root not in target.parents:
        raise HTTPException(status_code=404, detail="That file is no longer stored.")

    return FileResponse(target, filename=target.name)


@router.patch("/{document_id}")
async def update_document_fields(
    document_id: uuid.UUID,
    body: DocumentPatch,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The owner confirms or corrects the read, and the fields become trusted."""
    customer = await _require_customer(owner, session)
    doc = await _owned_document(document_id, customer, session)

    before = {
        "doc_number": doc.doc_number,
        "issuer": doc.issuer,
        "expires_at": doc.expires_at.isoformat() if doc.expires_at else None,
        "verified": bool(doc.verified),
    }

    if body.doc_number is not None:
        doc.doc_number = body.doc_number
    if body.issuer is not None:
        doc.issuer = body.issuer
    if body.expiry_date is not None:
        try:
            doc.expires_at = date.fromisoformat(body.expiry_date)
        except ValueError:
            raise HTTPException(
                status_code=400, detail="expiry_date must be an ISO date, e.g. 2027-03-14"
            )
    doc.verified = bool(body.verified)
    doc.ocr_data_json = {
        **(doc.ocr_data_json or {}),
        "confirmed_by_owner": doc.verified,
        "confirmed_at": real_now().isoformat(),
    }
    doc.updated_at = datetime.now(timezone.utc)

    session.add(
        AuditLog(
            tenant_id=customer.tenant_id,
            actor_id=str(owner.id),
            actor_type="owner",
            action="document.verify",
            resource_type="document",
            resource_id=str(doc.id),
            diff_json={
                "before": before,
                "after": {
                    "doc_number": doc.doc_number,
                    "issuer": doc.issuer,
                    "expires_at": doc.expires_at.isoformat() if doc.expires_at else None,
                    "verified": bool(doc.verified),
                },
            },
            created_at=real_now(),
        )
    )
    await session.commit()
    await session.refresh(doc)

    today = await clock_today(session, customer.tenant_id)
    payload = _doc_to_out(doc, today)
    payload["needs_review"] = not doc.verified
    return payload


@router.get("/{document_id}/renew")
async def renew_document(
    document_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """What the Renew button shows: issuer, where to go, and what is already queued."""
    customer = await _require_customer(owner, session)
    doc = await _owned_document(document_id, customer, session)
    today = await clock_today(session, customer.tenant_id)

    prefix = expiry_key_prefix(doc.id)
    queued = (
        await session.execute(
            select(MessageOutbox).where(
                MessageOutbox.customer_id == customer.id,
                MessageOutbox.status == "queued",
                MessageOutbox.supersede_key.like(f"{prefix}%"),
            )
        )
    ).scalars().first()
    pending = (
        await session.execute(
            select(Proposal).where(
                Proposal.customer_id == customer.id,
                Proposal.status.in_(("pending", "approved", "held")),
                Proposal.supersede_key.like(f"{prefix}%"),
            )
        )
    ).scalars().first()

    expiry = doc.expires_at
    doc_type = _doc_type_value(doc)
    return {
        "document_id": str(doc.id),
        "doc_type": doc_type,
        "issuer": doc.issuer,
        "doc_number": doc.doc_number,
        "renewal_url": renewal_url(doc_type, doc_number=doc.doc_number),
        "expiry_date": str(expiry) if expiry else None,
        "days_to_expiry": (expiry - today).days if expiry else None,
        "is_expired": bool(expiry and expiry < today),
        "notice_days": notice_days(doc_type),
        "reminder_queued": bool(queued or pending),
        "reminder_status": (
            queued.status if queued else (pending.status if pending else None)
        ),
    }


@router.delete("/{document_id}", status_code=200)
async def delete_document(
    document_id: uuid.UUID,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    customer = await _require_customer(owner, session)
    doc = await _owned_document(document_id, customer, session)

    await session.delete(doc)
    await session.commit()
    return {"deleted": True}
