"""The reason log.

Every proactive thing ORKION does — an offer, a reminder, a tip, a silence —
leaves one row here naming the rules that decided it. The owner taps "Why am I
seeing this?" and reads it back in plain words; the dealer reads the same row
in the console. A decision with no row is a decision the app cannot explain,
and the audit counted that as a failure.
"""
from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai import Decision
from app.services.clock import real_now

# Plain-words wording for every rule id the engine can cite. The owner sees
# these, so they say what happened and why, never which function ran.
RULE_TEXT: dict[str, str] = {
    # consent and privacy
    "consent.marketing_off": "You have offers turned off in Preferences.",
    "consent.service_off": "You have service messages turned off in Preferences.",
    "consent.channel_off": "The channel this would have used is turned off in Preferences.",
    "consent.usage_off": "Driving insights are off, so we did not use how you drive.",
    "consent.granted": "You have this kind of message switched on.",
    # complaints and workshop
    "case.complaint_open": "You have an open complaint, so we are holding anything that is not about fixing it.",
    "case.handoff_open": "An advisor is already looking at your thread.",
    "vehicle.in_workshop": "Your car is in the workshop right now.",
    # recalls always go
    "recall.safety_override": "This is a safety recall, so it goes out whatever else is waiting.",
    # timing
    "timing.quiet_hours": "It is inside your quiet hours, so this waits until morning.",
    "timing.reply_hour": "Sent at the hour you usually reply.",
    "fatigue.weekly_limit": "You have already had the most messages we allow in a week.",
    # service
    "service.due_by_distance": "Your service is due on distance before it is due on time.",
    "service.due_by_time": "Your service is due on time before it is due on distance.",
    "service.already_booked": "You already have this visit booked.",
    # offers
    "offer.rule_matched": "An accessory rule matched how and where you drive.",
    "offer.one_live_only": "You already have one offer open, and we only ever show one.",
    "offer.weekly_limit": "This would have been more offers than we send in a week.",
    "offer.no_rule_matched": "Nothing about your roads or the season called for an accessory.",
    "offer.already_answered": "You have already answered this one.",
    "offer.accepted": "You said yes to this.",
    "offer.declined": "You said this was not for you.",
    "offer.rule_edited": "A dealer changed the rule behind this offer.",
    # warranty and trade-in
    "warranty.near_expiry": "Your warranty is close to its end.",
    "tradein.positive_equity": "Your car is worth more than what is left on the loan.",
    "tradein.snoozed": "You asked us not to raise this for a while.",
    "tradein.lead_created": "You asked to hear about trading in, so a salesperson has your details.",
    "tradein.lead_open": "A salesperson is already looking at your trade-in.",
    # holdout
    "holdout.assigned": "This owner is in the holdout group, so ORKION stays silent and we measure the difference.",
    # documents and the glovebox
    "document.expiry_due": "One of your papers is close to running out.",
    "document.low_confidence": "We could not read that scan clearly, so a person is checking it first.",
    "document.expiry_scan": "The nightly check of your papers found this.",
    # the demo panel
    "demo.panel_action": "A demo action was fired from the dealer console.",
    "demo.clock_moved": "The demo clock was moved, so every date here jumped with it.",
    "demo.reset": "The demo data was reset for a fresh run.",
    "deal.delivered": "Your car was marked delivered, which created this account.",
    "usage.trips_simulated": "Drives were simulated for the demo, and they changed how your car is read.",
}


def explain(rule_ids: list[str]) -> list[str]:
    """Rule ids to sentences an owner can read."""
    return [RULE_TEXT.get(rid, rid.replace(".", " ").replace("_", " ")) for rid in rule_ids]


async def log_decision(
    db: AsyncSession,
    *,
    tenant_id: uuid.UUID | None,
    customer_id: uuid.UUID | None,
    decision: str,
    rule_ids: list[str],
    summary: str,
    facts: dict | None = None,
    event_id: uuid.UUID | None = None,
    winning_proposal_id: uuid.UUID | None = None,
) -> Decision:
    """Write one row. `decision` is send, silence, hold or act."""
    row = Decision(
        event_id=event_id,
        customer_id=customer_id,
        tenant_id=tenant_id,
        decision=decision,
        winning_proposal_id=winning_proposal_id,
        reason_log={
            "rule_ids": rule_ids,
            "summary": summary,
            "plain": explain(rule_ids),
            "facts": facts or {},
        },
        created_at=real_now(),
    )
    db.add(row)
    await db.flush()
    return row


async def latest_for_customer(
    db: AsyncSession, customer_id: uuid.UUID, limit: int = 20
) -> list[Decision]:
    return list(
        (
            await db.execute(
                select(Decision)
                .where(Decision.customer_id == customer_id)
                .order_by(desc(Decision.created_at))
                .limit(limit)
            )
        ).scalars()
    )


def as_dict(row: Decision) -> dict:
    log = row.reason_log or {}
    return {
        "id": str(row.id),
        "decision": row.decision,
        "summary": log.get("summary"),
        "rule_ids": log.get("rule_ids", []),
        "plain": log.get("plain", []),
        "facts": log.get("facts", {}),
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }
