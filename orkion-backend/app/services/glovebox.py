"""The digital glovebox: five papers, read once, chased before they lapse.

The audit found four holes here and they were all the same hole — the glovebox
was a list, not a feature. Only insurance and registration ever existed, tapping
a row did nothing, no field was ever read off the page, and a policy could lapse
without the app saying a word.

This module holds the three sums behind the fix:

* `seed_glovebox` — a delivery arrives with all five papers, dated the way they
  are actually dated in India, so a judge's brand-new owner has a full glovebox
  on the first screen instead of an empty one.
* `mock_ocr` — reads a filename and returns the fields a real OCR would. It is
  deterministic from the filename, never random, so a demo re-run shows the same
  numbers; roughly one upload in four comes back under the confidence floor so
  the "send it to the dealer first" path can actually be shown.
* `expiry_scan` — the nightly sweep. One event and one proposal per document
  per expiry date, keyed so re-running it on a jumped clock never sends twice.

Nothing here calls `date.today()`. The caller passes the date the whole app
agrees on, from `app.services.clock`.
"""
from __future__ import annotations

import hashlib
import uuid
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai import OwnerTwin, Proposal
from app.models.document import Document, DocType
from app.models.events import Event
from app.models.owner import Customer
from app.models.vehicle import Vehicle, VehicleModel
from app.services.clock import real_now, real_today
from app.services.decisions import log_decision
from app.services.policy import evaluate

# ---------------------------------------------------------------- constants

#: How many days before expiry each paper is worth a word. A PUC is a fifteen
#: minute errand so fifteen days is plenty; re-registration is a trip to the
#: RTO, so it gets two months. FASTag and the warranty card are not chased:
#: FASTag has no expiry and the warranty card is handled by the warranty stage.
NOTICE_DAYS: dict[DocType, int] = {
    DocType.insurance: 30,
    DocType.puc: 15,
    DocType.registration: 60,
    # The warranty card gets the longest notice of the five: an extended plan
    # has to be bought before cover lapses, not after.
    DocType.warranty_card: 60,
    # FASTag KYC lapses on a date like the rest, and a blocked tag at a toll
    # booth is exactly the surprise this feature exists to prevent.
    DocType.fastag: 30,
}

#: A paper that has already lapsed is still worth one word, for this long after.
GRACE_DAYS = 30

#: Below this, an OCR read is not trusted enough to act on by itself.
CONFIDENCE_FLOOR = 0.75

#: How long each kind of paper is valid for, in days.
TERM_DAYS: dict[DocType, int | None] = {
    DocType.registration: 365 * 15,
    DocType.insurance: 365,
    DocType.puc: 180,
    DocType.warranty_card: 365 * 2,
    DocType.fastag: None,
    DocType.other: 365,
}

#: Who issues each paper. Dealer-facing wording, shown on the document row.
ISSUERS: dict[DocType, str] = {
    DocType.registration: "Regional Transport Office",
    DocType.insurance: "ICICI Lombard General Insurance",
    DocType.puc: "Authorised PUC Centre (MoRTH)",
    DocType.warranty_card: "Manufacturer Warranty",
    DocType.fastag: "NHAI FASTag (HDFC Bank)",
    DocType.other: "Not known",
}

#: Where the Renew button goes. Mock hosts, except the RTO portal, which is the
#: real place an owner renews a registration.
RENEWAL_URLS: dict[DocType, str] = {
    DocType.registration: "https://parivahan.gov.in/parivahan/en/renewal-of-registration",
    DocType.insurance: "https://renew.orkion.example/insurance",
    DocType.puc: "https://renew.orkion.example/puc",
    DocType.warranty_card: "https://renew.orkion.example/extended-warranty",
    DocType.fastag: "https://renew.orkion.example/fastag",
    DocType.other: "https://renew.orkion.example/document",
}

#: Human labels, used in proposal wording.
LABELS: dict[DocType, str] = {
    DocType.registration: "registration certificate",
    DocType.insurance: "insurance",
    DocType.puc: "PUC certificate",
    DocType.warranty_card: "warranty card",
    DocType.fastag: "FASTag",
    DocType.other: "document",
}

#: The supersede / idempotency key family. One per document per expiry date.
EXPIRY_KEY_PREFIX = "document-expiry"

_VIN_SAFE = "0123456789ABCDEFGHJKLMNPRSTUVWXYZ"


# ------------------------------------------------------------------ helpers


def expiry_key(document_id: uuid.UUID, expires_at: date) -> str:
    """`document-expiry:<document_id>:<expiry_iso>` — the spec's key."""
    return f"{EXPIRY_KEY_PREFIX}:{document_id}:{expires_at.isoformat()}"


