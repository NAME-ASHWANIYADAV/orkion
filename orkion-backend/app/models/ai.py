"""Phase 2 ORM models for AI engine tables."""
import uuid
from datetime import date, datetime
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Integer, JSON, Numeric, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin, UUIDMixin

if TYPE_CHECKING:
    from app.models.owner import Customer
    from app.models.vehicle import Vehicle
    from app.models.staff import StaffUser


class OwnerTwin(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "owner_twins"

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    customer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False, unique=True)
    vehicle_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("vehicles.id"), nullable=True)

    avg_daily_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    highway_ratio: Mapped[float] = mapped_column(Float, default=0.5)
    city_ratio: Mapped[float] = mapped_column(Float, default=0.5)
    traffic_intensity: Mapped[str | None] = mapped_column(String(20), nullable=True)
    rough_road_exposure: Mapped[float] = mapped_column(Float, default=0.0)

    estimated_odometer_km: Mapped[int | None] = mapped_column(Integer, nullable=True)
    odometer_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    last_service_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    next_service_due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    next_service_due_km: Mapped[int | None] = mapped_column(Integer, nullable=True)
    service_trigger: Mapped[str | None] = mapped_column(String(20), nullable=True)

    warranty_stage: Mapped[str | None] = mapped_column(String(30), nullable=True)
    warranty_days_remaining: Mapped[int | None] = mapped_column(Integer, nullable=True)

    response_rate: Mapped[float] = mapped_column(Float, default=1.0)
    last_responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    preferred_send_hour: Mapped[int | None] = mapped_column(Integer, nullable=True)
    preferred_send_dow: Mapped[int | None] = mapped_column(Integer, nullable=True)

    churn_risk_score: Mapped[float] = mapped_column(Float, default=0.0)
    clv_estimate: Mapped[float | None] = mapped_column(Numeric(12, 2), nullable=True)
    loyalty_tier: Mapped[str] = mapped_column(String(20), default="bronze")
    loyalty_points: Mapped[int] = mapped_column(Integer, default=0)

    has_open_complaint: Mapped[bool] = mapped_column(Boolean, default=False)
    stage: Mapped[str | None] = mapped_column(String(30), nullable=True)
    open_complaint_case_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    in_workshop: Mapped[bool] = mapped_column(Boolean, default=False)
    holdout_group: Mapped[bool] = mapped_column(Boolean, default=False)
    extended_json: Mapped[dict] = mapped_column(JSON, default=dict)

    customer: Mapped["Customer"] = relationship("Customer")


class Conversation(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "conversations"

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    customer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="active")
    assigned_staff_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("staff_users.id"), nullable=True)
    ai_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    held_by_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    held_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    messages: Mapped[list["Message"]] = relationship("Message", back_populates="conversation", order_by="Message.created_at")


class Message(Base, UUIDMixin):
    __tablename__ = "messages"

    conversation_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("conversations.id"), nullable=False, index=True)
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    channel: Mapped[str | None] = mapped_column(String(20), nullable=True)
    metadata_json: Mapped[dict] = mapped_column(JSON, default=dict)
    decision_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    sender_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    conversation: Mapped["Conversation"] = relationship("Conversation", back_populates="messages")


class Case(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "cases"

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    customer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False)
    conversation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("conversations.id"), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="open")
    priority: Mapped[str] = mapped_column(String(10), default="normal")
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    assigned_to_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("staff_users.id"), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    case_type: Mapped[str] = mapped_column(String(20), default="complaint")
    owner_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    vehicle_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    supersede_key: Mapped[str | None] = mapped_column(String(255), nullable=True)


class LoyaltyAccount(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "loyalty_accounts"

    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False)
    customer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False, unique=True)
    tier: Mapped[str] = mapped_column(String(20), default="bronze")
    points_balance: Mapped[int] = mapped_column(Integer, default=0)
    lifetime_points: Mapped[int] = mapped_column(Integer, default=0)

    ledger: Mapped[list["LoyaltyLedger"]] = relationship("LoyaltyLedger", back_populates="account")


class LoyaltyLedger(Base, UUIDMixin):
    __tablename__ = "loyalty_ledger"
    __table_args__ = (UniqueConstraint("idempotency_key", name="uq_loyalty_ledger_idempotency"),)

    loyalty_account_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("loyalty_accounts.id"), nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(50), nullable=False)
    points: Mapped[int] = mapped_column(Integer, nullable=False)
    description: Mapped[str | None] = mapped_column(String(255), nullable=True)
    idempotency_key: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    account: Mapped["LoyaltyAccount"] = relationship("LoyaltyAccount", back_populates="ledger")


class Proposal(Base, UUIDMixin):
    __tablename__ = "proposals"

    event_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("events.id"), nullable=True)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    agent_name: Mapped[str] = mapped_column(String(50), nullable=False)
    action_type: Mapped[str] = mapped_column(String(50), nullable=False)
    proposed_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    proposed_channel: Mapped[str | None] = mapped_column(String(20), nullable=True)
    score: Mapped[float | None] = mapped_column(Float, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="pending")
    rejection_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    supersede_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    rule_ids_json: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class Decision(Base, UUIDMixin):
    __tablename__ = "decisions"

    event_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    decision: Mapped[str] = mapped_column(String(20), nullable=False)
    winning_proposal_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    reason_log: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class MessageOutbox(Base, UUIDMixin):
    __tablename__ = "message_outbox"
    __table_args__ = (UniqueConstraint("idempotency_key", name="uq_outbox_idempotency"),)

    decision_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("decisions.id"), nullable=True)
    customer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    channel: Mapped[str] = mapped_column(String(20), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="queued")
    idempotency_key: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    supersede_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    conversation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class Valuation(Base, UUIDMixin):
    __tablename__ = "valuations"

    vehicle_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("vehicles.id"), nullable=False, index=True)
    estimated_low: Mapped[float] = mapped_column(Numeric(12, 2), nullable=False)
    estimated_high: Mapped[float] = mapped_column(Numeric(12, 2), nullable=False)
    source: Mapped[str] = mapped_column(String(50), default="mock")
    valid_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
