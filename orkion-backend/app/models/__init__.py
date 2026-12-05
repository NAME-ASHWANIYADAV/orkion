# Import all models so Alembic can see them
from app.models.tenant import Tenant  # noqa
from app.models.store import Store  # noqa
from app.models.staff import StaffUser  # noqa
from app.models.owner import OwnerAccount, Customer  # noqa
from app.models.auth import RefreshToken  # noqa
from app.models.vehicle import VehicleModel, Vehicle, Deal  # noqa
from app.models.service import RepairOrder, WorkshopSlot, Appointment  # noqa
from app.models.document import Document  # noqa
from app.models.events import Event, AuditLog  # noqa
from app.models.ai import (  # noqa
    OwnerTwin, Conversation, Message, Case,
    LoyaltyAccount, LoyaltyLedger,
    Proposal, Decision, MessageOutbox, Valuation,
)
from app.models.engine import (  # noqa
    Recall, VehicleRecall, Trip, PartReading, Consent, KpiSnapshot,
    Reward, Redemption, StaffTask, OfferRule, Offer, CaseEvent,
    TenantSetting, WeatherOutlook, PushToken,
)