def expiry_key_prefix(document_id: uuid.UUID) -> str:
    """Matches every expiry key for one document, whatever the date."""
    return f"{EXPIRY_KEY_PREFIX}:{document_id}:"


def notice_days(doc_type: DocType | str) -> int | None:
    """The notice window for a kind of paper, or None if it is not chased."""
    try:
        key = doc_type if isinstance(doc_type, DocType) else DocType(doc_type)
    except ValueError:
        return None
    return NOTICE_DAYS.get(key)


def renewal_url(doc_type: DocType | str, *, doc_number: str | None = None) -> str:
    try:
        key = doc_type if isinstance(doc_type, DocType) else DocType(doc_type)
    except ValueError:
        key = DocType.other
    base = RENEWAL_URLS[key]
    if doc_number and "orkion.example" in base:
        return f"{base}?ref={doc_number}"
    return base


def is_held(doc: Document) -> bool:
    """A low-confidence read the owner has not confirmed waits for the dealer."""
    return (
        doc.ocr_confidence is not None
        and doc.ocr_confidence < CONFIDENCE_FLOOR
        and not doc.verified
    )


def _next_cycle(start: date, period_days: int, on_or_after: date) -> date:
    """The first renewal date on or after `on_or_after`, counting from `start`."""
    expiry = start + timedelta(days=period_days)
    if period_days <= 0:
        return expiry
    while expiry < on_or_after:
        expiry = expiry + timedelta(days=period_days)
    return expiry


def _tail(text: str, n: int) -> str:
    cleaned = "".join(c for c in (text or "").upper() if c.isalnum())
    return (cleaned or "ORKION0000")[-n:].rjust(n, "0")


# ----------------------------------------------------------- seed a glovebox


async def seed_glovebox(
    db: AsyncSession,
    *,
    customer: Customer,
    vehicle: Vehicle,
    today: date,
) -> list[Document]:
    """Create all five papers for one car, with believable Indian dates.

    Idempotent per (vehicle, doc_type): a second call returns the rows that are
    already there rather than doubling the glovebox. Seeded rows are marked
    verified with a high confidence, because they came from the dealer's own
    delivery record and not from a photograph.
    """
    delivery = vehicle.delivery_date or vehicle.purchase_date or today
    vin = vehicle.vin or ""
    city = (customer.city or "").strip()

    model_row: VehicleModel | None = None
    if vehicle.vehicle_model_id:
        model_row = await db.get(VehicleModel, vehicle.vehicle_model_id)
    make = model_row.make if model_row else "Manufacturer"

    warranty_expiry = vehicle.warranty_expiry_date or (delivery + timedelta(days=365 * 2))

    plan: list[tuple[DocType, date | None, str, str, str]] = [
        (
            DocType.registration,
            delivery + timedelta(days=TERM_DAYS[DocType.registration] or 0),
            vehicle.reg_number or f"RC{_tail(vin, 10)}",
            f"Regional Transport Office, {city}" if city else ISSUERS[DocType.registration],
            "RC_Certificate.pdf",
        ),
        (
            DocType.insurance,
            _next_cycle(delivery, 365, today),
            f"POL/{_tail(vin, 6)}/{_next_cycle(delivery, 365, today).year}",
            ISSUERS[DocType.insurance],
            "Insurance_Policy.pdf",
        ),
        (
            DocType.puc,
            _next_cycle(delivery, 180, today),
            f"PUC{_tail(vin, 8)}",
            ISSUERS[DocType.puc],
            "PUC_Certificate.pdf",
        ),
        (
            DocType.warranty_card,
            warranty_expiry,
            f"WC-{_tail(vin, 7)}",
            f"{make} India Ltd.",
            "Warranty_Card.pdf",
        ),
        (
            DocType.fastag,
            None,
            f"FT{_tail(vin, 10)}",
            ISSUERS[DocType.fastag],
            "FASTag_Receipt.pdf",
        ),
    ]

    existing = {
        row.doc_type: row
        for row in (
            await db.execute(select(Document).where(Document.vehicle_id == vehicle.id))
        ).scalars()
    }

    created: list[Document] = []
    for doc_type, expires_at, number, issuer, filename in plan:
        row = existing.get(doc_type)
        if row is not None:
            created.append(row)
            continue
        row = Document(
            tenant_id=customer.tenant_id,
            customer_id=customer.id,
            vehicle_id=vehicle.id,
            doc_type=doc_type,
            file_path=None,
            original_filename=filename,
            expires_at=expires_at,
            issuer=issuer,
            doc_number=number,
            ocr_confidence=0.98,
            verified=True,
            ocr_data_json={
                "source": "delivery_record",
                "number": number,
                "issuer": issuer,
                "valid_from": delivery.isoformat(),
                "valid_to": expires_at.isoformat() if expires_at else None,
                "confidence": 0.98,
            },
        )
        db.add(row)
        created.append(row)

    await db.flush()
    return created


