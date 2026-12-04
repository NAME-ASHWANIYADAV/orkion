"""Unit tests for AI agents — pure logic, no DB required."""
import pytest
from app.ai.agents import ServiceAgent, SalesAgent, OffersAgent, SupportAgent, DocumentsAgent, CareAgent
from datetime import date, timedelta


CUSTOMER = {
    "id": "cust-1",
    "full_name": "Rahul Sharma",
    "email": "rahul@test.com",
    "preferred_channel": "whatsapp",
    "marketing_consent": True,
    "service_consent": True,
    "driving_insights_consent": True,
}

TWIN_NO_TRIGGER = {
    "avg_daily_km": 30,
    "estimated_odometer_km": 25000,
    "service_trigger": None,
    "next_service_due_date": None,
    "next_service_due_km": None,
    "warranty_stage": "active",
    "warranty_days_remaining": 180,
    "churn_risk_score": 0.2,
    "loyalty_tier": "bronze",
    "loyalty_points": 100,
    "has_open_complaint": False,
    "in_workshop": False,
    "holdout_group": False,
    "response_rate": 0.8,
}

TWIN_SERVICE_DUE = {**TWIN_NO_TRIGGER, "service_trigger": "time", "next_service_due_date": str(date.today() + timedelta(days=20))}
TWIN_OVERDUE = {**TWIN_NO_TRIGGER, "service_trigger": "overdue"}
TWIN_WARRANTY_EXPIRING = {**TWIN_NO_TRIGGER, "warranty_stage": "expiring_soon", "warranty_days_remaining": 25}
TWIN_OPEN_COMPLAINT = {**TWIN_NO_TRIGGER, "has_open_complaint": True}

VEHICLE = {
    "id": "v-1",
    "vin": "MA3TEST1234",
    "delivery_date": str(date.today() - timedelta(days=800)),  # ~26 months
    "warranty_expiry_date": str(date.today() + timedelta(days=200)),
    "estimated_daily_km": 30,
}

VALUATION = {"estimated_low": 850000, "estimated_high": 1050000, "source": "mock"}

OFFERS = [{"id": "o1", "type": "service", "title": "Oil change", "description": "Synthetic oil upgrade", "relevance_score": 0.82}]


class TestServiceAgent:
    def test_returns_none_when_no_trigger(self):
        agent = ServiceAgent()
        assert agent.evaluate(CUSTOMER, TWIN_NO_TRIGGER, VEHICLE, []) is None

    def test_returns_proposal_when_service_due(self):
        agent = ServiceAgent()
        result = agent.evaluate(CUSTOMER, TWIN_SERVICE_DUE, VEHICLE, [])
        assert result is not None
        assert result.action_type == "service_reminder"
        assert result.score >= 0.7
        assert "Rahul" in result.proposed_message

    def test_overdue_has_highest_score(self):
        agent = ServiceAgent()
        overdue = agent.evaluate(CUSTOMER, TWIN_OVERDUE, VEHICLE, [])
        due = agent.evaluate(CUSTOMER, TWIN_SERVICE_DUE, VEHICLE, [])
        assert overdue.score > due.score

    def test_slot_hint_in_message(self):
        agent = ServiceAgent()
        slots = [{"date": "2027-01-10", "time": "09:00:00", "duration_minutes": 60}]
        result = agent.evaluate(CUSTOMER, TWIN_SERVICE_DUE, VEHICLE, slots)
        assert "2027-01-10" in result.proposed_message


class TestSalesAgent:
    def test_requires_marketing_consent(self):
        agent = SalesAgent()
        no_consent = {**CUSTOMER, "marketing_consent": False}
        assert agent.evaluate(no_consent, TWIN_NO_TRIGGER, VEHICLE, VALUATION) is None

    def test_requires_24_months_ownership(self):
        agent = SalesAgent()
        new_vehicle = {**VEHICLE, "delivery_date": str(date.today() - timedelta(days=100))}
        assert agent.evaluate(CUSTOMER, TWIN_NO_TRIGGER, new_vehicle, VALUATION) is None

    def test_returns_proposal_for_eligible(self):
        agent = SalesAgent()
        result = agent.evaluate(CUSTOMER, TWIN_NO_TRIGGER, VEHICLE, VALUATION)
        assert result is not None
        assert result.action_type == "tradein_offer"
        assert "₹" in result.proposed_message


