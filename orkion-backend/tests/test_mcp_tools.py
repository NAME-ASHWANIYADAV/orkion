"""Unit tests for MCP tool data transformations."""
import pytest
from datetime import date
from app.ai.mcp_tools import offers_get_for_customer, valuation_estimate_mock, _next_tier_threshold


class TestOffersGetForCustomer:
    def test_highway_driver_gets_tyre_offer(self):
        twin = {"avg_daily_km": 60, "warranty_stage": "active"}
        offers = offers_get_for_customer(twin)
        types = [o["type"] for o in offers]
        assert "accessory" in types  # highway tyre protection

    def test_low_mileage_no_highway_offer(self):
        twin = {"avg_daily_km": 15, "warranty_stage": "active"}
        offers = offers_get_for_customer(twin)
        # No highway offers for low-mileage driver
        assert all(o.get("id") != "offer-highway-tyre" for o in offers)

    def test_expiring_warranty_gets_extension_offer(self):
        twin = {"avg_daily_km": 20, "warranty_stage": "expiring_soon", "warranty_days_remaining": 20}
        offers = offers_get_for_customer(twin)
        ids = [o["id"] for o in offers]
        assert "offer-extended-warranty" in ids

    def test_all_offers_have_required_fields(self):
        twin = {"avg_daily_km": 60, "warranty_stage": "expiring_soon", "warranty_days_remaining": 10}
        offers = offers_get_for_customer(twin)
        for offer in offers:
            assert "id" in offer
            assert "type" in offer
            assert "title" in offer
            assert "relevance_score" in offer


class TestValuationEstimate:
    def test_new_vehicle_higher_value(self):
        new_v = {"delivery_date": str(date.today().replace(year=date.today().year - 1))}
        old_v = {"delivery_date": str(date.today().replace(year=date.today().year - 4))}
        new_val = valuation_estimate_mock(new_v, 10000)
        old_val = valuation_estimate_mock(old_v, 80000)
        assert new_val["estimated_high"] > old_val["estimated_high"]

    def test_high_mileage_lowers_value(self):
        v = {"delivery_date": str(date.today().replace(year=date.today().year - 2))}
        low_km = valuation_estimate_mock(v, 10000)
        high_km = valuation_estimate_mock(v, 200000)
        assert low_km["estimated_high"] > high_km["estimated_high"]

    def test_returns_required_fields(self):
        v = {"delivery_date": "2023-01-01"}
        result = valuation_estimate_mock(v, 50000)
        assert "estimated_low" in result
        assert "estimated_high" in result
        assert "source" in result
        assert result["estimated_low"] <= result["estimated_high"]

    def test_handles_missing_delivery_date(self):
        result = valuation_estimate_mock({}, 30000)
        assert result["estimated_high"] > 0


class TestNextTierThreshold:
    def test_bronze_threshold(self):
        assert _next_tier_threshold("bronze") == 1000

    def test_silver_threshold(self):
        assert _next_tier_threshold("silver") == 5000

    def test_gold_threshold(self):
        assert _next_tier_threshold("gold") == 99999

    def test_unknown_defaults_to_bronze(self):
        assert _next_tier_threshold("platinum") == 1000