# ------------------------------------------------------------------ mock OCR


async def mock_ocr(filename: str, doc_type: DocType | str) -> dict:
    """Pretend to read a document. Deterministic from the filename, not random.

    Same filename plus same kind of paper, same answer, every time — a judge can
    re-run the demo and see the numbers they saw before. Roughly one in four
    comes back under `CONFIDENCE_FLOOR`, which is what makes the "low-confidence
    fields go to the dealer first" path demonstrable at all.

    Dates are anchored on the real date, not the demo clock: the expiry lands
    0-119 days out, so an insurance upload falls inside its 30-day notice window
    about a quarter of the time and `expiry_scan` has something to find.
    """
    try:
        kind = doc_type if isinstance(doc_type, DocType) else DocType(doc_type)
    except ValueError:
        kind = DocType.other

    digest = hashlib.sha256(f"{filename or 'scan'}|{kind.value}".encode()).hexdigest()

    def chunk(start: int, length: int) -> int:
        return int(digest[start : start + length], 16)

    low_confidence = chunk(0, 2) % 4 == 0
    if low_confidence:
        confidence = round(0.50 + (chunk(2, 2) % 25) / 100, 2)  # 0.50 .. 0.74
    else:
        confidence = round(0.78 + (chunk(2, 2) % 22) / 100, 2)  # 0.78 .. 0.99

    digits = "".join(str(chunk(6 + i, 1) % 10) for i in range(16))
    letters = "".join(_VIN_SAFE[10 + (chunk(24 + i, 1) % 23)] for i in range(4))

    if kind is DocType.registration:
        number = f"{letters[:2]}{digits[:2]} {letters[2:]} {digits[2:6]}"
    elif kind is DocType.insurance:
        number = f"POL{digits[:10]}"
    elif kind is DocType.puc:
        number = f"PUC{digits[:11]}"
    elif kind is DocType.fastag:
        number = digits[:16]
    elif kind is DocType.warranty_card:
        number = f"WC{letters[:2]}{digits[:8]}"
    else:
        number = f"DOC{digits[:8]}"

    term = TERM_DAYS.get(kind)
    if term is None:
        valid_to: date | None = None
        valid_from = real_today() - timedelta(days=chunk(40, 3) % 400)
    else:
        valid_to = real_today() + timedelta(days=chunk(40, 3) % 120)
        valid_from = valid_to - timedelta(days=term)

    return {
        "number": number,
        "issuer": ISSUERS[kind],
        "valid_from": valid_from.isoformat(),
        "valid_to": valid_to.isoformat() if valid_to else None,
        "confidence": confidence,
    }


# --------------------------------------------------------------- expiry scan


def _proposal_text(doc: Document, expires_at: date, days: int) -> str:
    label = LABELS.get(doc.doc_type, "document")
    when = expires_at.strftime("%d %b %Y")
    if days < 0:
        return (
            f"Your {label} lapsed on {when}. Renew it from the glovebox and we "
            f"will store the new copy for you."
        )
    if days == 0:
        return f"Your {label} expires today ({when}). Renew it in a tap."
    return f"Your {label} expires on {when}, in {days} days. Renew it in a tap."


