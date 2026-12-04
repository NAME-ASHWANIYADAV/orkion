import uuid
from datetime import date
from enum import Enum as PyEnum
from typing import TYPE_CHECKING

from sqlalchemy import Date, Enum, Float, ForeignKey, Integer, Numeric, String, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin, UUIDMixin

if TYPE_CHECKING:
    from app.models.owner import Customer
    from app.models.service import RepairOrder, Appointment
    from app.models.document import Document


class FuelType(str, PyEnum):
    petrol = "petrol"
    diesel = "diesel"
    cng = "cng"
    electric = "electric"
    hybrid = "hybrid"


class Transmission(str, PyEnum):
    manual = "manual"
    automatic = "automatic"


class OwnershipStage(str, PyEnum):
    delivery = "delivery"
    first_weeks = "first_weeks"
    routine = "routine"
    service_due = "service_due"
    warranty_ending = "warranty_ending"
    out_of_warranty = "out_of_warranty"
    replacement_window = "replacement_window"


class VehicleModel(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "vehicle_models"

    make: Mapped[str] = mapped_column(String(100), nullable=False)
    model: Mapped[str] = mapped_column(String(100), nullable=False)
    variant: Mapped[str] = mapped_column(String(100), nullable=True)
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    fuel_type: Mapped[FuelType] = mapped_column(Enum(FuelType), default=FuelType.petrol)
    transmission: Mapped[Transmission] = mapped_column(Enum(Transmission), default=Transmission.manual)

    vehicles: Mapped[list["Vehicle"]] = relationship("Vehicle", back_populates="vehicle_model")


class Vehicle(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "vehicles"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False, index=True
    )
    customer_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False, index=True
    )
    vehicle_model_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("vehicle_models.id"), nullable=False
    )
    vin: Mapped[str] = mapped_column(String(17), unique=True, nullable=False, index=True)
    reg_number: Mapped[str | None] = mapped_column(String(20), nullable=True)
    color: Mapped[str | None] = mapped_column(String(50), nullable=True)
    purchase_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    delivery_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    odometer_at_delivery: Mapped[int] = mapped_column(Integer, default=0)
    estimated_daily_km: Mapped[float] = mapped_column(Float, default=20.0)
    ownership_stage: Mapped[OwnershipStage] = mapped_column(
        Enum(OwnershipStage), default=OwnershipStage.routine
    )
    warranty_expiry_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    warranty_distance_km: Mapped[int | None] = mapped_column(Integer, nullable=True)

    customer: Mapped["Customer"] = relationship("Customer", back_populates="vehicles")
    vehicle_model: Mapped["VehicleModel"] = relationship("VehicleModel", back_populates="vehicles")
    repair_orders: Mapped[list["RepairOrder"]] = relationship("RepairOrder", back_populates="vehicle")
    appointments: Mapped[list["Appointment"]] = relationship("Appointment", back_populates="vehicle")
    documents: Mapped[list["Document"]] = relationship("Document", back_populates="vehicle")
    deal: Mapped["Deal | None"] = relationship("Deal", back_populates="vehicle", uselist=False)


class Deal(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "deals"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False, index=True
    )
    vehicle_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("vehicles.id"), nullable=False, unique=True
    )
    customer_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("customers.id"), nullable=False, index=True
    )
    salesperson_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff_users.id"), nullable=True
    )
    sale_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    sale_price: Mapped[float | None] = mapped_column(Numeric(12, 2), nullable=True)
    loan_amount: Mapped[float | None] = mapped_column(Numeric(12, 2), nullable=True)
    loan_outstanding: Mapped[float | None] = mapped_column(Numeric(12, 2), nullable=True)

    vehicle: Mapped["Vehicle"] = relationship("Vehicle", back_populates="deal")
