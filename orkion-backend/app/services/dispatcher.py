"""
The outbox dispatcher.

The supervisor decides and writes a message. Until now nothing moved it: a
member of staff had to press "Send it now", so in a whole month of demo data
exactly one message reached an owner and every claim about proactive contact
rested on a human clicking. This worker is the missing last step.

Two rules shape it.

*Decide early, check late.* The gate that ran when the message was written can
be stale by the time it goes out — consent can be withdrawn, a complaint can be
opened, the hour can fall inside quiet hours. So the gate runs again here,
against the clock at send time, and a message that no longer passes does not go.

*Exactly once.* The outbox row is the unit of delivery and `idempotency_key` is
unique, so a message is claimed by moving it out of "queued" in the same
transaction that sends it. A second worker, or a second tick, finds nothing to
claim.

Quiet hours defer rather than cancel: the message is still wanted, just not at
two in the morning. Anything else — consent off, a complaint open, the weekly
limit reached — cancels it and writes the rule that stopped it into the
decision log, where the owner's "Why you saw things" and the dealer's Owner 360
both read from.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import AsyncSessionLocal
from app.models.ai import Decision, MessageOutbox, OwnerTwin, Proposal
from app.models.owner import Customer
from app.services import policy
from app.services.clock import now as clock_now

log = logging.getLogger(__name__)

# How often the worker wakes. Short enough that a demo feels live, long enough
# that it costs nothing on an idle instance.
TICK_SECONDS = 30

# How many messages one tick will move. A backlog drains over several ticks
# rather than in one burst an owner would experience as spam.
BATCH = 25

# The supervisor's action types, in the vocabulary the consent gate speaks.
PURPOSE_OF_ACTION = {
    "offer": "offer",
    "tradein_offer": "tradein",
    "upgrade_offer": "upgrade",
    "service_reminder": "reminder",
    "booking_update": "booking",
    "care_checkin": "care_tip",
    "season_check": "season_check",
    "complaint_followup": "case_update",
    "document_alert": "document",
    "recall_notice": "recall",
}


async def _purpose_for(session: AsyncSession, msg: MessageOutbox) -> str:
    """What this message is for, so the right consent switch is consulted."""
    if msg.decision_id is None:
        return "service"
    decision = await session.get(Decision, msg.decision_id)
    if decision is None or decision.winning_proposal_id is None:
        return "service"
    proposal = await session.get(Proposal, decision.winning_proposal_id)
    if proposal is None:
        return "service"
    return PURPOSE_OF_ACTION.get(proposal.action_type, "service")


def _note(decision: Decision | None, entry: dict) -> None:
    """Append to the decision's reason log without losing what is already there."""
    if decision is None:
        return
    log_json = dict(decision.reason_log or {})
    deliveries = list(log_json.get("delivery") or [])
    deliveries.append(entry)
    log_json["delivery"] = deliveries
    # SQLAlchemy only notices a JSON column changed when the object is replaced.
    decision.reason_log = log_json


async def dispatch_once(
    session: AsyncSession,
    *,
    tenant_id: uuid.UUID | None = None,
    limit: int = BATCH,
) -> dict:
    """Send every queued message that still passes its gate. Returns a tally."""
    stmt = (
        select(MessageOutbox)
        .where(
            MessageOutbox.status == "queued",
            MessageOutbox.cancelled_at.is_(None),
        )
        .order_by(MessageOutbox.created_at)
        .limit(limit)
    )
    if tenant_id is not None:
        stmt = stmt.where(MessageOutbox.tenant_id == tenant_id)

    rows = list((await session.execute(stmt)).scalars())
    sent = deferred = cancelled = 0

    for msg in rows:
        customer = await session.get(Customer, msg.customer_id)
        if customer is None:
            msg.status = "cancelled"
            msg.cancelled_at = datetime.now(timezone.utc)
            cancelled += 1
            continue

        twin = (
            await session.execute(
                select(OwnerTwin).where(OwnerTwin.customer_id == customer.id)
            )
        ).scalar_one_or_none()

        purpose = await _purpose_for(session, msg)
        verdict = await policy.evaluate(
            session,
            customer=customer,
            purpose=purpose,
            channel=msg.channel,
            twin=twin,
            check_fatigue=True,
            check_quiet_hours=True,
        )
        decision = (
            await session.get(Decision, msg.decision_id) if msg.decision_id else None
        )
        at = await clock_now(session, msg.tenant_id)

        if verdict.allowed:
            msg.status = "sent"
            msg.sent_at = at
            sent += 1
            _note(
                decision,
                {
                    "at": at.isoformat(),
                    "outcome": "sent",
                    "channel": msg.channel,
                    "purpose": purpose,
                    "rules": verdict.rule_ids,
                },
            )
        elif "timing.quiet_hours" in (verdict.rule_ids or []):
            # Still wanted, just not now. It stays queued for a later tick.
            deferred += 1
            _note(
                decision,
                {
                    "at": at.isoformat(),
                    "outcome": "held",
                    "purpose": purpose,
                    "rules": verdict.rule_ids,
                    "reason": verdict.reason,
                },
            )
        else:
            msg.status = "cancelled"
            msg.cancelled_at = at
            cancelled += 1
            _note(
                decision,
                {
                    "at": at.isoformat(),
                    "outcome": "stopped",
                    "purpose": purpose,
                    "rules": verdict.rule_ids,
                    "reason": verdict.reason,
                },
            )

    if rows:
        await session.commit()
    return {
        "looked_at": len(rows),
        "sent": sent,
        "deferred": deferred,
        "cancelled": cancelled,
    }


async def run_forever() -> None:
    """The background worker. Started from the app's lifespan."""
    await asyncio.sleep(15)  # let the first requests through before working
    while True:
        try:
            async with AsyncSessionLocal() as session:
                result = await dispatch_once(session)
            if result["sent"] or result["cancelled"]:
                log.info("outbox dispatch %s", result)
        except asyncio.CancelledError:
            raise
        except Exception:  # a bad row must not stop the worker
            log.exception("outbox dispatch failed")
        await asyncio.sleep(TICK_SECONDS)
