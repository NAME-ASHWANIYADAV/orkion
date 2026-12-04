import uuid
from typing import TYPE_CHECKING

from sqlalchemy import JSON, String, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin, UUIDMixin

if TYPE_CHECKING:
    from app.models.store import Store
    from app.models.staff import StaffUser


class Tenant(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "tenants"

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    slug: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    settings_json: Mapped[dict] = mapped_column(JSON, default=dict)

    stores: Mapped[list["Store"]] = relationship("Store", back_populates="tenant")
    staff_users: Mapped[list["StaffUser"]] = relationship("StaffUser", back_populates="tenant")
