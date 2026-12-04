import uuid
from datetime import date, datetime

from pydantic import BaseModel


class VehicleModelOut(BaseModel):
    id: uuid.UUID
    make: str
    model: str
    variant: str | None
    year: int
    fuel_type: str
    transmission: str

    model_config = {"from_attributes": True}


class RepairOrderOut(BaseModel):
    id: uuid.UUID
    ro_number: str
    status: str
    service_type: str
    open_date: date | None
    close_date: date | None
    odometer_in: int | None
    total_amount: float | None
    notes: str | None

    model_config = {"from_attributes": True}


class VehicleOut(BaseModel):
    id: uuid.UUID
    vin: str
    reg_number: str | None
    color: str | None
    purchase_date: date | None
    delivery_date: date | None
    odometer_at_delivery: int
    estimated_daily_km: float
    ownership_stage: str
    warranty_expiry_date: date | None
    warranty_distance_km: int | None
    vehicle_model: VehicleModelOut

    model_config = {"from_attributes": True}


class VehicleDetailOut(VehicleOut):
    repair_orders: list[RepairOrderOut] = []
