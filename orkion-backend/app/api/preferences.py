"""The preference centre.

The audit found this screen was three booleans and a language field that did
nothing. It is now the whole thing: the three purposes, a toggle per channel,
quiet hours, the topics the owner wants to hear about, the language the app
translates with, and the address the service agent uses to offer a nearer store.

Two rules hold throughout:

* every consent change goes through :mod:`app.services.consent`, so the
  append-only ledger grows and the mirrored columns the policy gate reads stay
  in step;
* turning driving insights OFF purges the usage data in the same request — the
  flag and the figures can never disagree.
"""
from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_owner
from app.db.session import get_session
from app.models.events import Event
from app.models.owner import Customer, OwnerAccount, PreferredChannel
from app.services import consent as consent_service
from app.services.clock import now as clock_now

router = APIRouter(prefix="/api/v1/preferences", tags=["preferences"])

#: What the owner can ask to hear about. Recalls are listed but always sent —
#: a safety campaign is not marketing.
TOPICS: tuple[str, ...] = ("service", "offers", "recalls", "warranty", "trade_in", "tips")

TOPIC_LABELS: dict[str, str] = {
    "service": "Service reminders and due dates",
    "offers": "Accessory offers and discounts",
    "recalls": "Safety recalls (always sent)",
    "warranty": "Warranty reminders and extensions",
    "trade_in": "Trade-in and upgrade suggestions",
    "tips": "Care tips for the season",
}

DEFAULT_TOPICS: dict[str, bool] = {
    "service": True,
    "offers": True,
    "recalls": True,
    "warranty": True,
    "trade_in": False,
    "tips": True,
}

#: Languages the app ships strings for. Choosing one stores it and returns it;
#: the app translates with it. `label` is ASCII so it is safe to log anywhere;
#: `native` is what the language picker shows.
LANGUAGES: dict[str, dict[str, str]] = {
    "en": {"label": "English", "native": "English"},
    "hi": {"label": "Hindi", "native": "हिन्दी"},
    "mr": {"label": "Marathi", "native": "मराठी"},
    "ta": {"label": "Tamil", "native": "தமிழ்"},
    "te": {"label": "Telugu", "native": "తెలుగు"},
    "kn": {"label": "Kannada", "native": "ಕನ್ನಡ"},
    "bn": {"label": "Bengali", "native": "বাংলা"},
    "gu": {"label": "Gujarati", "native": "ગુજરાતી"},
}


class ChannelToggles(BaseModel):
    whatsapp: bool | None = None
    email: bool | None = None
    sms: bool | None = None
    push: bool | None = None


class PreferencesUpdate(BaseModel):
    # purposes — `offers_consent` and `marketing_consent` are the same switch
    offers_consent: bool | None = None
    marketing_consent: bool | None = None
    service_consent: bool | None = None
    driving_insights_consent: bool | None = None

    # channels — either nested or one at a time
    channels: ChannelToggles | None = None
    consent_whatsapp: bool | None = None
    consent_email: bool | None = None
    consent_sms: bool | None = None
    consent_push: bool | None = None
    preferred_channel: str | None = None

    # quiet hours
    quiet_hours_start: int | None = Field(default=None, ge=0, le=23)
    quiet_hours_end: int | None = Field(default=None, ge=0, le=23)

    # topics and language
    topics: dict[str, bool] | None = None
    preferred_language: str | None = None
    language: str | None = None

    # address
    address: str | None = None
    city: str | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


class TopicsUpdate(BaseModel):
    topics: dict[str, bool] = Field(default_factory=dict)


# ----------------------------------------------------------------- helpers


async def _customer_for(db: AsyncSession, owner: OwnerAccount) -> Customer:
    customer = (
        await db.execute(
            select(Customer).where(Customer.owner_account_id == owner.id).limit(1)
        )
    ).scalar_one_or_none()
    if customer is None:
        raise HTTPException(status_code=404, detail="Customer profile not found")
    return customer


def _topics_of(customer: Customer) -> dict[str, bool]:
    stored = customer.topics_json or {}
    return {topic: bool(stored.get(topic, DEFAULT_TOPICS[topic])) for topic in TOPICS}


def _channel_value(value) -> str:
    return getattr(value, "value", value) or "email"


def _payload(customer: Customer) -> dict:
    language = customer.preferred_language or "en"
    return {
        "customer_id": str(customer.id),
        "purposes": {
            "offers": bool(customer.marketing_consent),
            "service": bool(customer.service_consent),
            "driving_insights": bool(customer.driving_insights_consent),
        },
        "purpose_labels": {
            purpose: consent_service.PURPOSE_LABELS[purpose]
            for purpose in consent_service.PURPOSES
        },
        "channels": {
            channel: bool(getattr(customer, f"consent_{channel}", True))
            for channel in consent_service.CHANNELS
        },
        "preferred_channel": _channel_value(customer.preferred_channel),
        "quiet_hours": {
            "start": customer.quiet_hours_start,
            "end": customer.quiet_hours_end,
        },
        "topics": _topics_of(customer),
        "topic_labels": TOPIC_LABELS,
        "language": language,
        "language_label": LANGUAGES.get(language, {}).get("label", language),
        "available_languages": [
            {"code": code, "label": names["label"], "native": names["native"]}
            for code, names in LANGUAGES.items()
        ],
        "address": {
            "line": customer.address,
            "city": customer.city,
            "latitude": customer.latitude,
            "longitude": customer.longitude,
        },
        # Legacy flat keys the first version of the app shipped with.
        "marketing_consent": bool(customer.marketing_consent),
        "service_consent": bool(customer.service_consent),
        "driving_insights_consent": bool(customer.driving_insights_consent),
        "preferred_language": language,
    }


async def _emit_address_changed(
    db: AsyncSession, customer: Customer, before: dict, after: dict
) -> str:
    """One `address.changed` row so the service agent can offer a nearer store."""
    stamp = await clock_now(db, customer.tenant_id)
    key = f"address-changed:{customer.id}:{stamp.isoformat()}"
    db.add(
        Event(
            tenant_id=customer.tenant_id,
            event_type="address.changed",
            payload_json={
                "customer_id": str(customer.id),
                "before": before,
                "after": after,
            },
            idempotency_key=key,
            created_at=stamp,
        )
    )
    await db.flush()
    return key


# -------------------------------------------------------------- endpoints


@router.get("/")
async def get_preferences(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Everything on the preference screen, in one call."""
    customer = await _customer_for(db, owner)
    return _payload(customer)


@router.patch("/")
@router.put("/")
async def update_preferences(
    body: PreferencesUpdate,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Change any of it. Consent goes through the ledger; usage-off purges."""
    customer = await _customer_for(db, owner)

    changed: list[str] = []
    ledger_rows = 0
    purged: dict | None = None
    address_event: str | None = None

    # ---- purposes
    offers = body.offers_consent if body.offers_consent is not None else body.marketing_consent
    for purpose, value in (
        ("offers", offers),
        ("service", body.service_consent),
        ("driving_insights", body.driving_insights_consent),
    ):
        if value is None:
            continue
        column = consent_service.PURPOSE_COLUMN[purpose]
        was = bool(getattr(customer, column))
        if was == bool(value):
            continue
        await consent_service.record(
            db, customer=customer, purpose=purpose, granted=bool(value), source="app"
        )
        ledger_rows += 1
        changed.append(purpose)
        # Driving insights off: the figures go in the same request.
        if purpose == "driving_insights" and not value:
            trips = await consent_service.purge_usage_data(db, customer_id=customer.id)
            purged = {"trips_deleted": trips, "twin_usage_cleared": True}

    # ---- channels
    nested = body.channels.model_dump() if body.channels else {}
    for channel in consent_service.CHANNELS:
        value = nested.get(channel)
        if value is None:
            value = getattr(body, f"consent_{channel}")
        if value is None:
            continue
        if bool(getattr(customer, f"consent_{channel}", True)) == bool(value):
            continue
        await consent_service.record(
            db,
            customer=customer,
            purpose="channel",
            channel=channel,
            granted=bool(value),
            source="app",
        )
        ledger_rows += 1
        changed.append(f"channel.{channel}")

    if body.preferred_channel is not None:
        try:
            customer.preferred_channel = PreferredChannel(body.preferred_channel)
        except ValueError:
            raise HTTPException(
                status_code=400,
                detail=f"preferred_channel must be one of {list(consent_service.CHANNELS)}",
            )
        changed.append("preferred_channel")

    # ---- quiet hours
    if body.quiet_hours_start is not None:
        customer.quiet_hours_start = body.quiet_hours_start
        changed.append("quiet_hours_start")
    if body.quiet_hours_end is not None:
        customer.quiet_hours_end = body.quiet_hours_end
        changed.append("quiet_hours_end")

    # ---- topics
    if body.topics is not None:
        unknown = sorted(set(body.topics) - set(TOPICS))
        if unknown:
            raise HTTPException(status_code=400, detail=f"Unknown topics: {unknown}")
        merged = _topics_of(customer)
        merged.update({k: bool(v) for k, v in body.topics.items()})
        merged["recalls"] = True  # safety campaigns are never opted out of
        customer.topics_json = merged
        changed.append("topics")

    # ---- language
    language = body.language if body.language is not None else body.preferred_language
    if language is not None:
        if language not in LANGUAGES:
            raise HTTPException(
                status_code=400,
                detail=f"language must be one of {sorted(LANGUAGES)}",
            )
        customer.preferred_language = language
        changed.append("language")

    # ---- address
    address_fields = {
        "address": body.address,
        "city": body.city,
        "latitude": body.latitude,
        "longitude": body.longitude,
    }
    if any(value is not None for value in address_fields.values()):
        before = {
            "address": customer.address,
            "city": customer.city,
            "latitude": customer.latitude,
            "longitude": customer.longitude,
        }
        for field, value in address_fields.items():
            if value is not None:
                setattr(customer, field, value)
        after = {
            "address": customer.address,
            "city": customer.city,
            "latitude": customer.latitude,
            "longitude": customer.longitude,
        }
        if after != before:
            address_event = await _emit_address_changed(db, customer, before, after)
            changed.append("address")

    await db.commit()
    await db.refresh(customer)

    payload = _payload(customer)
    payload.update(
        {
            "changed": changed,
            "ledger_rows_added": ledger_rows,
            "usage_purged": purged,
            "address_event_key": address_event,
        }
    )
    return payload


@router.get("/topics")
async def get_topics(
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    customer = await _customer_for(db, owner)
    return {
        "topics": _topics_of(customer),
        "labels": TOPIC_LABELS,
        "always_on": ["recalls"],
    }


@router.patch("/topics")
async def update_topics(
    body: TopicsUpdate,
    owner: Annotated[OwnerAccount, Depends(get_current_owner)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    customer = await _customer_for(db, owner)
    unknown = sorted(set(body.topics) - set(TOPICS))
    if unknown:
        raise HTTPException(status_code=400, detail=f"Unknown topics: {unknown}")

    merged = _topics_of(customer)
    merged.update({k: bool(v) for k, v in body.topics.items()})
    merged["recalls"] = True
    customer.topics_json = merged
    await db.commit()
    await db.refresh(customer)

    return {
        "topics": _topics_of(customer),
        "labels": TOPIC_LABELS,
        "always_on": ["recalls"],
        "changed": sorted(body.topics),
    }
