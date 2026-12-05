"""The policy gate every outbound thing passes through.

The audit's first finding was that decisions are made in whichever screen
needs them, so an offer can be blocked by a hand-off that is not a complaint,
and nothing records why. One gate fixes both: callers ask `evaluate()` and get
back an allow or a block plus the rule ids behind it, which go straight into
the reason log.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai import Case, MessageOutbox, OwnerTwin
from app.models.owner import Customer
from app.services.clock import now as clock_now

# How many proactive messages one owner may get in a rolling week.
WEEKLY_MESSAGE_LIMIT = 3

# Which consent each purpose needs. Service and recall messages are not
# marketing: an owner who turned offers off still hears that their car is
# unsafe or that a booking moved.
PURPOSE_CONSENT = {
    "offer": "marketing",
    "tradein": "marketing",
    "upgrade": "marketing",
    "service": "service",
    "reminder": "service",
    "booking": "service",
    "care_tip": "service",
    "season_check": "service",
    "case_update": "service",
    "recall": None,  # safety: never gated on consent
    "document": "service",
}


@dataclass
class GateResult:
    allowed: bool
    rule_ids: list[str] = field(default_factory=list)
    reason: str = ""
    deferred_until_hour: int | None = None

    def as_dict(self) -> dict:
        from app.services.decisions import explain

        return {
            "allowed": self.allowed,
            "rule_ids": self.rule_ids,
            "reason": self.reason,
            "plain": explain(self.rule_ids),
        }


def _channel_allowed(customer: Customer, channel: str | None) -> bool:
    if not channel or channel == "app":
        return True
    return bool(getattr(customer, f"consent_{channel}", True))


def _purpose_allowed(customer: Customer, purpose: str) -> bool:
    need = PURPOSE_CONSENT.get(purpose, "service")
    if need is None:
        return True
    if need == "marketing":
        return bool(customer.marketing_consent)
    if need == "service":
        return bool(customer.service_consent)
    if need == "usage":
        return bool(customer.driving_insights_consent)
    return True


async def open_complaint(db: AsyncSession, customer_id: uuid.UUID) -> Case | None:
    """Only a real complaint pauses promotions. A hand-off or a question does not.

    This is the audit's "case types should let only real complaints pause
    promotions" — the old code treated every open case the same, so asking to
    talk to a person silently hid the owner's offers.
    """
    return (
        await db.execute(
            select(Case)
            .where(
                Case.customer_id == customer_id,
                Case.case_type == "complaint",
                Case.status.notin_(("closed", "resolved")),
            )
            .limit(1)
        )
    ).scalar_one_or_none()


async def open_handoff(db: AsyncSession, customer_id: uuid.UUID) -> Case | None:
    return (
        await db.execute(
            select(Case)
            .where(
                Case.customer_id == customer_id,
                Case.case_type == "handoff",
                Case.status.notin_(("closed", "resolved")),
            )
            .limit(1)
        )
    ).scalar_one_or_none()


async def _messages_this_week(db: AsyncSession, customer_id: uuid.UUID, tenant_id) -> int:
    since = (await clock_now(db, tenant_id)) - timedelta(days=7)
    return int(
        (
            await db.execute(
                select(func.count(MessageOutbox.id)).where(
                    MessageOutbox.customer_id == customer_id,
                    MessageOutbox.status == "sent",
                    MessageOutbox.sent_at >= since,
                )
            )
        ).scalar()
        or 0
    )


async def evaluate(
    db: AsyncSession,
    *,
    customer: Customer,
    purpose: str,
    channel: str | None = "app",
    twin: OwnerTwin | None = None,
    check_fatigue: bool = True,
    check_quiet_hours: bool = False,
) -> GateResult:
    """Decide whether one proactive thing may go out, and say why."""
    rules: list[str] = []

    # A safety recall overrides everything below.
    if purpose == "recall":
        return GateResult(True, ["recall.safety_override"], "Safety recalls always go out.")

    # The holdout arm never hears from the AI — that is how the dealer measures it.
    if twin is not None and twin.holdout_group:
        return GateResult(
            False,
            ["holdout.assigned"],
            "This owner is in the holdout group.",
        )

    if not _purpose_allowed(customer, purpose):
        need = PURPOSE_CONSENT.get(purpose, "service")
        rule = "consent.marketing_off" if need == "marketing" else "consent.service_off"
        return GateResult(False, [rule], "Consent for this purpose is off.")

    if not _channel_allowed(customer, channel):
        return GateResult(False, ["consent.channel_off"], f"The {channel} channel is off.")

    rules.append("consent.granted")

    # Only a complaint holds promotions; case updates and bookings still flow.
    promotional = purpose in ("offer", "tradein", "upgrade", "care_tip", "season_check")
    if promotional:
        complaint = await open_complaint(db, customer.id)
        if complaint is not None:
            return GateResult(
                False,
                ["case.complaint_open"],
                f"Complaint open: {complaint.title}",
            )
        if twin is not None and twin.in_workshop:
            return GateResult(False, ["vehicle.in_workshop"], "The car is in the workshop.")

    if check_quiet_hours:
        hour = (await clock_now(db, customer.tenant_id)).hour
        start, end = customer.quiet_hours_start, customer.quiet_hours_end
        inside = (start <= hour or hour < end) if start > end else (start <= hour < end)
        if inside:
            return GateResult(
                False,
                ["timing.quiet_hours"],
                "Inside quiet hours.",
                deferred_until_hour=end,
            )

    if check_fatigue and promotional:
        if await _messages_this_week(db, customer.id, customer.tenant_id) >= WEEKLY_MESSAGE_LIMIT:
            return GateResult(False, ["fatigue.weekly_limit"], "Weekly message limit reached.")

    return GateResult(True, rules, "Allowed.")
