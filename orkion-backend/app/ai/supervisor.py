"""AI Supervisor — orchestrates all agents, runs policy checks, picks the winning proposal."""
from __future__ import annotations

import hashlib
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.agents import (
    AgentProposal,
    CareAgent,
    DocumentsAgent,
    OffersAgent,
    SalesAgent,
    ServiceAgent,
    SupportAgent,
)
from app.ai import mcp_tools
from app.models.ai import Decision, MessageOutbox, Proposal
from app.services.owner_twin import refresh_twin


class PolicyEngine:
    """Hard policy gates — block proposals that violate rules."""

    def check(self, proposal: AgentProposal, twin: dict[str, Any]) -> tuple[bool, str]:
        # Never send if customer is currently in workshop
        if twin.get("in_workshop") and proposal.action_type not in ("care_checkin", "complaint_followup"):
            return False, "in_workshop"

        # Holdout group suppression
        if twin.get("holdout_group"):
            return False, "holdout_group"

        # Low response rate — only allow high-priority messages
        response_rate = twin.get("response_rate", 1.0) or 1.0
        if response_rate < 0.1 and proposal.score < 0.85:
            return False, "low_response_rate"

        return True, "ok"


class AISupervsor:
    """Runs the full decision pipeline for one event/trigger."""

    def __init__(self) -> None:
        self.policy = PolicyEngine()
        self.agents = {
            "service": ServiceAgent(),
            "sales": SalesAgent(),
            "offers": OffersAgent(),
            "support": SupportAgent(),
            "documents": DocumentsAgent(),
            "care": CareAgent(),
        }

    async def run(
        self,
        session: AsyncSession,
        customer_id: uuid.UUID,
        tenant_id: uuid.UUID,
        trigger_event_id: uuid.UUID | None = None,
        store_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        """Full pipeline — returns decision summary."""

        # 1. Refresh Owner Twin
        twin = await refresh_twin(session, customer_id)
        twin_dict = {
            "avg_daily_km": twin.avg_daily_km,
            "highway_ratio": twin.highway_ratio,
            "city_ratio": twin.city_ratio,
            "traffic_intensity": twin.traffic_intensity,
            "estimated_odometer_km": twin.estimated_odometer_km,
            "last_service_date": str(twin.last_service_date) if twin.last_service_date else None,
            "next_service_due_date": str(twin.next_service_due_date) if twin.next_service_due_date else None,
            "next_service_due_km": twin.next_service_due_km,
            "service_trigger": twin.service_trigger,
            "warranty_stage": twin.warranty_stage,
            "warranty_days_remaining": twin.warranty_days_remaining,
            "churn_risk_score": twin.churn_risk_score,
            "loyalty_tier": twin.loyalty_tier,
            "loyalty_points": twin.loyalty_points,
            "has_open_complaint": twin.has_open_complaint,
            "in_workshop": twin.in_workshop,
            "holdout_group": twin.holdout_group,
            "response_rate": twin.response_rate,
            "preferred_send_hour": twin.preferred_send_hour,
        }

        # 2. Load context via MCP tools
        customer = await mcp_tools.crm_get_customer(session, customer_id)
        if not customer:
            return {"decision": "silence", "reason": "customer_not_found"}

        vehicle_data: dict[str, Any] = {}
        service_history: list[dict] = []
        documents: list[dict] = []
        slots: list[dict] = []
        valuation: dict[str, Any] = {}

        if twin.vehicle_id:
            vehicle_data = await mcp_tools.service_get_vehicle(session, twin.vehicle_id)
            service_history = await mcp_tools.service_get_history(session, twin.vehicle_id)
            documents = await mcp_tools.docs_get_for_vehicle(session, twin.vehicle_id)
            valuation = mcp_tools.valuation_estimate_mock(vehicle_data, twin.estimated_odometer_km)

        if store_id:
            slots = await mcp_tools.scheduler_get_available_slots(session, store_id)

        offers = mcp_tools.offers_get_for_customer(twin_dict)

        # 3. Run all specialist agents
        raw_proposals: list[AgentProposal] = []

        p = self.agents["service"].evaluate(customer, twin_dict, vehicle_data, slots)
        if p:
            raw_proposals.append(p)

        p = self.agents["sales"].evaluate(customer, twin_dict, vehicle_data, valuation)
        if p:
            raw_proposals.append(p)

        p = self.agents["offers"].evaluate(customer, twin_dict, offers)
        if p:
            raw_proposals.append(p)

        p = self.agents["support"].evaluate(customer, twin_dict)
        if p:
            raw_proposals.append(p)

        p = self.agents["documents"].evaluate(customer, documents)
        if p:
            raw_proposals.append(p)

        p = self.agents["care"].evaluate(customer, twin_dict, service_history)
        if p:
            raw_proposals.append(p)

        # 4. Policy check each proposal
        passed: list[AgentProposal] = []
        rejected: list[dict] = []
        for prop in raw_proposals:
            ok, reason = self.policy.check(prop, twin_dict)
            if ok:
                passed.append(prop)
            else:
                rejected.append({"agent": prop.agent_name, "reason": reason})

        # 5. Persist proposals to DB
        db_proposals: list[Proposal] = []
        for prop in raw_proposals:
            ok = prop in passed
            db_p = Proposal(
                event_id=trigger_event_id,
                tenant_id=tenant_id,
                customer_id=customer_id,
                agent_name=prop.agent_name,
                action_type=prop.action_type,
                proposed_message=prop.proposed_message,
                proposed_channel=prop.proposed_channel,
                score=prop.score,
                status="approved" if ok else "rejected",
                rejection_reason=None if ok else rejected[0]["reason"],
                created_at=datetime.now(timezone.utc),
            )
            session.add(db_p)
            db_proposals.append(db_p)
        await session.flush()

        # 6. No proposals passed → silence
        if not passed:
            decision = Decision(
                event_id=trigger_event_id,
                customer_id=customer_id,
                tenant_id=tenant_id,
                decision="silence",
                reason_log={"passed": 0, "rejected": rejected},
                created_at=datetime.now(timezone.utc),
            )
            session.add(decision)
            await session.flush()
            return {"decision": "silence", "reason_log": {"rejected": rejected}}

        # 7. Arbitration — pick highest scoring (priority: complaint > service > document > others)
        priority_order = ["complaint_followup", "service_reminder", "document_alert", "care_checkin", "offer", "tradein_offer"]
        winner = max(passed, key=lambda p: (priority_order.index(p.action_type) if p.action_type in priority_order else 99) * -1 or p.score)

        # Find the matching DB proposal
        winning_db = next(
            (db for db in db_proposals if db.agent_name == winner.agent_name and db.action_type == winner.action_type),
            None,
        )

        decision = Decision(
            event_id=trigger_event_id,
            customer_id=customer_id,
            tenant_id=tenant_id,
            decision="send",
            winning_proposal_id=winning_db.id if winning_db else None,
            reason_log={"winner": winner.agent_name, "score": winner.score, "passed_count": len(passed)},
            created_at=datetime.now(timezone.utc),
        )
        session.add(decision)
        await session.flush()

        # 8. Queue to outbox
        idem_key = hashlib.sha256(
            f"{customer_id}:{winner.action_type}:{winner.proposed_channel}".encode()
        ).hexdigest()[:64]

        outbox = MessageOutbox(
            decision_id=decision.id,
            customer_id=customer_id,
            tenant_id=tenant_id,
            channel=winner.proposed_channel,
            content=winner.proposed_message,
            status="queued",
            idempotency_key=idem_key,
            created_at=datetime.now(timezone.utc),
        )
        session.add(outbox)
        await session.flush()

        return {
            "decision": "send",
            "agent": winner.agent_name,
            "action_type": winner.action_type,
            "channel": winner.proposed_channel,
            "message_preview": winner.proposed_message[:120],
            "score": winner.score,
            "outbox_id": str(outbox.id),
        }
