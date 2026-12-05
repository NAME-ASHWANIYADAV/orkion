import uuid
from datetime import date, datetime, time
from enum import Enum as PyEnum
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, Date, DateTime, Enum, Float, ForeignKey, Integer, JSON, Numeric, String, Text, Time
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin, UUIDMixin

if TYPE_CHECKING:
    from app.models.vehicle import Vehicle
    from app.models.store import Store
    from app.models.owner import Customer


class RepairOrderStatus(str, PyEnum):
    open = "open"
    in_progress = "in_progress"
    waiting_parts = "waiting_parts"
    ready = "ready"
    closed = "closed"
    cancelled = "cancelled"


class ServiceType(str, PyEnum):
    routine = "routine"
    warranty = "warranty"
    repair = "repair"
    recall = "recall"
    inspection = "inspection"


class AppointmentStatus(str, PyEnum):
    pending = "pending"
    confirmed = "confirmed"
    cancelled = "cancelled"
    completed = "completed"
    no_show = "no_show"


class RepairOrder(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "repair_orders"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False, index=True
    )
    vehicle_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("vehicles.id"), nullable=False, index=True
    )
    store_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("stores.id"), nullable=False, index=True
    )
    ro_number: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    status: Mapped[RepairOrderStatus] = mapped_column(Enum(RepairOrderStatus), default=RepairOrderStatus.open)
    service_type: Mapped[ServiceType] = mapped_column(Enum(ServiceType), default=ServiceType.routine)
    open_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    close_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    odometer_in: Mapped[int | None] = mapped_column(Integer, nullable=True)
    total_amount: Mapped[float | None] = mapped_column(Numeric(10, 2), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    vehicle: Mapped["Vehicle"] = relationship("Vehicle", back_populates="repair_orders")
    store: Mapped["Store"] = relationship("Store", back_populates="repair_orders")


class WorkshopSlot(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "workshop_slots"

    store_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("stores.id"), nullable=False, index=True
    )
    slot_date: Mapped[date] = mapped_column(Date, nullable=False)
    slot_time: Mapped[time] = mapped_column(Time, nullable=False)
    duration_minutes: Mapped[int] = mapped_column(Integer, default=60)
    is_available: Mapped[bool] = mapped_column(Boolean, default=True)

    store: Mapped["Store"] = relationship("Store", back_populates="workshop_slots")
    appointments: Mapped[list["Appointment"]] = relationship("Appointment", back_populates="slot")


class Appointment(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "appointments"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False, index=True
    )
    vehicle_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("vehicles.id"), nullable=False, index=True
    )
    customer_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False, index=True
    )
    slot_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("workshop_slots.id"), nullable=False
    )
    status: Mapped[AppointmentStatus] = mapped_column(
        Enum(AppointmentStatus), default=AppointmentStatus.pending
    )
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    service_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    service_type: Mapped[str] = mapped_column(String(30), default="routine")
    benefits_json: Mapped[list] = mapped_column(JSON, default=list)
    fitting_lines_json: Mapped[list] = mapped_column(JSON, default=list)
    leave_by_time: Mapped[time | None] = mapped_column(Time, nullable=True)
    drive_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    pickup_drop: Mapped[bool] = mapped_column(Boolean, default=False)
    supersede_key: Mapped[str | None] = mapped_column(String(255), nullable=True)

    vehicle: Mapped["Vehicle"] = relationship("Vehicle", back_populates="appointments")
    slot: Mapped["WorkshopSlot"] = relationship("WorkshopSlot", back_populates="appointments")
