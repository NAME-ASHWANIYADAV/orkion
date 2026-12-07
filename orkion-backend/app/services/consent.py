"""Consent: an append-only ledger, a cheap mirror, and the right to be forgotten.

The audit's finding was that consent was *stored* but never *enforced*, and that
a withdrawal overwrote the old value so nobody could prove what the owner had
agreed to and when. Both are fixed here:

* every change APPENDS a `Consent` row — a withdrawal is a new row, never an
  update — so the ledger is a record, not a current state;
* the same change is mirrored onto the `customers` columns, because
  `app.services.policy.evaluate()` runs on every outbound message and must read
  the live value without a join;
* withdrawing driving insights does not merely flip a flag: `purge_usage_data`
  deletes the trips and blanks the usage fields on the twin, so the weekly km,
  road mix and traffic numbers the app was still showing have nowhere to come
  from;
* `delete_my_data` erases or anonymises everything ORKION itself holds, keeps
  only what the dealer is legally required to keep, and says plainly which is
  which.
"""
from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import delete, desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai import (
    Conversation,
    Decision,
    Message,
    MessageOutbox,
    OwnerTwin,
)
from app.models.document import Document
from app.models.engine import Consent, PushToken, Trip
from app.models.owner import Customer, OwnerAccount
from app.models.service import Appointment, RepairOrder
from app.models.vehicle import Deal, Vehicle
from app.services.clock import now as clock_now
from app.services.decisions import log_decision

NOTICE_VERSION = "1.0"

#: The three things an owner says yes or no to. "offers" is the owner-facing
#: word for what the schema calls marketing consent.
PURPOSES: tuple[str, ...] = ("offers", "service", "driving_insights")

#: The channels an owner can switch off one at a time.
CHANNELS: tuple[str, ...] = ("whatsapp", "email", "sms", "push")

#: purpose -> the `customers` column the policy gate reads.
PURPOSE_COLUMN: dict[str, str] = {
    "offers": "marketing_consent",
    "marketing": "marketing_consent",
    "service": "service_consent",
    "driving_insights": "driving_insights_consent",
    "usage": "driving_insights_consent",
}

#: purpose -> the purpose name stored in the ledger, so aliases collapse.
CANONICAL: dict[str, str] = {
    "offers": "offers",
    "marketing": "offers",
    "service": "service",
    "driving_insights": "driving_insights",
    "usage": "driving_insights",
    "channel": "channel",
}

PURPOSE_LABELS: dict[str, str] = {
    "offers": "Offers and accessory suggestions",
    "service": "Service reminders and booking updates",
    "driving_insights": "Using how you drive to time your service",
    "channel": "Message channel",
}


def canonical_purpose(purpose: str) -> str:
    return CANONICAL.get(purpose, purpose)


# --------------------------------------------------------------- the ledger


async def record(
    db: AsyncSession,
    *,
    customer: Customer,
    purpose: str,
    channel: str | None = None,
    granted: bool,
    source: str = "app",
    notice_version: str = NOTICE_VERSION,
) -> Consent:
    """Append one consent row and mirror the value where the gate can read it.

    Never updates an existing row. Pass `purpose="channel"` with a `channel` to
    record a per-channel toggle; pass one of :data:`PURPOSES` with no channel to
    record a purpose consent.
    """
    purpose_key = canonical_purpose(purpose)

    row = Consent(
        tenant_id=customer.tenant_id,
        customer_id=customer.id,
        purpose=purpose_key,
        channel=channel,
        granted=bool(granted),
        source=source,
        notice_version=notice_version,
    )
    db.add(row)

    # Mirror onto `customers` so policy.evaluate() needs no join.
    if purpose_key == "channel" and channel in CHANNELS:
        setattr(customer, f"consent_{channel}", bool(granted))
    else:
        column = PURPOSE_COLUMN.get(purpose_key)
        if column:
            setattr(customer, column, bool(granted))

    await db.flush()
    return row


