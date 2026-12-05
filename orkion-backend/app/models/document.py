import uuid
from datetime import date, datetime
from enum import Enum as PyEnum
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, Date, DateTime, Enum, Float, ForeignKey, JSON, String, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin, UUIDMixin

if TYPE_CHECKING:
    from app.models.owner import Customer
    from app.models.vehicle import Vehicle


class DocType(str, PyEnum):
    registration = "registration"
    insurance = "insurance"
    puc = "puc"
    warranty_card = "warranty_card"
    fastag = "fastag"
    other = "other"


class Document(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "documents"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False, index=True
    )
    customer_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False, index=True
    )
    vehicle_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("vehicles.id"), nullable=True, index=True
    )
    doc_type: Mapped[DocType] = mapped_column(Enum(DocType), nullable=False)
    file_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    original_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    expires_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    ocr_data_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    issuer: Mapped[str | None] = mapped_column(String(255), nullable=True)
    doc_number: Mapped[str | None] = mapped_column(String(100), nullable=True)
    ocr_confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    verified: Mapped[bool] = mapped_column(Boolean, default=False)

    customer: Mapped["Customer"] = relationship("Customer")
    vehicle: Mapped["Vehicle | None"] = relationship("Vehicle", back_populates="documents")
