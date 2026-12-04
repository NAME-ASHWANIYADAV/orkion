import uuid
from datetime import datetime

from pydantic import BaseModel, EmailStr


class OwnerProfile(BaseModel):
    id: uuid.UUID
    email: EmailStr
    full_name: str
    phone: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


class CustomerProfile(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    preferred_channel: str
    preferred_language: str
    marketing_consent: bool
    service_consent: bool
    driving_insights_consent: bool

    model_config = {"from_attributes": True}