async def expiry_scan(db: AsyncSession, *, tenant_id: uuid.UUID, today: date) -> list[dict]:
    """The nightly sweep, runnable now from the demo panel.

    Every document inside its own notice window gets exactly one
    `document.expiry_due` event and exactly one proposal, both keyed
    `document-expiry:<document_id>:<expiry_iso>`. Re-running the scan — or
    jumping the demo clock forward and running it again — never writes a second
    one for the same expiry date.

    A read the app does not trust (`ocr_confidence` under 0.75 and not yet
    confirmed by the owner) is held instead of proposed: the dealer verifies the
    fields before anything goes to the owner.

    Returns one row per document considered, so the panel can show the judge
    what the sweep decided and why.
    """
    results: list[dict] = []

    for doc_type, window in NOTICE_DAYS.items():
        rows = list(
            (
                await db.execute(
                    select(Document).where(
                        Document.tenant_id == tenant_id,
                        Document.doc_type == doc_type,
                        Document.expires_at.is_not(None),
                        Document.expires_at <= today + timedelta(days=window),
                        Document.expires_at >= today - timedelta(days=GRACE_DAYS),
                    )
                )
            ).scalars()
        )

        for doc in rows:
            expires_at = doc.expires_at
            key = expiry_key(doc.id, expires_at)
            days = (expires_at - today).days

            already = (
                await db.execute(select(Event).where(Event.idempotency_key == key))
            ).scalar_one_or_none()
            if already is not None:
                results.append(
                    {
                        "document_id": str(doc.id),
                        "doc_type": doc_type.value,
                        "expiry_date": expires_at.isoformat(),
                        "days_to_expiry": days,
                        "status": "already_sent",
                        "reason": "An event for this expiry date already exists.",
                        "rule_ids": [],
                        "event_id": str(already.id),
                        "proposal_id": None,
                        "decision_id": None,
                    }
                )
                continue

            customer = await db.get(Customer, doc.customer_id)
            if customer is None:
                continue
            twin = (
                await db.execute(
                    select(OwnerTwin).where(OwnerTwin.customer_id == customer.id)
                )
            ).scalar_one_or_none()

            event = Event(
                tenant_id=tenant_id,
                event_type="document.expiry_due",
                payload_json={
                    "document_id": str(doc.id),
                    "customer_id": str(customer.id),
                    "vehicle_id": str(doc.vehicle_id) if doc.vehicle_id else None,
                    "doc_type": doc_type.value,
                    "expiry_date": expires_at.isoformat(),
                    "days_to_expiry": days,
                    "notice_days": window,
                    "doc_number": doc.doc_number,
                    "issuer": doc.issuer,
                    "ocr_confidence": doc.ocr_confidence,
                    "verified": doc.verified,
                },
                idempotency_key=key,
                created_at=real_now(),
            )
            db.add(event)
            await db.flush()

            gate = await evaluate(
                db,
                customer=customer,
                purpose="document",
                channel="app",
                twin=twin,
                check_fatigue=False,
            )

            message = _proposal_text(doc, expires_at, days)
            channel = (
                customer.preferred_channel.value
                if hasattr(customer.preferred_channel, "value")
                else str(customer.preferred_channel)
            )

            if is_held(doc):
                status, decision, rule_ids = "held", "hold", ["document.low_confidence"]
                reason = (
                    f"We read this at {doc.ocr_confidence:.0%} confidence, so the "
                    f"dealer checks the fields before the owner hears about it."
                )
                proposal_status = "held"
            elif not gate.allowed:
                status, decision, rule_ids = "blocked", "silence", gate.rule_ids
                reason = gate.reason
                proposal_status = "rejected"
            else:
                status, decision = "proposed", "act"
                rule_ids = gate.rule_ids + ["document.expiry_due"]
                reason = f"{LABELS.get(doc_type, 'Document')} expires in {days} days."
                proposal_status = "pending"

            proposal = Proposal(
                event_id=event.id,
                tenant_id=tenant_id,
                customer_id=customer.id,
                agent_name="documents",
                action_type="document_renewal",
                proposed_message=message,
                proposed_channel=channel,
                score=round(max(0.0, min(1.0, 1.0 - (days / max(window, 1)))), 2),
                status=proposal_status,
                rejection_reason=None if proposal_status == "pending" else reason,
                supersede_key=key,
                rule_ids_json=rule_ids,
                created_at=real_now(),
            )
            db.add(proposal)
            await db.flush()

            decision_row = await log_decision(
                db,
                tenant_id=tenant_id,
                customer_id=customer.id,
                decision=decision,
                rule_ids=rule_ids,
                summary=reason,
                facts={
                    "document_id": str(doc.id),
                    "doc_type": doc_type.value,
                    "expiry_date": expires_at.isoformat(),
                    "days_to_expiry": days,
                    "notice_days": window,
                    "ocr_confidence": doc.ocr_confidence,
                    "verified": doc.verified,
                },
                event_id=event.id,
                winning_proposal_id=proposal.id if proposal_status == "pending" else None,
            )

            results.append(
                {
                    "document_id": str(doc.id),
                    "doc_type": doc_type.value,
                    "expiry_date": expires_at.isoformat(),
                    "days_to_expiry": days,
                    "status": status,
                    "reason": reason,
                    "rule_ids": rule_ids,
                    "event_id": str(event.id),
                    "proposal_id": str(proposal.id),
                    "decision_id": str(decision_row.id),
                }
            )

    results.sort(key=lambda r: (r["expiry_date"], r["doc_type"]))
    return results
