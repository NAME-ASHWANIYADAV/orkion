"""Model layer tests — verify ORM models have the expected fields."""
import pytest


def test_case_model_fields():
    from app.models.ai import Case
    mapper = Case.__mapper__
    cols = {c.key for c in mapper.columns}
    assert "title" in cols
    assert "description" in cols
    assert "status" in cols
    assert "priority" in cols
    assert "tenant_id" in cols
    assert "customer_id" in cols


def test_loyalty_model_fields():
    from app.models.ai import LoyaltyAccount, LoyaltyLedger
    la_cols = {c.key for c in LoyaltyAccount.__mapper__.columns}
    assert "tier" in la_cols
    assert "points_balance" in la_cols
    assert "lifetime_points" in la_cols

    ll_cols = {c.key for c in LoyaltyLedger.__mapper__.columns}
    assert "event_type" in ll_cols
    assert "points" in ll_cols
    assert "idempotency_key" in ll_cols


def test_workshop_slot_model_fields():
    from app.models.service import WorkshopSlot
    cols = {c.key for c in WorkshopSlot.__mapper__.columns}
    assert "slot_date" in cols
    assert "slot_time" in cols
    assert "duration_minutes" in cols
    assert "is_available" in cols
    # capacity was removed — confirm it's absent
    assert "capacity" not in cols


def test_document_model_fields():
    from app.models.document import Document
    cols = {c.key for c in Document.__mapper__.columns}
    assert "expires_at" in cols
    assert "original_filename" in cols
    assert "file_path" in cols
    assert "doc_type" in cols
    # Legacy field names should NOT exist
    assert "expiry_date" not in cols
    assert "file_name" not in cols


def test_vehicle_model_has_model_relation():
    from app.models.vehicle import Vehicle
    assert hasattr(Vehicle, "vehicle_model")


def test_repair_order_fields():
    from app.models.service import RepairOrder
    cols = {c.key for c in RepairOrder.__mapper__.columns}
    assert "service_type" in cols
    assert "close_date" in cols
    assert "odometer_in" in cols
    assert "notes" in cols
    # Legacy fields should NOT exist
    assert "ro_type" not in cols
    assert "closed_date" not in cols
    assert "mileage_in" not in cols
