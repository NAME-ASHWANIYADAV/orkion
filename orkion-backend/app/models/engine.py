"""ORM models for the tables migration 0003 adds.

These back the parts of the ideation spec the build-vs-ideation audit found
missing: recalls matched by VIN, trip summaries, part readings, an append-only
consent ledger, KPI snapshots per arm, a rewards catalogue, staff tasks, offer
rules and live offers, case status history, per-tenant settings, cached
weather and push tokens.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime, time

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    Numeric,
    String,
    Text,
    Time,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDMixin


def _now() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


# --------------------------------------------------------------------- recalls


class Recall(Base, UUIDMixin):
    """A manufacturer campaign. Matched to cars by make, model and year."""

    __tablename__ = "recalls"

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    code: Mapped[str] = mapped_column(String(50), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    severity: Mapped[str] = mapped_column(String(20), default="normal")
    affected_make: Mapped[str | None] = mapped_column(String(100), nullable=True)
    affected_model: Mapped[str | None] = mapped_column(String(100), nullable=True)
    year_from: Mapped[int | None] = mapped_column(Integer, nullable=True)
    year_to: Mapped[int | None] = mapped_column(Integer, nullable=True)
    remedy: Mapped[str | None] = mapped_column(Text, nullable=True)
    labour_hours: Mapped[float | None] = mapped_column(Float, nullable=True)
    issued_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = _now()


class VehicleRecall(Base, UUIDMixin):
    """One campaign against one car, sent once."""

    __tablename__ = "vehicle_recalls"
    __table_args__ = (UniqueConstraint("recall_id", "vehicle_id", name="uq_vehicle_recall"),)

    recall_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("recalls.id"), nullable=False)
    vehicle_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("vehicles.id"), nullable=False)
    customer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="open")
    notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    booked_appointment_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = _now()


# ----------------------------------------------------------------------- trips


class Trip(Base, UUIDMixin):
    """A drive summary. Raw GPS never leaves the phone; this is the summary."""

    __tablename__ = "trips"

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    customer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False)
    vehicle_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("vehicles.id"), nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    distance_km: Mapped[float] = mapped_column(Float, default=0.0)
    duration_min: Mapped[int] = mapped_column(Integer, default=0)
    slow_traffic_min: Mapped[int] = mapped_column(Integer, default=0)
    highway_ratio: Mapped[float] = mapped_column(Float, default=0.0)
    rough_score: Mapped[float] = mapped_column(Float, default=0.0)
    hard_braking_events: Mapped[int] = mapped_column(Integer, default=0)
    start_label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    end_label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    polyline: Mapped[str | None] = mapped_column(Text, nullable=True)
    source: Mapped[str] = mapped_column(String(20), default="simulated")
    created_at: Mapped[datetime] = _now()


# --------------------------------------------------------------- part readings


class PartReading(Base, UUIDMixin):
    """A measured value for one part, taken at a workshop visit."""

    __tablename__ = "part_readings"

    vehicle_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("vehicles.id"), nullable=False)
    repair_order_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("repair_orders.id"), nullable=True
    )
    part_key: Mapped[str] = mapped_column(String(50), nullable=False)
    value: Mapped[float] = mapped_column(Float, nullable=False)
    unit: Mapped[str] = mapped_column(String(10), default="mm")
    odometer_km: Mapped[int | None] = mapped_column(Integer, nullable=True)
    measured_on: Mapped[date] = mapped_column(Date, nullable=False)
    created_at: Mapped[datetime] = _now()


# -------------------------------------------------------------- consent ledger


class Consent(Base, UUIDMixin):
    """Append-only. A withdrawal is a new row, never an update."""

    __tablename__ = "consents"

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    customer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False)
    purpose: Mapped[str] = mapped_column(String(40), nullable=False)
    channel: Mapped[str | None] = mapped_column(String(20), nullable=True)
    granted: Mapped[bool] = mapped_column(Boolean, nullable=False)
    source: Mapped[str] = mapped_column(String(40), default="app")
    notice_version: Mapped[str] = mapped_column(String(20), default="1.0")
    created_at: Mapped[datetime] = _now()


# -------------------------------------------------------------- KPI snapshots


class KpiSnapshot(Base, UUIDMixin):
    """One frozen month per arm. A closed month never changes."""

    __tablename__ = "kpi_snapshots"
    __table_args__ = (UniqueConstraint("tenant_id", "period_month", "arm", name="uq_kpi_period_arm"),)

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    period_month: Mapped[str] = mapped_column(String(7), nullable=False)
    arm: Mapped[str] = mapped_column(String(10), nullable=False)
    metrics_json: Mapped[dict] = mapped_column(JSON, default=dict)
    frozen: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = _now()


# --------------------------------------------------------------------- rewards


class Reward(Base, UUIDMixin):
    __tablename__ = "rewards"

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    code: Mapped[str] = mapped_column(String(50), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    points_cost: Mapped[int] = mapped_column(Integer, nullable=False)
    category: Mapped[str] = mapped_column(String(40), default="service")
    min_tier: Mapped[str] = mapped_column(String(20), default="bronze")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = _now()


class Redemption(Base, UUIDMixin):
    __tablename__ = "redemptions"

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    customer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False)
    reward_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("rewards.id"), nullable=False)
    points_spent: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="issued")
    voucher_code: Mapped[str | None] = mapped_column(String(40), nullable=True)
    applied_appointment_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    created_at: Mapped[datetime] = _now()


# ----------------------------------------------------------------- staff tasks


class StaffTask(Base, UUIDMixin):
    """Work for a person: a hand-off, a trade-in lead, a call, a follow-up."""

    __tablename__ = "staff_tasks"
    __table_args__ = (UniqueConstraint("supersede_key", name="uq_staff_tasks_supersede"),)

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    store_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("stores.id"), nullable=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("customers.id"), nullable=True)
    vehicle_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("vehicles.id"), nullable=True)
    case_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("cases.id"), nullable=True)
    conversation_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("conversations.id"), nullable=True
    )
    task_type: Mapped[str] = mapped_column(String(30), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    payload_json: Mapped[dict] = mapped_column(JSON, default=dict)
    priority: Mapped[str] = mapped_column(String(10), default="normal")
    assigned_role: Mapped[str | None] = mapped_column(String(30), nullable=True)
    assigned_to_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff_users.id"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(20), default="open")
    outcome: Mapped[str | None] = mapped_column(String(40), nullable=True)
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    snooze_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    supersede_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = _now()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


# --------------------------------------------------------- offer rules, offers


class OfferRule(Base, UUIDMixin):
    """Dealer-editable: signal in, accessory and reason out."""

    __tablename__ = "offer_rules"
    __table_args__ = (UniqueConstraint("tenant_id", "rule_code", name="uq_offer_rule_code"),)

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    rule_code: Mapped[str] = mapped_column(String(50), nullable=False)
    signal: Mapped[str] = mapped_column(String(50), nullable=False)
    accessory_name: Mapped[str] = mapped_column(String(255), nullable=False)
    accessory_sku: Mapped[str | None] = mapped_column(String(50), nullable=True)
    price: Mapped[float | None] = mapped_column(Numeric(10, 2), nullable=True)
    reason_template: Mapped[str] = mapped_column(Text, nullable=False)
    priority: Mapped[int] = mapped_column(Integer, default=50)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = _now()


class Offer(Base, UUIDMixin):
    """One live offer per owner at a time."""

    __tablename__ = "offers"
    __table_args__ = (UniqueConstraint("supersede_key", name="uq_offers_supersede"),)

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    customer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False)
    vehicle_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("vehicles.id"), nullable=True)
    rule_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("offer_rules.id"), nullable=True)
    decision_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    body: Mapped[str | None] = mapped_column(Text, nullable=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    price: Mapped[float | None] = mapped_column(Numeric(10, 2), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="live")
    supersede_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    fitted_appointment_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    payment_link: Mapped[str | None] = mapped_column(String(255), nullable=True)
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = _now()


# ----------------------------------------------------------- case status history


class CaseEvent(Base, UUIDMixin):
    __tablename__ = "case_events"

    case_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("cases.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    actor_type: Mapped[str] = mapped_column(String(20), default="system")
    actor_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = _now()


# ------------------------------------------------------------- tenant settings


class TenantSetting(Base, UUIDMixin):
    """Per-dealer configuration: season calendar, demo clock, reminder lead days."""

    __tablename__ = "tenant_settings"
    __table_args__ = (UniqueConstraint("tenant_id", "key", name="uq_tenant_setting"),)

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    key: Mapped[str] = mapped_column(String(60), nullable=False)
    value_json: Mapped[dict] = mapped_column(JSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


# --------------------------------------------------------------------- weather


class WeatherOutlook(Base, UUIDMixin):
    __tablename__ = "weather_outlooks"
    __table_args__ = (UniqueConstraint("city", name="uq_weather_city"),)

    tenant_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=True)
    city: Mapped[str] = mapped_column(String(100), nullable=False)
    forecast_json: Mapped[dict] = mapped_column(JSON, default=dict)
    fetched_at: Mapped[datetime] = _now()


# ----------------------------------------------------------------- push tokens


class PushToken(Base, UUIDMixin):
    __tablename__ = "push_tokens"
    __table_args__ = (UniqueConstraint("token", name="uq_push_token"),)

    customer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False)
    token: Mapped[str] = mapped_column(String(255), nullable=False)
    platform: Mapped[str] = mapped_column(String(20), default="android")
    created_at: Mapped[datetime] = _now()
