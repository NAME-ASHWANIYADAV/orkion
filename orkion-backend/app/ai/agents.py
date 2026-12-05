"""6 Specialist AI Agents — each evaluates context and proposes an action.

Two house rules the audit insisted on:

* No agent reads the calendar. Business dates come from `app.services.clock`,
  because the demo runs on a movable clock and a reminder that disagrees with
  the screen it links to is worse than no reminder. Every `evaluate()` takes
  `today`; the real date is only the default for callers not yet passing one.
* A hand-off is not a complaint. `SupportAgent` chases an open complaint and
  says nothing about a thread an advisor is already holding.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

from app.services.clock import real_today


def _today(today: date | None) -> date:
    """The business date. Pass one from `app.services.clock.today()`."""
    return today or real_today()


@dataclass
class AgentProposal:
    agent_name: str
    action_type: str
    proposed_message: str
    proposed_channel: str
    score: float
    metadata: dict[str, Any] = field(default_factory=dict)


def _channel_greeting(channel: str, name: str) -> str:
    if channel == "whatsapp":
        return f"Hi {name}! 👋"
    if channel == "email":
        return f"Dear {name},"
    return f"Hello {name},"


# ── Service Agent ─────────────────────────────────────────────────────────────

class ServiceAgent:
    name = "service"

    def evaluate(
        self,
        customer: dict,
        twin: dict,
        vehicle: dict,
        slots: list[dict],
        *,
        today: date | None = None,
    ) -> AgentProposal | None:
        today = _today(today)
        trigger = twin.get("service_trigger")
        if not trigger:
            return None

        channel = customer.get("preferred_channel", "email")
        fname = customer.get("full_name", "").split()[0]
        greeting = _channel_greeting(channel, fname)

        due_date = twin.get("next_service_due_date")
        due_km = twin.get("next_service_due_km")

        if trigger == "overdue":
            score = 0.95
            detail = "Your vehicle is overdue for service."
        elif trigger == "time":
            days = (date.fromisoformat(due_date) - today).days if due_date else 30
            score = 0.80
            detail = f"Your service is due in {days} days."
        elif trigger == "distance":
            km_to = (due_km or 0) - (twin.get("estimated_odometer_km") or 0)
            score = 0.70
            detail = f"You're only {km_to:,} km from your next service milestone."
        else:
            return None

        slot_hint = ""
        if slots:
            s = slots[0]
            slot_hint = f" We have a slot available on {s['date']} at {s['time'][:5]}."

        message = f"{greeting} {detail}{slot_hint} Book your service to keep your vehicle at its best."

        return AgentProposal(
            agent_name=self.name,
            action_type="service_reminder",
            proposed_message=message,
            proposed_channel=channel,
            score=score,
            metadata={"trigger": trigger, "due_date": due_date, "due_km": due_km},
        )


# ── Sales / Trade-in Agent ────────────────────────────────────────────────────

class SalesAgent:
    name = "sales"

    def evaluate(
        self,
        customer: dict,
        twin: dict,
        vehicle: dict,
        valuation: dict,
        *,
        today: date | None = None,
    ) -> AgentProposal | None:
        if not customer.get("marketing_consent"):
            return None
        # Only surface trade-in after 24+ months
        delivery = vehicle.get("delivery_date")
        if not delivery:
            return None
        months_owned = (_today(today) - date.fromisoformat(delivery)).days / 30
        if months_owned < 24:
            return None

        channel = customer.get("preferred_channel", "email")
        fname = customer.get("full_name", "").split()[0]
        greeting = _channel_greeting(channel, fname)

        low = valuation.get("estimated_low", 0)
        high = valuation.get("estimated_high", 0)

        score = 0.65 + min(0.20, (months_owned - 24) / 100)

        message = (
            f"{greeting} Your vehicle is now worth between ₹{low/100000:.1f}L and ₹{high/100000:.1f}L. "
            "This is a great time to explore a trade-in towards your next car. "
            "Shall I connect you with our sales team?"
        )

        return AgentProposal(
            agent_name=self.name,
            action_type="tradein_offer",
            proposed_message=message,
            proposed_channel=channel,
            score=score,
            metadata={"months_owned": round(months_owned), "valuation": valuation},
        )


# ── Offers Agent ──────────────────────────────────────────────────────────────

class OffersAgent:
    name = "offers"

    def evaluate(
        self,
        customer: dict,
        twin: dict,
        offers: list[dict],
    ) -> AgentProposal | None:
        if not customer.get("marketing_consent"):
            return None
        if not offers:
            return None

        top = max(offers, key=lambda o: o.get("relevance_score", 0))
        channel = customer.get("preferred_channel", "email")
        fname = customer.get("full_name", "").split()[0]
        greeting = _channel_greeting(channel, fname)

        score = top.get("relevance_score", 0.5) * 0.9

        message = f"{greeting} {top['description']} Reply to know more."

        return AgentProposal(
            agent_name=self.name,
            action_type="offer",
            proposed_message=message,
            proposed_channel=channel,
            score=score,
            metadata={"offer_id": top.get("id"), "offer_type": top.get("type")},
        )


# ── Support Agent ─────────────────────────────────────────────────────────────

class SupportAgent:
    name = "support"

    def evaluate(
        self,
        customer: dict,
        twin: dict,
        open_cases: dict | None = None,
    ) -> AgentProposal | None:
        """Chase an open complaint — and only a complaint.

        `open_cases` comes from `mcp_tools.crm_get_open_cases`. A thread an
        advisor is holding is not a complaint and gets nothing from here: the
        owner is already talking to a person, and "your complaint is not
        resolved yet" on top of that is the noise the audit picked up.
        """
        if open_cases is not None:
            if open_cases.get("complaint") is None:
                return None
        elif not twin.get("has_open_complaint"):
            return None

        if open_cases is not None and open_cases.get("handoff") is not None:
            return None

        channel = customer.get("preferred_channel", "email")
        fname = customer.get("full_name", "").split()[0]
        greeting = _channel_greeting(channel, fname)

        message = (
            f"{greeting} We noticed your open case hasn't been resolved yet. "
            "Our team is on it — you can expect an update within 24 hours. "
            "Thank you for your patience."
        )

        return AgentProposal(
            agent_name=self.name,
            action_type="complaint_followup",
            proposed_message=message,
            proposed_channel=channel,
            score=0.90,
            metadata={"case_id": (open_cases or {}).get("complaint", {}).get("id")
                      if (open_cases or {}).get("complaint") else None},
        )


# ── Documents Agent ───────────────────────────────────────────────────────────

class DocumentsAgent:
    name = "documents"

    def evaluate(
        self,
        customer: dict,
        documents: list[dict],
        *,
        today: date | None = None,
    ) -> AgentProposal | None:
        if not customer.get("service_consent"):
            return None

        expiring = [
            d for d in documents
            if d.get("days_to_expiry") is not None and 0 <= d["days_to_expiry"] <= 30
        ]
        expired = [d for d in documents if d.get("is_expired")]

        if not expiring and not expired:
            return None

        channel = customer.get("preferred_channel", "email")
        fname = customer.get("full_name", "").split()[0]
        greeting = _channel_greeting(channel, fname)

        if expired:
            doc = expired[0]
            score = 0.92
            message = (
                f"{greeting} Your {doc['doc_type'].replace('_', ' ').title()} has expired. "
                "Please renew it at the earliest to avoid penalties."
            )
        else:
            doc = expiring[0]
            score = 0.75
            message = (
                f"{greeting} Your {doc['doc_type'].replace('_', ' ').title()} expires "
                f"in {doc['days_to_expiry']} days. Time to renew!"
            )

        return AgentProposal(
            agent_name=self.name,
            action_type="document_alert",
            proposed_message=message,
            proposed_channel=channel,
            score=score,
            metadata={"doc_type": doc.get("doc_type"), "days": doc.get("days_to_expiry")},
        )


# ── Care Agent ────────────────────────────────────────────────────────────────

class CareAgent:
    name = "care"

    def evaluate(
        self,
        customer: dict,
        twin: dict,
        service_history: list[dict],
        *,
        today: date | None = None,
    ) -> AgentProposal | None:
        if not service_history:
            return None

        # Proactive care check-in after workshop visit
        last_ro = service_history[0] if service_history else None
        if not last_ro or last_ro.get("status") != "closed":
            return None

        closed_date_str = last_ro.get("closed_date") or last_ro.get("close_date")
        if not closed_date_str:
            return None
        try:
            closed = date.fromisoformat(closed_date_str)
        except Exception:
            return None

        days_since = (_today(today) - closed).days
        if days_since < 2 or days_since > 7:
            return None

        channel = customer.get("preferred_channel", "email")
        fname = customer.get("full_name", "").split()[0]
        greeting = _channel_greeting(channel, fname)

        message = (
            f"{greeting} We hope your recent service visit went smoothly! "
            "How is your car feeling? We'd love to hear your feedback. "
            "It takes just 30 seconds and helps us serve you better."
        )

        return AgentProposal(
            agent_name=self.name,
            action_type="care_checkin",
            proposed_message=message,
            proposed_channel=channel,
            score=0.60,
            metadata={"ro_number": last_ro.get("ro_number"), "days_since": days_since},
        )
