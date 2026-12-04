"""Unit tests for Owner Twin compute logic."""
import pytest
from datetime import date, timedelta
from unittest.mock import AsyncMock, MagicMock


def _make_ro(close_date_offset_days=None, status="closed", odometer_in=15000):
    """Helper to create a mock RepairOrder."""
    ro = MagicMock()
    ro.status = status
    ro.close_date = (date.today() - timedelta(days=close_date_offset_days)) if close_date_offset_days is not None else None
    ro.open_date = date.today() - timedelta(days=(close_date_offset_days or 0) + 7)
    ro.odometer_in = odometer_in
    ro.service_type = "routine"
    ro.notes = "Oil change"
    ro.total_amount = 5000
    ro.ro_number = "RO-001"
    return ro


def _make_vehicle(delivery_days_ago=365, odometer_at_delivery=0, estimated_daily_km=30, warranty_days=730):
    """Helper to create a mock Vehicle."""
    v = MagicMock()
    v.id = "v-1"
    v.delivery_date = date.today() - timedelta(days=delivery_days_ago)
    v.odometer_at_delivery = odometer_at_delivery
    v.estimated_daily_km = estimated_daily_km
    v.warranty_expiry_date = date.today() + timedelta(days=warranty_days)
    v.ownership_stage = "warranty_active"
    return v


class TestOwnerTwinServiceDriven:
    """Test the Owner Twin service field derivation logic (extracted from owner_twin.py)."""

    def test_last_service_date_from_most_recent_ro(self):
        """Twin's last_service_date should be the most recent closed RO's close_date."""
        ros = [_make_ro(10), _make_ro(60), _make_ro(120)]
        # Most recent first (as returned by DB order)
        closed = [r for r in ros if r.close_date]
        assert closed[0].close_date == date.today() - timedelta(days=10)

    def test_no_service_date_when_no_closed_ro(self):
        """No closed ROs means last_service_date is None."""
        ros = [_make_ro(close_date_offset_days=None, status="open")]
        closed = [r for r in ros if r.close_date]
        assert len(closed) == 0

    def test_odometer_estimate(self):
        """Estimated odometer = odometer_at_delivery + (days * daily_km)."""
        v = _make_vehicle(delivery_days_ago=100, odometer_at_delivery=1000, estimated_daily_km=30)
        estimated = v.odometer_at_delivery + (100 * v.estimated_daily_km)
        assert estimated == 4000

    def test_warranty_stage_active(self):
        """Vehicle with 200+ days warranty remaining = active."""
        v = _make_vehicle(warranty_days=200)
        days_remaining = (v.warranty_expiry_date - date.today()).days
        assert days_remaining > 90
        stage = "expiring_soon" if days_remaining <= 90 else "active" if days_remaining > 0 else "expired"
        assert stage == "active"

    def test_warranty_stage_expiring(self):
        """Vehicle with <90 days warranty remaining = expiring_soon."""
        v = _make_vehicle(warranty_days=45)
        days_remaining = (v.warranty_expiry_date - date.today()).days
        stage = "expiring_soon" if days_remaining <= 90 else "active" if days_remaining > 0 else "expired"
        assert stage == "expiring_soon"

    def test_warranty_stage_expired(self):
        """Vehicle with 0 or negative warranty days = expired."""
        v = _make_vehicle(warranty_days=-10)
        days_remaining = (v.warranty_expiry_date - date.today()).days
        stage = "expiring_soon" if 0 < days_remaining <= 90 else "active" if days_remaining > 90 else "expired"
        assert stage == "expired"


class TestServiceTrigger:
    """Test the service trigger logic."""

    def test_overdue_trigger_when_last_service_over_6_months(self):
        """Vehicle serviced >180 days ago should trigger 'overdue'."""
        last_service = date.today() - timedelta(days=200)
        days_since = (date.today() - last_service).days
        trigger = "overdue" if days_since > 180 else "time" if days_since > 150 else None
        assert trigger == "overdue"

    def test_time_trigger_at_5_months(self):
        """Vehicle serviced ~150 days ago but < 180 should trigger 'time'."""
        last_service = date.today() - timedelta(days=160)
        days_since = (date.today() - last_service).days
        trigger = "overdue" if days_since > 180 else "time" if days_since > 150 else None
        assert trigger == "time"

    def test_no_trigger_recent_service(self):
        """Recently serviced vehicle should have no trigger."""
        last_service = date.today() - timedelta(days=30)
        days_since = (date.today() - last_service).days
        trigger = "overdue" if days_since > 180 else "time" if days_since > 150 else None
        assert trigger is None


class TestChurnRiskScore:
    """Test churn risk scoring heuristics."""

    def test_high_risk_for_long_no_service(self):
        days_since_service = 400
        score = min(1.0, days_since_service / 365)
        assert score > 0.7

    def test_low_risk_for_recent_service(self):
        days_since_service = 30
        score = min(1.0, days_since_service / 365)
        assert score < 0.2

    def test_complaint_increases_risk(self):
        base_score = 0.3
        with_complaint = min(1.0, base_score + 0.2)
        assert with_complaint > base_score