class TestOffersAgent:
    def test_returns_none_without_consent(self):
        agent = OffersAgent()
        no_consent = {**CUSTOMER, "marketing_consent": False}
        assert agent.evaluate(no_consent, TWIN_NO_TRIGGER, OFFERS) is None

    def test_returns_none_with_empty_offers(self):
        agent = OffersAgent()
        assert agent.evaluate(CUSTOMER, TWIN_NO_TRIGGER, []) is None

    def test_returns_top_offer(self):
        agent = OffersAgent()
        multi = [
            {"id": "o1", "type": "service", "description": "Oil offer", "relevance_score": 0.5},
            {"id": "o2", "type": "warranty", "description": "Warranty offer", "relevance_score": 0.9},
        ]
        result = agent.evaluate(CUSTOMER, TWIN_NO_TRIGGER, multi)
        assert result is not None
        assert "Warranty offer" in result.proposed_message


class TestSupportAgent:
    def test_returns_none_without_complaint(self):
        agent = SupportAgent()
        assert agent.evaluate(CUSTOMER, TWIN_NO_TRIGGER) is None

    def test_returns_proposal_with_open_complaint(self):
        agent = SupportAgent()
        result = agent.evaluate(CUSTOMER, TWIN_OPEN_COMPLAINT)
        assert result is not None
        assert result.action_type == "complaint_followup"
        assert result.score == 0.90


class TestDocumentsAgent:
    def test_returns_none_without_service_consent(self):
        agent = DocumentsAgent()
        no_consent = {**CUSTOMER, "service_consent": False}
        assert agent.evaluate(no_consent, [{"doc_type": "puc", "days_to_expiry": 5, "is_expired": False}]) is None

    def test_returns_proposal_for_expiring_doc(self):
        agent = DocumentsAgent()
        docs = [{"doc_type": "puc", "days_to_expiry": 10, "is_expired": False}]
        result = agent.evaluate(CUSTOMER, docs)
        assert result is not None
        assert result.action_type == "document_alert"

    def test_expired_doc_higher_score(self):
        agent = DocumentsAgent()
        expired = [{"doc_type": "insurance", "days_to_expiry": -5, "is_expired": True}]
        expiring = [{"doc_type": "puc", "days_to_expiry": 20, "is_expired": False}]
        expired_result = agent.evaluate(CUSTOMER, expired)
        expiring_result = agent.evaluate(CUSTOMER, expiring)
        assert expired_result.score > expiring_result.score


class TestCareAgent:
    def test_returns_none_with_no_history(self):
        agent = CareAgent()
        assert agent.evaluate(CUSTOMER, TWIN_NO_TRIGGER, []) is None

    def test_returns_none_for_unclosed_ro(self):
        agent = CareAgent()
        history = [{"ro_number": "RO001", "status": "open", "closed_date": None}]
        assert agent.evaluate(CUSTOMER, TWIN_NO_TRIGGER, history) is None

    def test_returns_proposal_for_recent_close(self):
        agent = CareAgent()
        close_date = str(date.today() - timedelta(days=3))
        history = [{"ro_number": "RO001", "status": "closed", "closed_date": close_date}]
        result = agent.evaluate(CUSTOMER, TWIN_NO_TRIGGER, history)
        assert result is not None
        assert result.action_type == "care_checkin"

    def test_returns_none_too_old(self):
        agent = CareAgent()
        old_date = str(date.today() - timedelta(days=30))
        history = [{"ro_number": "RO001", "status": "closed", "closed_date": old_date}]
        assert agent.evaluate(CUSTOMER, TWIN_NO_TRIGGER, history) is None
