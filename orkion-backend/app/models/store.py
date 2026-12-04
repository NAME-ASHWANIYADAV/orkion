import uuid
from typing import TYPE_CHECKING

from sqlalchemy import ForeignKey, String
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin, UUIDMixin

if TYPE_CHECKING:
    from app.models.tenant import Tenant
    from app.models.staff import StaffUser
    from app.models.service import WorkshopSlot, RepairOrder


class Store(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "stores"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    address: Mapped[str] = mapped_column(String(500), nullable=True)
    city: Mapped[str] = mapped_column(String(100), nullable=True)
    timezone: Mapped[str] = mapped_column(String(50), default="Asia/Kolkata")

    tenant: Mapped["Tenant"] = relationship("Tenant", back_populates="stores")
    staff_users: Mapped[list["StaffUser"]] = relationship("StaffUser", back_populates="store")
    workshop_slots: Mapped[list["WorkshopSlot"]] = relationship("WorkshopSlot", back_populates="store")
    repair_orders: Mapped[list["RepairOrder"]] = relationship("RepairOrder", back_populates="store")