async def history(db: AsyncSession, customer_id: uuid.UUID) -> list[dict]:
    """The append-only ledger, newest first."""
    rows = (
        await db.execute(
            select(Consent)
            .where(Consent.customer_id == customer_id)
            .order_by(desc(Consent.created_at))
        )
    ).scalars()
    return [
        {
            "id": str(r.id),
            "purpose": r.purpose,
            "purpose_label": PURPOSE_LABELS.get(r.purpose, r.purpose),
            "channel": r.channel,
            "granted": bool(r.granted),
            "source": r.source,
            "notice_version": r.notice_version,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows
    ]


async def current(db: AsyncSession, customer: Customer) -> dict:
    """Every purpose and channel with its live value."""
    last = (
        await db.execute(
            select(Consent)
            .where(Consent.customer_id == customer.id)
            .order_by(desc(Consent.created_at))
            .limit(1)
        )
    ).scalar_one_or_none()

    return {
        "purposes": {
            "offers": bool(customer.marketing_consent),
            "service": bool(customer.service_consent),
            "driving_insights": bool(customer.driving_insights_consent),
        },
        "channels": {ch: bool(getattr(customer, f"consent_{ch}", True)) for ch in CHANNELS},
        "preferred_channel": _channel_value(customer.preferred_channel),
        "notice_version": last.notice_version if last else NOTICE_VERSION,
        "last_changed_at": last.created_at.isoformat() if last and last.created_at else None,
        "labels": PURPOSE_LABELS,
    }


def _channel_value(value: Any) -> str | None:
    """`preferred_channel` is an enum on the model and a string in the API."""
    if value is None:
        return None
    return getattr(value, "value", value)


# ------------------------------------------------------- usage data purging


async def purge_usage_data(db: AsyncSession, *, customer_id: uuid.UUID) -> int:
    """Driving insights off: the trips go and the twin's usage fields blank out.

    This is the fix for the audit's hard failure — the app kept showing weekly
    km, road mix and traffic after the switch was turned off, because the switch
    only ever set a flag. Returns how many trips were deleted.
    """
    customer = await db.get(Customer, customer_id)
    tenant_id = customer.tenant_id if customer else None

    trip_count = int(
        (
            await db.execute(
                select(func.count(Trip.id)).where(Trip.customer_id == customer_id)
            )
        ).scalar()
        or 0
    )
    await db.execute(delete(Trip).where(Trip.customer_id == customer_id))

    twin = (
        await db.execute(select(OwnerTwin).where(OwnerTwin.customer_id == customer_id))
    ).scalar_one_or_none()
    if twin is not None:
        twin.avg_daily_km = None
        twin.highway_ratio = 0.5
        twin.city_ratio = 0.5
        twin.traffic_intensity = None
        twin.rough_road_exposure = 0.0
        extended = dict(twin.extended_json or {})
        baseline = extended.pop("odometer_baseline_km", None)
        simulated = extended.pop("simulated_km", None)
        extended.pop("last_trip_simulation", None)
        twin.extended_json = extended
        # The drives are gone, so the kilometres they added go too. Falling
        # back to the baseline the simulator recorded is exact; subtracting is
        # the fallback when an older row has no baseline.
        if twin.estimated_odometer_km is not None:
            if baseline is not None:
                twin.estimated_odometer_km = int(baseline)
            elif simulated:
                twin.estimated_odometer_km = max(
                    0, int(twin.estimated_odometer_km) - int(simulated)
                )

    await log_decision(
        db,
        tenant_id=tenant_id,
        customer_id=customer_id,
        decision="act",
        rule_ids=["consent.usage_off"],
        summary=(
            f"Driving insights withdrawn: deleted {trip_count} trip "
            f"{'summary' if trip_count == 1 else 'summaries'} and cleared the "
            "usage figures on the owner twin."
        ),
        facts={"trips_deleted": trip_count, "twin_cleared": twin is not None},
    )
    await db.flush()
    return trip_count


# --------------------------------------------------------- delete my data


#: What the dealer must keep whatever the owner asks, and why.
LEGAL_HOLD = [
    {
        "what": "repair_orders",
        "label": "Workshop repair orders and invoices",
        "why": "Statutory tax and warranty records the dealer must keep by law.",
    },
    {
        "what": "deals",
        "label": "Vehicle sale and finance records",
        "why": "Registration, finance and tax records the dealer must keep by law.",
    },
    {
        "what": "appointments",
        "label": "Workshop appointment history",
        "why": "Attached to the repair orders above and kept with them.",
    },
    {
        "what": "consents",
        "label": "The consent ledger",
        "why": "Proof of what you agreed to and when. Append-only, so it is kept as evidence.",
    },
]


async def delete_my_data(
    db: AsyncSession, *, customer: Customer, owner_account: OwnerAccount
) -> dict:
    """Erase or anonymise everything ORKION holds; keep what the law requires.

    Foreign keys are never broken: the owner's name, email and phone are
    overwritten rather than the row removed, and conversations keep their shell
    with every message gone.
    """
    customer_id = customer.id
    stamp = await clock_now(db, customer.tenant_id)
    short = str(customer_id)[:8]

    # ---- counts the dealer must keep, read before anything is touched
    vehicle_ids = list(
        (
            await db.execute(select(Vehicle.id).where(Vehicle.customer_id == customer_id))
        ).scalars()
    )
    kept_counts = {
        "repair_orders": int(
            (
                await db.execute(
                    select(func.count(RepairOrder.id)).where(
                        RepairOrder.vehicle_id.in_(vehicle_ids)
                    )
                )
            ).scalar()
            or 0
        )
        if vehicle_ids
        else 0,
        "deals": int(
            (
                await db.execute(
                    select(func.count(Deal.id)).where(Deal.customer_id == customer_id)
                )
            ).scalar()
            or 0
        ),
        "appointments": int(
            (
                await db.execute(
                    select(func.count(Appointment.id)).where(
                        Appointment.customer_id == customer_id
                    )
                )
            ).scalar()
            or 0
        ),
        "consents": int(
            (
                await db.execute(
                    select(func.count(Consent.id)).where(Consent.customer_id == customer_id)
                )
            ).scalar()
            or 0
        ),
    }

    # ---- trips and the twin's usage fields
    trips_deleted = await purge_usage_data(db, customer_id=customer_id)

    # ---- messages: the text goes, the conversation shell stays (cases link to it)
    conversation_ids = list(
        (
            await db.execute(
                select(Conversation.id).where(Conversation.customer_id == customer_id)
            )
        ).scalars()
    )
    messages_deleted = 0
    conversations_anonymised = 0
    if conversation_ids:
        messages_deleted = int(
            (
                await db.execute(
                    select(func.count(Message.id)).where(
                        Message.conversation_id.in_(conversation_ids)
                    )
                )
            ).scalar()
            or 0
        )
        await db.execute(
            delete(Message).where(Message.conversation_id.in_(conversation_ids))
        )
        for conversation in (
            await db.execute(
                select(Conversation).where(Conversation.id.in_(conversation_ids))
            )
        ).scalars():
            conversation.ai_summary = None
            conversation.status = "closed"
            conversations_anonymised += 1

    # ---- outbox first, then decisions (outbox.decision_id points at decisions)
    outbox_deleted = int(
        (
            await db.execute(
                select(func.count(MessageOutbox.id)).where(
                    MessageOutbox.customer_id == customer_id
                )
            )
        ).scalar()
        or 0
    )
    await db.execute(delete(MessageOutbox).where(MessageOutbox.customer_id == customer_id))

    decisions_deleted = int(
        (
            await db.execute(
                select(func.count(Decision.id)).where(Decision.customer_id == customer_id)
            )
        ).scalar()
        or 0
    )
    await db.execute(delete(Decision).where(Decision.customer_id == customer_id))

    # ---- push tokens: nothing left to push to
    tokens_deleted = int(
        (
            await db.execute(
                select(func.count(PushToken.id)).where(PushToken.customer_id == customer_id)
            )
        ).scalar()
        or 0
    )
    await db.execute(delete(PushToken).where(PushToken.customer_id == customer_id))

    # ---- documents: the scanned payload goes, the file record stays blank
    documents_scrubbed = 0
    for doc in (
        await db.execute(select(Document).where(Document.customer_id == customer_id))
    ).scalars():
        doc.ocr_data_json = None
        doc.doc_number = None
        doc.issuer = None
        doc.ocr_confidence = None
        doc.original_filename = None
        doc.file_path = None
        doc.verified = False
        documents_scrubbed += 1

    # ---- every consent withdrawn, as new ledger rows
    for purpose in PURPOSES:
        await record(
            db,
            customer=customer,
            purpose=purpose,
            granted=False,
            source="delete_my_data",
        )
    for channel in CHANNELS:
        await record(
            db,
            customer=customer,
            purpose="channel",
            channel=channel,
            granted=False,
            source="delete_my_data",
        )

    # ---- the owner's own details, anonymised rather than deleted
    owner_account.full_name = "Deleted owner"
    owner_account.email = f"deleted-{short}@orkion.invalid"
    owner_account.phone = None
    owner_account.is_active = False

    customer.address = None
    customer.city = None
    customer.latitude = None
    customer.longitude = None
    customer.topics_json = {}

    await db.flush()

    return {
        "status": "completed",
        "completed_at": stamp.isoformat(),
        "irreversible": True,
        "deleted": {
            "trips": trips_deleted,
            "messages": messages_deleted,
            "decisions": decisions_deleted,
            "queued_and_sent_messages": outbox_deleted,
            "push_tokens": tokens_deleted,
        },
        "anonymised": {
            "owner_name": True,
            "owner_email": True,
            "owner_phone": True,
            "address": True,
            "documents_ocr": documents_scrubbed,
            "conversations": conversations_anonymised,
            "twin_usage_fields": True,
        },
        "kept": LEGAL_HOLD,
        "kept_counts": kept_counts,
        "message": (
            "Everything ORKION held about you in the app is gone: your trips, your "
            "messages, the reasons behind them, your scanned document details and your "
            "address. Your name, email and phone have been overwritten. Your dealer must "
            "keep your repair orders, invoices and sale records by law, and the consent "
            "ledger stays as proof of what you agreed to — nothing in them is used to "
            "message you again."
        ),
    }
