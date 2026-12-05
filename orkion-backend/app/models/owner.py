import uuid
from enum import Enum as PyEnum
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, Enum, Float, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin, UUIDMixin

if TYPE_CHECKING:
    from app.models.vehicle import Vehicle
    from app.models.tenant import Tenant
    from app.models.auth import RefreshToken


class PreferredChannel(str, PyEnum):
    whatsapp = "whatsapp"
    email = "email"
    sms = "sms"
    push = "push"


class OwnerAccount(Base, UUIDMixin, TimestampMixin):
    """Global identity — not tenant-scoped."""
    __tablename__ = "owner_accounts"

    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    hashed_password: Mapped[str] = mapped_column(String(255), nullable=False)
    full_name: Mapped[str] = mapped_column(String(255), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)

    customers: Mapped[list["Customer"]] = relationship("Customer", back_populates="owner_account")
    refresh_tokens: Mapped[list["RefreshToken"]] = relationship(
        "RefreshToken", back_populates="owner_account"
    )


class Customer(Base, UUIDMixin, TimestampMixin):
    """Tenant-scoped relationship between an owner and a dealer group."""
    __tablename__ = "customers"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False, index=True
    )
    owner_account_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("owner_accounts.id"), nullable=False, index=True
    )
    preferred_channel: Mapped[PreferredChannel] = mapped_column(
        Enum(PreferredChannel), default=PreferredChannel.email
    )
    preferred_language: Mapped[str] = mapped_column(String(10), default="en")
    marketing_consent: Mapped[bool] = mapped_column(Boolean, default=False)
    service_consent: Mapped[bool] = mapped_column(Boolean, default=True)
    driving_insights_consent: Mapped[bool] = mapped_column(Boolean, default=False)
    address: Mapped[str | None] = mapped_column(String(500), nullable=True)
    city: Mapped[str | None] = mapped_column(String(100), nullable=True)
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    quiet_hours_start: Mapped[int] = mapped_column(Integer, default=21)
    quiet_hours_end: Mapped[int] = mapped_column(Integer, default=8)
    topics_json: Mapped[dict] = mapped_column(JSON, default=dict)
    consent_whatsapp: Mapped[bool] = mapped_column(Boolean, default=True)
    consent_email: Mapped[bool] = mapped_column(Boolean, default=True)
    consent_sms: Mapped[bool] = mapped_column(Boolean, default=True)
    consent_push: Mapped[bool] = mapped_column(Boolean, default=True)

    owner_account: Mapped["OwnerAccount"] = relationship("OwnerAccount", back_populates="customers")
    vehicles: Mapped[list["Vehicle"]] = relationship("Vehicle", back_populates="customer")
