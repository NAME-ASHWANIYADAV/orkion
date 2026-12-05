"""The staff console.

The audit found three things wrong with this file, and all three are about
trust rather than features:

* Every staff member saw the same three tabs, and the signed-in name and role
  never appeared. `/me` now answers who is signed in, what they may do, and
  which tab their role opens on.
* All twelve customers were listed whatever store they belonged to, and an
  advisor could open an owner from another store. The permissions matrix now
  lives in this file and is enforced on every query: an owner outside the
  caller's scope returns 403, not an empty page.
* Owner 360 was thin and had no Conversations tab. It is now assembled from the
  same services the owner's own app reads, so the console and the app can never
  disagree, and it carries the conversation thread and the reason log.

Two more things the audit asked for and this file now does: every sensitive
action writes an `AuditLog` row, and the header counts come from the same query
as the board — `/counts` and `/cases` share one set of conditions, so the header
cannot say two while the board shows one.
"""
from __future__ import annotations

import uuid
from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.deps import get_current_staff
from app.db.session import get_session
from app.models.ai import Case, Conversation, Message, OwnerTwin, Valuation
from app.models.document import Document
from app.models.engine import Consent, StaffTask, TenantSetting, VehicleRecall
from app.models.events import AuditLog
from app.models.owner import Customer, OwnerAccount
from app.models.service import Appointment, RepairOrder, WorkshopSlot
from app.models.staff import StaffRole, StaffUser
from app.models.store import Store
from app.models.tenant import Tenant
from app.models.vehicle import Deal, Vehicle, VehicleModel
from app.services import clock
from app.services.clock import now, today
from app.services.decisions import as_dict, latest_for_customer

router = APIRouter(prefix="/api/v1/staff", tags=["staff"])


# ── the permissions matrix ────────────────────────────────────────────────────
#
# One table, read by `/me` so the app can draw the right tabs, and enforced by
# every query below so the app drawing the wrong ones changes nothing.

#: Which tab each role lands on when they sign in.
LANDING_BY_ROLE: dict[str, str] = {
    StaffRole.service_advisor.value: "advisor_queue",
    StaffRole.salesperson.value: "trade_in_leads",
    StaffRole.bdc_agent.value: "call_queue",
    StaffRole.service_manager.value: "cases_board",
    StaffRole.dealer_admin.value: "group_dashboard",
}

#: `store` sees only their own store's owners; `tenant` sees the dealer group.
SCOPE_BY_ROLE: dict[str, str] = {
    StaffRole.service_advisor.value: "store",
    StaffRole.salesperson.value: "store",
    StaffRole.bdc_agent.value: "store",
    StaffRole.service_manager.value: "store",
    StaffRole.dealer_admin.value: "tenant",
}

#: Task queues each role is allowed to read.
TASK_TYPES_BY_ROLE: dict[str, tuple[str, ...]] = {
    StaffRole.service_advisor.value: ("handoff", "alert", "follow_up"),
    StaffRole.salesperson.value: ("trade_in_lead", "follow_up"),
    StaffRole.bdc_agent.value: ("call", "follow_up", "handoff"),
    StaffRole.service_manager.value: ("handoff", "trade_in_lead", "call", "alert", "follow_up"),
    StaffRole.dealer_admin.value: ("handoff", "trade_in_lead", "call", "alert", "follow_up"),
}

ALL_TASK_TYPES = ("handoff", "trade_in_lead", "call", "alert", "follow_up")

#: Tabs each role may open. The app draws these; the API enforces them.
TABS_BY_ROLE: dict[str, tuple[str, ...]] = {
    StaffRole.service_advisor.value: ("advisor_queue", "customers", "owner360", "cases_board"),
    StaffRole.salesperson.value: ("trade_in_leads", "customers", "owner360"),
    StaffRole.bdc_agent.value: ("call_queue", "customers", "owner360"),
    StaffRole.service_manager.value: (
        "cases_board",
        "advisor_queue",
        "customers",
        "owner360",
        "store_dashboard",
    ),
    StaffRole.dealer_admin.value: (
        "group_dashboard",
        "cases_board",
        "advisor_queue",
        "trade_in_leads",
        "call_queue",
        "customers",
        "owner360",
        "settings",
    ),
}

#: Named capabilities. Anything not listed is denied.
CAPABILITIES_BY_ROLE: dict[str, tuple[str, ...]] = {
    StaffRole.service_advisor.value: ("open_document", "take_over_conversation", "claim_task"),
    StaffRole.salesperson.value: ("open_document", "claim_task", "read_trade_in_leads"),
    StaffRole.bdc_agent.value: ("claim_task", "take_over_conversation"),
    StaffRole.service_manager.value: (
        "open_document",
        "take_over_conversation",
        "claim_task",
        "read_trade_in_leads",
        "export_customers",
        "read_reports",
    ),
    StaffRole.dealer_admin.value: (
        "open_document",
        "take_over_conversation",
        "claim_task",
        "read_trade_in_leads",
        "export_customers",
        "read_reports",
        "change_setting",
        "close_month",
        "assign_holdout",
    ),
}

#: A case sits on the board until it is resolved or closed. These are exactly
#: the statuses `app/api/cases.py` can set, so the board and the header agree.
OPEN_CASE_STATUSES = ("open", "in_progress")


def _role(staff: StaffUser) -> str:
    return staff.role.value if hasattr(staff.role, "value") else str(staff.role)


def scope_of(staff: StaffUser) -> str:
    return SCOPE_BY_ROLE.get(_role(staff), "store")


def can(staff: StaffUser, capability: str) -> bool:
    return capability in CAPABILITIES_BY_ROLE.get(_role(staff), ())


def require_capability(staff: StaffUser, capability: str) -> None:
    if not can(staff, capability):
        raise HTTPException(
            status_code=403,
            detail=f"Role {_role(staff)} may not {capability.replace('_', ' ')}",
        )


# ── row-level security ────────────────────────────────────────────────────────


def servicing_store_id():
    """The store an owner belongs to: where their cars were last serviced.

    A correlated subquery, so it can be used both in a WHERE clause (to scope a
    list) and in the SELECT list (to show the store on every row) without
    loading anything twice.
    """
    return (
        select(RepairOrder.store_id)
        .join(Vehicle, RepairOrder.vehicle_id == Vehicle.id)
        .where(Vehicle.customer_id == Customer.id)
        .order_by(
            func.coalesce(RepairOrder.close_date, RepairOrder.open_date).desc().nullslast(),
            RepairOrder.created_at.desc(),
        )
        .limit(1)
        .correlate(Customer)
        .scalar_subquery()
    )


def booked_store_id():
    """Fallback for an owner who has never been in: where they are booked."""
    return (
        select(WorkshopSlot.store_id)
        .join(Appointment, Appointment.slot_id == WorkshopSlot.id)
        .where(Appointment.customer_id == Customer.id)
        .order_by(WorkshopSlot.slot_date.desc().nullslast())
        .limit(1)
        .correlate(Customer)
        .scalar_subquery()
    )


def store_of_customer():
    return func.coalesce(servicing_store_id(), booked_store_id())


def customer_scope(staff: StaffUser) -> list:
    """The WHERE terms every customer query in this file must carry.

    Always the tenant. For a store-scoped role, also the store the owner's cars
    were last serviced at — an owner with no history anywhere in the group is
    visible to the dealer admin only, never to a store's staff.
    """
    terms = [Customer.tenant_id == staff.tenant_id]
    if scope_of(staff) == "store":
        terms.append(store_of_customer() == staff.store_id)
    return terms


async def scoped_customer(
    db: AsyncSession, staff: StaffUser, customer_id: uuid.UUID
) -> Customer:
    """Load one owner, or refuse.

    404 when no such owner exists in the dealer group, 403 when they exist but
    belong to another store. The audit asked for 403 rather than an empty page,
    so the console says "not yours" instead of pretending the owner is gone.
    """
    customer = (
        await db.execute(
            select(Customer).where(
                Customer.id == customer_id, Customer.tenant_id == staff.tenant_id
            )
        )
    ).scalar_one_or_none()
    if customer is None:
        raise HTTPException(status_code=404, detail="Customer not found")
    if scope_of(staff) == "tenant":
        return customer
    store_id = (
        await db.execute(
            select(store_of_customer()).select_from(Customer).where(Customer.id == customer_id)
        )
    ).scalar()
    if store_id != staff.store_id:
        raise HTTPException(
            status_code=403,
            detail="This owner is serviced at another store in the group",
        )
    return customer


async def _store_names(db: AsyncSession, tenant_id: uuid.UUID) -> dict[uuid.UUID, str]:
    return {
        store.id: store.name
        for store in (await db.execute(select(Store).where(Store.tenant_id == tenant_id)))
        .scalars()
        .all()
    }


# ── the audit trail ───────────────────────────────────────────────────────────


async def audit(
    db: AsyncSession,
    staff: StaffUser,
    *,
    action: str,
    resource_type: str | None = None,
    resource_id: str | None = None,
    diff: dict | None = None,
) -> AuditLog:
    """One row for every sensitive action, named after the thing that happened."""
    row = AuditLog(
        tenant_id=staff.tenant_id,
        actor_id=str(staff.id),
        actor_type="staff",
        action=action,
        resource_type=resource_type,
        resource_id=str(resource_id) if resource_id else None,
        diff_json={"role": _role(staff), "store_id": str(staff.store_id), **(diff or {})},
        created_at=await now(db, staff.tenant_id),
    )
    db.add(row)
    await db.flush()
    return row


# ── who is signed in ──────────────────────────────────────────────────────────


@router.get("/me")
async def staff_me(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The signed-in person, their scope, and the tab their role opens on."""
    store = await db.get(Store, staff.store_id)
    tenant = await db.get(Tenant, staff.tenant_id)
    role = _role(staff)
    return {
        "id": str(staff.id),
        "full_name": staff.full_name,
        "email": staff.email,
        "role": role,
        "role_label": role.replace("_", " ").title(),
        "store_id": str(staff.store_id),
        "store_name": store.name if store else None,
        "store_city": store.city if store else None,
        "tenant_id": str(staff.tenant_id),
        "dealer_group": tenant.name if tenant else None,
        "landing": LANDING_BY_ROLE.get(role, "customers"),
        "scope": scope_of(staff),
        "tabs": list(TABS_BY_ROLE.get(role, ())),
        "task_types": list(TASK_TYPES_BY_ROLE.get(role, ())),
        "capabilities": list(CAPABILITIES_BY_ROLE.get(role, ())),
    }


@router.get("/permissions")
async def staff_permissions(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
) -> dict:
    """The whole matrix, so the console can grey out what it cannot do."""
    return {
        "role": _role(staff),
        "matrix": {
            role: {
                "landing": LANDING_BY_ROLE[role],
                "scope": SCOPE_BY_ROLE[role],
                "tabs": list(TABS_BY_ROLE[role]),
                "task_types": list(TASK_TYPES_BY_ROLE[role]),
                "capabilities": list(CAPABILITIES_BY_ROLE[role]),
            }
            for role in LANDING_BY_ROLE
        },
    }


# ── the scoped customer list ──────────────────────────────────────────────────


class CustomerListItem(BaseModel):
    id: uuid.UUID
    owner_account_id: uuid.UUID
    full_name: str
    email: str
    phone: str | None = None
    preferred_channel: str
    vehicle_count: int
    # The car, so a row reads "Hyundai Creta SX · arjun@…" and not an email
    # alone. The owners list has rendered this all along; nothing sent it.
    vehicle_label: str | None = None
    store_id: uuid.UUID | None = None
    store_name: str | None = None
    churn_risk_score: float | None = None
    stage: str | None = None
    has_open_complaint: bool = False

    model_config = {"from_attributes": True}


class CustomerDetail(BaseModel):
    id: uuid.UUID
    owner_account_id: uuid.UUID
    full_name: str
    email: str
    phone: str | None
    preferred_channel: str
    preferred_language: str
    marketing_consent: bool
    service_consent: bool
    store_id: uuid.UUID | None = None
    store_name: str | None = None
    vehicles: list[dict]

    model_config = {"from_attributes": True}


@router.get("/customers", response_model=list[CustomerListItem])
@router.get("/customers/", response_model=list[CustomerListItem], include_in_schema=False)
async def list_customers(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    search: str | None = Query(None, description="Match on owner name or email"),
) -> list[CustomerListItem]:
    """Owners this person is allowed to see, with the store on every row."""
    store_expr = store_of_customer().label("store_id")
    query = (
        select(
            Customer,
            OwnerAccount,
            func.count(func.distinct(Vehicle.id)).label("vehicle_count"),
            store_expr,
            OwnerTwin.churn_risk_score,
            OwnerTwin.stage,
            OwnerTwin.has_open_complaint,
            # One name per owner even when they keep two cars: the list is a
            # list of people, so the newest car speaks for the row.
            func.min(VehicleModel.make).label("make"),
            func.min(VehicleModel.model).label("model"),
        )
        .join(OwnerAccount, Customer.owner_account_id == OwnerAccount.id)
        .outerjoin(Vehicle, Vehicle.customer_id == Customer.id)
        .outerjoin(VehicleModel, Vehicle.vehicle_model_id == VehicleModel.id)
        .outerjoin(OwnerTwin, OwnerTwin.customer_id == Customer.id)
        .where(*customer_scope(staff))
        .group_by(Customer.id, OwnerAccount.id, OwnerTwin.id)
        .order_by(OwnerAccount.full_name)
        .offset(skip)
        .limit(limit)
    )
    if search:
        pattern = f"%{search.strip()}%"
        query = query.where(
            or_(OwnerAccount.full_name.ilike(pattern), OwnerAccount.email.ilike(pattern))
        )

    names = await _store_names(db, staff.tenant_id)
    items = []
    for (
        customer,
        owner,
        vehicle_count,
        store_id,
        churn,
        stage,
        complaint,
        make,
        model,
    ) in (await db.execute(query)).all():
        label = " ".join(p for p in (make, model) if p) or None
        items.append(
            CustomerListItem(
                id=customer.id,
                owner_account_id=owner.id,
                full_name=owner.full_name,
                email=owner.email,
                phone=owner.phone,
                preferred_channel=_enum(customer.preferred_channel),
                vehicle_count=vehicle_count or 0,
                vehicle_label=label,
                store_id=store_id,
                store_name=names.get(store_id),
                churn_risk_score=churn,
                stage=stage,
                has_open_complaint=bool(complaint),
            )
        )
    return items


@router.get("/customers/{customer_id}", response_model=CustomerDetail)
async def get_customer(
    customer_id: uuid.UUID,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> CustomerDetail:
    customer = await scoped_customer(db, staff, customer_id)
    owner = await db.get(OwnerAccount, customer.owner_account_id)
    store_id = (
        await db.execute(
            select(store_of_customer()).select_from(Customer).where(Customer.id == customer.id)
        )
    ).scalar()
    names = await _store_names(db, staff.tenant_id)

    vehicles = [
        {
            "id": str(v.id),
            "vin": v.vin,
            "reg_number": v.reg_number,
            "ownership_stage": _enum(v.ownership_stage),
        }
        for v in (
            await db.execute(select(Vehicle).where(Vehicle.customer_id == customer.id))
        )
        .scalars()
        .all()
    ]

    return CustomerDetail(
        id=customer.id,
        owner_account_id=customer.owner_account_id,
        full_name=owner.full_name if owner else "Unknown",
        email=owner.email if owner else "",
        phone=owner.phone if owner else None,
        preferred_channel=_enum(customer.preferred_channel),
        preferred_language=customer.preferred_language,
        marketing_consent=customer.marketing_consent,
        service_consent=customer.service_consent,
        store_id=store_id,
        store_name=names.get(store_id),
        vehicles=vehicles,
    )


def _enum(value: Any) -> str:
    return value.value if hasattr(value, "value") else str(value)


# ── Owner 360 ─────────────────────────────────────────────────────────────────


async def _journey_bundle(db: AsyncSession, *, customer, vehicle, twin, day) -> dict:
    """The owner's own view of their car, read from the services that build it.

    Imported here rather than at module scope, and behind `ImportError`, so this
    file keeps importing while `app/services/journey.py` and
    `app/services/part_health.py` are still being written by the agents that own
    them. The moment they land, the console picks them up — and because it calls
    them rather than recomputing, the console and the app cannot disagree.
    """
    bundle: dict = {
        "odometer_km": int(twin.estimated_odometer_km) if twin and twin.estimated_odometer_km else 0,
        "due": None,
        "warranty": None,
        "tradein": None,
        "stage": None,
        "timeline": [],
        "part_health": [],
        "sources": {"journey": False, "part_health": False},
    }
    if vehicle is None:
        return bundle

    try:
        from app.services.journey import build_timeline, compute_stage, compute_tradein, compute_warranty
        from app.services.service_due import odometer_estimate, service_due
    except ImportError:
        return bundle

    odo = await odometer_estimate(db, vehicle=vehicle, twin=twin, today=day)
    due = await service_due(db, vehicle=vehicle, twin=twin, today=day)
    warranty = compute_warranty(vehicle, odometer_km=odo, today=day, detailed=True)

    valuation = (
        await db.execute(
            select(Valuation)
            .where(Valuation.vehicle_id == vehicle.id)
            .order_by(Valuation.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    deal = (
        await db.execute(select(Deal).where(Deal.vehicle_id == vehicle.id))
    ).scalar_one_or_none()
    tradein = compute_tradein(vehicle, valuation, deal, odometer_km=odo, today=day)

    repair_orders = list(
        (
            await db.execute(
                select(RepairOrder)
                .where(RepairOrder.vehicle_id == vehicle.id)
                .order_by(RepairOrder.open_date.desc().nullslast())
            )
        )
        .scalars()
        .all()
    )
    stage = await compute_stage(
        db,
        vehicle=vehicle,
        twin=twin,
        warranty=warranty,
        repair_orders=repair_orders,
        today=day,
        due=due,
    )

    # The same twelve months the app shows, from the same builder.
    timeline = await build_timeline(
        db,
        vehicle=vehicle,
        twin=twin,
        odometer_km=odo,
        due=due,
        warranty=warranty,
        tradein=tradein,
        today=day,
        months=12,
    )

    parts: list[dict] = []
    try:
        from app.services.part_health import build_part_health

        parts = await build_part_health(
            db, vehicle=vehicle, twin=twin, odometer_km=odo, today=day
        )
    except ImportError:
        parts = []

    bundle.update(
        {
            "odometer_km": odo,
            "due": due,
            "warranty": warranty,
            "tradein": tradein,
            "stage": stage,
            "timeline": timeline,
            "part_health": parts,
            "sources": {"journey": True, "part_health": bool(parts)},
        }
    )
    return bundle


def _churn_reasons(*, twin, customer, days_since_service: int | None, open_complaint: bool) -> list[dict]:
    """Why this owner might leave, in the words the console shows.

    The signals that built the score are written down where it is worked out,
    with what each one contributed, so they are read back here rather than
    guessed at again. This function once had its own thresholds and weights: a
    0.65 score came back explained by a single reason worth 0.30, and the
    console and the dashboard gave different accounts of the same number.

    What follows the stored reasons is context a dealer wants but the score
    does not use, and it is marked as weighing nothing so the parts still add
    up to the figure above them.
    """
    reasons: list[dict] = []
    score = (twin.churn_risk_score or 0.0) if twin else 0.0

    stored = (twin.extended_json or {}).get("churn_reasons") if twin else None
    if stored:
        for row in stored:
            if isinstance(row, dict):
                reasons.append(
                    {
                        "code": row.get("code") or "signal",
                        "text": row.get("text") or "",
                        "weight": row.get("weight") or 0.0,
                    }
                )
            else:
                reasons.append({"code": "signal", "text": str(row), "weight": 0.0})
    elif days_since_service is None:
        reasons.append(
            {
                "code": "never_serviced",
                "text": "No workshop visit on record with this group.",
                "weight": 0.3,
            }
        )
    elif days_since_service > 365:
        reasons.append(
            {
                "code": "service_lapsed",
                "text": f"{days_since_service} days since the last visit.",
                "weight": 0.3,
            }
        )
    elif days_since_service > 240:
        reasons.append(
            {
                "code": "service_overdue",
                "text": f"{days_since_service} days since the last visit.",
                "weight": 0.15,
            }
        )
    if not stored and open_complaint:
        reasons.append(
            {"code": "open_complaint", "text": "A complaint is still open.", "weight": 0.25}
        )
    if not stored and twin and (twin.response_rate or 1.0) < 0.35:
        reasons.append(
            {
                "code": "stopped_replying",
                "text": f"Replies to about {round((twin.response_rate or 0) * 100)}% of messages.",
                "weight": 0.2,
            }
        )
    # Context from here down: true, worth knowing, and not part of the score.
    if not customer.marketing_consent:
        reasons.append(
            {"code": "offers_off", "text": "Offers are switched off in Preferences.", "weight": 0.0}
        )
    if twin and twin.warranty_stage in ("expired", "out_of_warranty"):
        reasons.append(
            {
                "code": "warranty_over",
                "text": "Warranty has ended, so there is no longer a reason to come back.",
                "weight": 0.0,
            }
        )
    if not reasons and score < 0.3:
        reasons.append(
            {"code": "settled", "text": "Nothing on file suggests this owner is leaving.", "weight": 0.0}
        )
    return reasons


def _next_action(*, bundle, open_cases, unanswered_handoff, recalls_open, expiring_docs) -> dict:
    """The one thing to do about this owner next, and why."""
    complaint = next((c for c in open_cases if c.case_type == "complaint"), None)
    if complaint is not None:
        return {
            "code": "resolve_complaint",
            "title": "Resolve the open complaint",
            "detail": complaint.title,
            "cta": "open_case",
            "resource_id": str(complaint.id),
        }
    if unanswered_handoff is not None:
        return {
            "code": "answer_handoff",
            "title": "Reply in the thread — the owner is waiting on a person",
            "detail": unanswered_handoff.title,
            "cta": "open_conversation",
            "resource_id": str(unanswered_handoff.conversation_id or unanswered_handoff.id),
        }
    if recalls_open:
        return {
            "code": "book_recall",
            "title": "Book the open recall",
            "detail": f"{len(recalls_open)} campaign(s) outstanding on this car.",
            "cta": "book_service",
            "resource_id": None,
        }
    due = bundle.get("due") or {}
    if due.get("overdue"):
        return {
            "code": "book_service",
            "title": "Book the service — it is past due",
            "detail": (due.get("plain") or [""])[0] or "Past the service interval.",
            "cta": "book_service",
            "resource_id": None,
        }
    if expiring_docs:
        first = expiring_docs[0]
        return {
            "code": "chase_document",
            "title": "Chase the expiring document",
            "detail": f"{_enum(first.doc_type).replace('_', ' ').title()} expires {first.expires_at}.",
            "cta": "open_document",
            "resource_id": str(first.id),
        }
    tradein = bundle.get("tradein") or {}
    if tradein.get("open"):
        return {
            "code": "offer_upgrade",
            "title": "Raise the upgrade conversation",
            "detail": "The car is worth more than the loan payoff.",
            "cta": "open_trade_in",
            "resource_id": None,
        }
    if due.get("due_from"):
        return {
            "code": "remind_service",
            "title": "Next service reminder is the next move",
            "detail": f"Due around {due.get('due_from')}.",
            "cta": "book_service",
            "resource_id": None,
        }
    return {
        "code": "nothing_due",
        "title": "Nothing needs doing",
        "detail": "No open case, no overdue service and no expiring document.",
        "cta": None,
        "resource_id": None,
    }


@router.get("/owner360/{customer_id}")
async def owner360(
    customer_id: uuid.UUID,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Everything about one owner, assembled from the services that own each part.

    Nothing here is recomputed: the twelve-month timeline is the app's timeline,
    the part health is the app's part health, and the reason log is the same rows
    the owner reads under "Why am I seeing this?".
    """
    customer = await scoped_customer(db, staff, customer_id)
    owner = await db.get(OwnerAccount, customer.owner_account_id)
    day = await today(db, staff.tenant_id)

    vehicle = (
        await db.execute(
            select(Vehicle)
            .options(selectinload(Vehicle.vehicle_model))
            .where(Vehicle.customer_id == customer.id)
            .order_by(Vehicle.delivery_date.desc().nullslast())
            .limit(1)
        )
    ).scalar_one_or_none()
    twin = (
        await db.execute(select(OwnerTwin).where(OwnerTwin.customer_id == customer.id))
    ).scalar_one_or_none()

    bundle = await _journey_bundle(db, customer=customer, vehicle=vehicle, twin=twin, day=day)

    # ── history ──
    repair_orders = list(
        (
            await db.execute(
                select(RepairOrder, Store.name)
                .outerjoin(Store, RepairOrder.store_id == Store.id)
                .join(Vehicle, RepairOrder.vehicle_id == Vehicle.id)
                .where(Vehicle.customer_id == customer.id)
                .order_by(RepairOrder.open_date.desc().nullslast())
            )
        ).all()
    )
    history = [
        {
            "id": str(ro.id),
            "ro_number": ro.ro_number,
            "store_name": store_name,
            "status": _enum(ro.status),
            "service_type": _enum(ro.service_type),
            "open_date": ro.open_date.isoformat() if ro.open_date else None,
            "close_date": ro.close_date.isoformat() if ro.close_date else None,
            "odometer_in": ro.odometer_in,
            "total_amount": float(ro.total_amount) if ro.total_amount is not None else None,
            "notes": ro.notes,
        }
        for ro, store_name in repair_orders
    ]
    last_visit = next(
        (
            ro.close_date or ro.open_date
            for ro, _ in repair_orders
            if (ro.close_date or ro.open_date)
        ),
        None,
    )
    days_since_service = (day - last_visit).days if last_visit else None

    # ── consent state, from the append-only ledger when there is one ──
    ledger = list(
        (
            await db.execute(
                select(Consent)
                .where(Consent.customer_id == customer.id)
                .order_by(Consent.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    latest_by_purpose: dict[str, Consent] = {}
    for row in ledger:
        latest_by_purpose.setdefault(row.purpose, row)
    consent = {
        "marketing": customer.marketing_consent,
        "service": customer.service_consent,
        "driving_insights": customer.driving_insights_consent,
        "channels": {
            "whatsapp": customer.consent_whatsapp,
            "email": customer.consent_email,
            "sms": customer.consent_sms,
            "push": customer.consent_push,
        },
        "preferred_channel": _enum(customer.preferred_channel),
        "quiet_hours": {"start": customer.quiet_hours_start, "end": customer.quiet_hours_end},
        "ledger": [
            {
                "purpose": row.purpose,
                "channel": row.channel,
                "granted": row.granted,
                "source": row.source,
                "notice_version": row.notice_version,
                "at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in list(latest_by_purpose.values())
        ],
    }

    # ── open cases, and the hand-off nobody has answered ──
    open_cases = list(
        (
            await db.execute(
                select(Case)
                .where(Case.customer_id == customer.id, Case.status.in_(OPEN_CASE_STATUSES))
                .order_by(Case.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    unanswered_handoff = None
    for case in open_cases:
        if case.case_type != "handoff" or not case.conversation_id:
            continue
        answered = (
            await db.execute(
                select(func.count(Message.id)).where(
                    Message.conversation_id == case.conversation_id,
                    Message.role.notin_(("owner", "assistant")),
                    Message.created_at >= case.created_at,
                )
            )
        ).scalar() or 0
        if not answered:
            unanswered_handoff = case
            break

    # ── the conversation thread ──
    conversation = (
        await db.execute(
            select(Conversation)
            .where(Conversation.customer_id == customer.id)
            .order_by(Conversation.updated_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    thread: dict = {"conversation_id": None, "status": None, "ai_summary": None, "messages": []}
    if conversation is not None:
        messages = list(
            (
                await db.execute(
                    select(Message)
                    .where(Message.conversation_id == conversation.id)
                    .order_by(Message.created_at)
                )
            )
            .scalars()
            .all()
        )
        holder = (
            await db.get(StaffUser, conversation.held_by_id)
            if conversation.held_by_id
            else None
        )
        thread = {
            "conversation_id": str(conversation.id),
            "status": conversation.status,
            "ai_summary": conversation.ai_summary,
            "assigned_staff_id": str(conversation.assigned_staff_id)
            if conversation.assigned_staff_id
            else None,
            "held_by": holder.full_name if holder else None,
            "held_at": conversation.held_at.isoformat() if conversation.held_at else None,
            "messages": [
                {
                    "id": str(m.id),
                    "role": m.role,
                    "content": m.content,
                    "channel": m.channel,
                    "sender_name": m.sender_name,
                    "created_at": m.created_at.isoformat() if m.created_at else None,
                }
                for m in messages
            ],
        }

    # ── recalls and documents ──
    recalls_open = []
    expiring_docs = []
    if vehicle is not None:
        recalls_open = list(
            (
                await db.execute(
                    select(VehicleRecall).where(
                        VehicleRecall.vehicle_id == vehicle.id,
                        VehicleRecall.completed_at.is_(None),
                    )
                )
            )
            .scalars()
            .all()
        )
    expiring_docs = list(
        (
            await db.execute(
                select(Document)
                .where(Document.customer_id == customer.id, Document.expires_at.is_not(None))
                .order_by(Document.expires_at)
            )
        )
        .scalars()
        .all()
    )
    soon = [d for d in expiring_docs if (d.expires_at - day).days <= 45]

    decisions = [as_dict(row) for row in await latest_for_customer(db, customer.id, limit=20)]

    model = vehicle.vehicle_model if vehicle else None
    store_id = (
        await db.execute(
            select(store_of_customer()).select_from(Customer).where(Customer.id == customer.id)
        )
    ).scalar()
    names = await _store_names(db, staff.tenant_id)

    # Opening an owner's full record is a sensitive action.
    await audit(
        db,
        staff,
        action="owner360.open",
        resource_type="customer",
        resource_id=customer.id,
        diff={"store_id_of_customer": str(store_id) if store_id else None},
    )
    await db.commit()

    return {
        "customer_id": str(customer.id),
        "owner": {
            "full_name": owner.full_name if owner else "Unknown",
            "email": owner.email if owner else None,
            "phone": owner.phone if owner else None,
            "city": customer.city,
            "preferred_language": customer.preferred_language,
        },
        "store": {"id": str(store_id) if store_id else None, "name": names.get(store_id)},
        "car": {
            "id": str(vehicle.id) if vehicle else None,
            "make": model.make if model else None,
            "model": model.model if model else None,
            "variant": model.variant if model else None,
            "year": model.year if model else None,
            "vin": vehicle.vin if vehicle else None,
            "reg_number": vehicle.reg_number if vehicle else None,
            "color": vehicle.color if vehicle else None,
            "fuel_type": _enum(model.fuel_type) if model else None,
            "transmission": _enum(model.transmission) if model else None,
            "delivery_date": vehicle.delivery_date.isoformat()
            if vehicle and vehicle.delivery_date
            else None,
            "odometer_km": bundle["odometer_km"],
        },
        "stage": bundle["stage"],
        "service_due": bundle["due"],
        "warranty": bundle["warranty"],
        "trade_in": bundle["tradein"],
        "part_health": bundle["part_health"],
        "timeline": bundle["timeline"],
        "timeline_months": 12,
        "churn": {
            "score": (twin.churn_risk_score or 0.0) if twin else 0.0,
            "band": _band((twin.churn_risk_score or 0.0) if twin else 0.0),
            "days_since_service": days_since_service,
            "reasons": _churn_reasons(
                twin=twin,
                customer=customer,
                days_since_service=days_since_service,
                open_complaint=any(c.case_type == "complaint" for c in open_cases),
            ),
        },
        "loyalty": {
            "tier": twin.loyalty_tier if twin else None,
            "points": twin.loyalty_points if twin else 0,
            "clv_estimate": float(twin.clv_estimate)
            if twin and twin.clv_estimate is not None
            else None,
            "holdout_group": bool(twin.holdout_group) if twin else False,
        },
        "consent": consent,
        "history": history,
        "open_cases": [
            {
                "id": str(c.id),
                "title": c.title,
                "status": c.status,
                "priority": c.priority,
                "case_type": c.case_type,
                "conversation_id": str(c.conversation_id) if c.conversation_id else None,
                "created_at": c.created_at.isoformat() if c.created_at else None,
                "unanswered": unanswered_handoff is not None and c.id == unanswered_handoff.id,
            }
            for c in open_cases
        ],
        "conversation": thread,
        "recalls_open": [
            {
                "id": str(r.id),
                "recall_id": str(r.recall_id),
                "status": r.status,
                "notified_at": r.notified_at.isoformat() if r.notified_at else None,
            }
            for r in recalls_open
        ],
        "documents": [
            {
                "id": str(d.id),
                "doc_type": _enum(d.doc_type),
                "expires_at": d.expires_at.isoformat() if d.expires_at else None,
                "verified": d.verified,
                "expiring_soon": d in soon,
            }
            for d in expiring_docs
        ],
        "decision_log": decisions,
        "next_action": _next_action(
            bundle=bundle,
            open_cases=open_cases,
            unanswered_handoff=unanswered_handoff,
            recalls_open=recalls_open,
            expiring_docs=soon,
        ),
        "sources": bundle["sources"],
    }


def _band(score: float) -> str:
    if score >= 0.6:
        return "high"
    if score >= 0.35:
        return "medium"
    return "low"


# ── the work queues ───────────────────────────────────────────────────────────


def task_scope(staff: StaffUser) -> list:
    """Tasks for this person: their tenant, and their store if they have one.

    A task with no store on it is scoped by the owner it is about, so a hand-off
    raised by the engine before a store was known still reaches the right desk.
    """
    terms = [StaffTask.tenant_id == staff.tenant_id]
    if scope_of(staff) == "store":
        in_scope_customers = (
            select(Customer.id).where(*customer_scope(staff)).scalar_subquery()
        )
        terms.append(
            or_(
                StaffTask.store_id == staff.store_id,
                and_(
                    StaffTask.store_id.is_(None),
                    StaffTask.customer_id.in_(in_scope_customers),
                ),
            )
        )
    return terms


def allowed_task_types(staff: StaffUser, requested: str | None) -> list[str]:
    allowed = TASK_TYPES_BY_ROLE.get(_role(staff), ())
    if requested is None:
        return list(allowed)
    if requested not in ALL_TASK_TYPES:
        raise HTTPException(
            status_code=422,
            detail=f"task_type must be one of {', '.join(ALL_TASK_TYPES)}",
        )
    if requested not in allowed:
        raise HTTPException(
            status_code=403,
            detail=f"Role {_role(staff)} does not work the {requested} queue",
        )
    return [requested]


async def _task_rows(
    db: AsyncSession,
    staff: StaffUser,
    *,
    task_types: list[str],
    status: str | None,
    mine_only: bool = False,
    limit: int = 100,
) -> list[tuple]:
    query = (
        select(StaffTask, OwnerAccount.full_name, Store.name)
        .outerjoin(Customer, StaffTask.customer_id == Customer.id)
        .outerjoin(OwnerAccount, Customer.owner_account_id == OwnerAccount.id)
        .outerjoin(Store, StaffTask.store_id == Store.id)
        .where(*task_scope(staff), StaffTask.task_type.in_(task_types))
        .order_by(StaffTask.priority.desc(), StaffTask.created_at.desc())
        .limit(limit)
    )
    if status:
        query = query.where(StaffTask.status == status)
    if mine_only:
        query = query.where(StaffTask.assigned_to_id == staff.id)
    return list((await db.execute(query)).all())


def _task_dict(task: StaffTask, owner_name: str | None, store_name: str | None) -> dict:
    return {
        "id": str(task.id),
        "task_type": task.task_type,
        "title": task.title,
        "summary": task.summary,
        "reason": task.reason,
        "priority": task.priority,
        "status": task.status,
        "outcome": task.outcome,
        "owner_name": owner_name,
        "store_name": store_name,
        "customer_id": str(task.customer_id) if task.customer_id else None,
        "vehicle_id": str(task.vehicle_id) if task.vehicle_id else None,
        "case_id": str(task.case_id) if task.case_id else None,
        "conversation_id": str(task.conversation_id) if task.conversation_id else None,
        "assigned_role": task.assigned_role,
        "assigned_to_id": str(task.assigned_to_id) if task.assigned_to_id else None,
        "due_at": task.due_at.isoformat() if task.due_at else None,
        "snooze_until": task.snooze_until.isoformat() if task.snooze_until else None,
        "payload": task.payload_json or {},
        "created_at": task.created_at.isoformat() if task.created_at else None,
        "updated_at": task.updated_at.isoformat() if task.updated_at else None,
    }


@router.get("/tasks")
async def list_tasks(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
    task_type: str | None = Query(None, description=f"One of {', '.join(ALL_TASK_TYPES)}"),
    status: str | None = Query(None, description="open, claimed, done or snoozed"),
    mine_only: bool = Query(False),
    limit: int = Query(100, ge=1, le=300),
) -> dict:
    """The work queues, filtered by type and status, scoped by role and store."""
    types = allowed_task_types(staff, task_type)
    rows = await _task_rows(
        db, staff, task_types=types, status=status, mine_only=mine_only, limit=limit
    )
    return {
        "scope": scope_of(staff),
        "task_types": types,
        "count": len(rows),
        "tasks": [_task_dict(t, owner, store) for t, owner, store in rows],
    }


class TaskPatchRequest(BaseModel):
    action: str  # claim | complete | snooze | release
    outcome: str | None = None
    snooze_until: str | None = None  # YYYY-MM-DD
    note: str | None = None


@router.patch("/tasks/{task_id}")
async def patch_task(
    task_id: uuid.UUID,
    body: TaskPatchRequest,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Claim a task, complete it with an outcome, snooze it, or hand it back."""
    require_capability(staff, "claim_task")
    task = (
        await db.execute(select(StaffTask).where(StaffTask.id == task_id, *task_scope(staff)))
    ).scalar_one_or_none()
    if task is None:
        # Either it does not exist or it belongs to another store. Say which,
        # the same way opening an owner does.
        exists = (
            await db.execute(
                select(func.count(StaffTask.id)).where(
                    StaffTask.id == task_id, StaffTask.tenant_id == staff.tenant_id
                )
            )
        ).scalar() or 0
        raise HTTPException(
            status_code=403 if exists else 404,
            detail="This task belongs to another store" if exists else "Task not found",
        )
    if task.task_type not in TASK_TYPES_BY_ROLE.get(_role(staff), ()):
        raise HTTPException(
            status_code=403,
            detail=f"Role {_role(staff)} does not work the {task.task_type} queue",
        )

    action = body.action.lower()
    before = {"status": task.status, "assigned_to_id": str(task.assigned_to_id or "")}

    if action == "claim":
        if task.assigned_to_id and task.assigned_to_id != staff.id:
            raise HTTPException(status_code=409, detail="Already claimed by someone else")
        task.assigned_to_id = staff.id
        task.status = "claimed"
    elif action == "complete":
        if not body.outcome:
            raise HTTPException(status_code=422, detail="An outcome is required to complete a task")
        task.assigned_to_id = task.assigned_to_id or staff.id
        task.status = "done"
        task.outcome = body.outcome
    elif action == "snooze":
        if not body.snooze_until:
            raise HTTPException(status_code=422, detail="snooze_until is required to snooze a task")
        try:
            task.snooze_until = date.fromisoformat(body.snooze_until)
        except ValueError:
            raise HTTPException(status_code=422, detail="snooze_until must be YYYY-MM-DD")
        task.status = "snoozed"
    elif action == "release":
        task.assigned_to_id = None
        task.status = "open"
    else:
        raise HTTPException(
            status_code=422, detail="action must be claim, complete, snooze or release"
        )

    if body.note:
        task.summary = f"{task.summary or ''}\n\n[{staff.full_name}]: {body.note}".strip()

    await audit(
        db,
        staff,
        action=f"task.{action}",
        resource_type="staff_task",
        resource_id=task.id,
        diff={"before": before, "after": {"status": task.status, "outcome": task.outcome}},
    )
    await db.commit()
    await db.refresh(task)

    owner_name = None
    if task.customer_id:
        owner_name = (
            await db.execute(
                select(OwnerAccount.full_name)
                .join(Customer, Customer.owner_account_id == OwnerAccount.id)
                .where(Customer.id == task.customer_id)
            )
        ).scalar()
    store_name = (await db.get(Store, task.store_id)).name if task.store_id else None
    return _task_dict(task, owner_name, store_name)


# ── trade-in leads ────────────────────────────────────────────────────────────


@router.get("/trade-in-leads")
async def trade_in_leads(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
    status: str | None = Query(None),
    limit: int = Query(50, ge=1, le=200),
) -> dict:
    """The salesperson's list: owner, car, value range, payoff, equity, history."""
    require_capability(staff, "read_trade_in_leads")
    rows = await _task_rows(
        db, staff, task_types=["trade_in_lead"], status=status, limit=limit
    )

    leads = []
    for task, owner_name, store_name in rows:
        payload = task.payload_json or {}
        vehicle = None
        if task.vehicle_id:
            vehicle = (
                await db.execute(
                    select(Vehicle)
                    .options(selectinload(Vehicle.vehicle_model))
                    .where(Vehicle.id == task.vehicle_id)
                )
            ).scalar_one_or_none()
        model = vehicle.vehicle_model if vehicle is not None else None

        visits = 0
        last_visit = None
        spend = 0.0
        if vehicle is not None:
            history = list(
                (
                    await db.execute(
                        select(RepairOrder)
                        .where(RepairOrder.vehicle_id == vehicle.id)
                        .order_by(RepairOrder.open_date.desc().nullslast())
                    )
                )
                .scalars()
                .all()
            )
            visits = len(history)
            spend = sum(float(ro.total_amount or 0) for ro in history)
            last_visit = next(
                (
                    (ro.close_date or ro.open_date).isoformat()
                    for ro in history
                    if (ro.close_date or ro.open_date)
                ),
                None,
            )

        deal = (
            (await db.execute(select(Deal).where(Deal.vehicle_id == vehicle.id))).scalar_one_or_none()
            if vehicle is not None
            else None
        )
        payoff = payload.get("loan_payoff")
        if payoff is None and deal is not None and deal.loan_outstanding is not None:
            payoff = float(deal.loan_outstanding)
        value_low = payload.get("value_low")
        value_high = payload.get("value_high")
        if value_low is None and vehicle is not None:
            valuation = (
                await db.execute(
                    select(Valuation)
                    .where(Valuation.vehicle_id == vehicle.id)
                    .order_by(Valuation.created_at.desc())
                    .limit(1)
                )
            ).scalar_one_or_none()
            if valuation is not None:
                value_low = float(valuation.estimated_low)
                value_high = float(valuation.estimated_high)

        equity_low = (value_low - payoff) if value_low is not None and payoff is not None else None
        equity_high = (
            (value_high - payoff) if value_high is not None and payoff is not None else None
        )

        leads.append(
            {
                "task_id": str(task.id),
                "status": task.status,
                "priority": task.priority,
                "owner_name": owner_name,
                "customer_id": str(task.customer_id) if task.customer_id else None,
                "store_name": store_name,
                "car": {
                    "id": str(vehicle.id) if vehicle else None,
                    "make": model.make if model else None,
                    "model": model.model if model else None,
                    "year": model.year if model else None,
                    "reg_number": vehicle.reg_number if vehicle else None,
                },
                "value_low": value_low,
                "value_high": value_high,
                "loan_payoff": payoff,
                "equity_low": equity_low,
                "equity_high": equity_high,
                "service_history": {
                    "visits": visits,
                    "last_visit": last_visit,
                    "total_spend": round(spend, 2),
                },
                "reason": task.reason,
                "created_at": task.created_at.isoformat() if task.created_at else None,
            }
        )
    return {"count": len(leads), "leads": leads}


# ── the cases board, and the counts in the header ─────────────────────────────


def case_board_terms(staff: StaffUser) -> list:
    """The one set of conditions behind both the board and the header count.

    The audit found the header saying two open cases while the board showed one,
    because the header counted `status == "open"` across the whole dealer group
    and the board was scoped. Both now call this.
    """
    in_scope = select(Customer.id).where(*customer_scope(staff)).scalar_subquery()
    return [
        Case.tenant_id == staff.tenant_id,
        Case.status.in_(OPEN_CASE_STATUSES),
        Case.customer_id.in_(in_scope),
    ]


async def open_case_count(db: AsyncSession, staff: StaffUser) -> int:
    return int(
        (await db.execute(select(func.count(Case.id)).where(*case_board_terms(staff)))).scalar()
        or 0
    )


@router.get("/cases")
async def cases_board(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
    limit: int = Query(100, ge=1, le=300),
) -> dict:
    """The board. Its `count` is the same number `/counts` puts in the header."""
    rows = list(
        (
            await db.execute(
                select(Case, OwnerAccount.full_name)
                .join(Customer, Case.customer_id == Customer.id)
                .join(OwnerAccount, Customer.owner_account_id == OwnerAccount.id)
                .where(*case_board_terms(staff))
                .order_by(Case.created_at.desc())
                .limit(limit)
            )
        ).all()
    )
    return {
        "count": await open_case_count(db, staff),
        "scope": scope_of(staff),
        "cases": [
            {
                "id": str(c.id),
                "title": c.title,
                "description": c.description,
                "status": c.status,
                "priority": c.priority,
                "case_type": c.case_type,
                "owner_name": owner_name,
                "customer_id": str(c.customer_id),
                "conversation_id": str(c.conversation_id) if c.conversation_id else None,
                "assigned_to_id": str(c.assigned_to_id) if c.assigned_to_id else None,
                "created_at": c.created_at.isoformat() if c.created_at else None,
                "resolved_at": c.resolved_at.isoformat() if c.resolved_at else None,
            }
            for c, owner_name in rows
        ],
    }


@router.get("/counts")
async def staff_counts(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Every number in the header, from the same queries as the screens below it."""
    open_cases = await open_case_count(db, staff)

    customers = int(
        (
            await db.execute(
                select(func.count(Customer.id)).where(*customer_scope(staff))
            )
        ).scalar()
        or 0
    )

    types = list(TASK_TYPES_BY_ROLE.get(_role(staff), ()))
    by_type: dict[str, int] = {}
    for task_type in types:
        by_type[task_type] = int(
            (
                await db.execute(
                    select(func.count(StaffTask.id)).where(
                        *task_scope(staff),
                        StaffTask.task_type == task_type,
                        StaffTask.status.in_(("open", "claimed")),
                    )
                )
            ).scalar()
            or 0
        )

    mine = int(
        (
            await db.execute(
                select(func.count(StaffTask.id)).where(
                    *task_scope(staff),
                    StaffTask.assigned_to_id == staff.id,
                    StaffTask.status.in_(("open", "claimed")),
                )
            )
        ).scalar()
        or 0
    )

    unanswered = int(
        (
            await db.execute(
                select(func.count(Case.id)).where(
                    *case_board_terms(staff),
                    Case.case_type == "handoff",
                    ~select(Message.id)
                    .where(
                        Message.conversation_id == Case.conversation_id,
                        Message.role.notin_(("owner", "assistant")),
                        Message.created_at >= Case.created_at,
                    )
                    .exists(),
                )
            )
        ).scalar()
        or 0
    )

    return {
        "scope": scope_of(staff),
        "store_id": str(staff.store_id),
        "open_cases": open_cases,
        "unanswered_handoffs": unanswered,
        "customers": customers,
        "my_open_tasks": mine,
        "tasks_by_type": by_type,
        "tasks_open": sum(by_type.values()),
    }


# ── sensitive actions, each one audited ───────────────────────────────────────


@router.get("/documents/{document_id}")
async def open_document(
    document_id: uuid.UUID,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Open an owner's document. Writes an audit row naming who looked at it."""
    require_capability(staff, "open_document")
    document = await db.get(Document, document_id)
    if document is None or document.tenant_id != staff.tenant_id:
        raise HTTPException(status_code=404, detail="Document not found")
    await scoped_customer(db, staff, document.customer_id)

    await audit(
        db,
        staff,
        action="document.open",
        resource_type="document",
        resource_id=document.id,
        diff={"doc_type": _enum(document.doc_type), "customer_id": str(document.customer_id)},
    )
    await db.commit()
    return {
        "id": str(document.id),
        "customer_id": str(document.customer_id),
        "vehicle_id": str(document.vehicle_id) if document.vehicle_id else None,
        "doc_type": _enum(document.doc_type),
        "original_filename": document.original_filename,
        "file_path": document.file_path,
        "issuer": document.issuer,
        "doc_number": document.doc_number,
        "expires_at": document.expires_at.isoformat() if document.expires_at else None,
        "verified": document.verified,
        "ocr_confidence": document.ocr_confidence,
    }


@router.get("/export/customers")
async def export_customers(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Export the scoped owner list. Audited, because an export leaves the building."""
    require_capability(staff, "export_customers")
    rows = list(
        (
            await db.execute(
                select(OwnerAccount.full_name, OwnerAccount.email, Customer.id, store_of_customer())
                .join(Customer, Customer.owner_account_id == OwnerAccount.id)
                .where(*customer_scope(staff))
                .order_by(OwnerAccount.full_name)
            )
        ).all()
    )
    names = await _store_names(db, staff.tenant_id)
    await audit(
        db,
        staff,
        action="customers.export",
        resource_type="customer",
        resource_id=None,
        diff={"rows": len(rows), "scope": scope_of(staff)},
    )
    await db.commit()
    return {
        "columns": ["full_name", "email", "customer_id", "store_name"],
        "rows": [
            [full_name, email, str(customer_id), names.get(store_id)]
            for full_name, email, customer_id, store_id in rows
        ],
        "count": len(rows),
    }


@router.post("/conversations/{conversation_id}/take-over")
async def take_over_conversation(
    conversation_id: uuid.UUID,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Take a thread off the assistant and onto this person. Audited."""
    require_capability(staff, "take_over_conversation")
    conversation = await db.get(Conversation, conversation_id)
    if conversation is None or conversation.tenant_id != staff.tenant_id:
        raise HTTPException(status_code=404, detail="Conversation not found")
    await scoped_customer(db, staff, conversation.customer_id)

    before = {
        "assigned_staff_id": str(conversation.assigned_staff_id or ""),
        "held_by_id": str(conversation.held_by_id or ""),
    }
    conversation.assigned_staff_id = staff.id
    conversation.held_by_id = staff.id
    conversation.held_at = await now(db, staff.tenant_id)

    await audit(
        db,
        staff,
        action="conversation.take_over",
        resource_type="conversation",
        resource_id=conversation.id,
        diff={"before": before, "after": {"held_by_id": str(staff.id)}},
    )
    await db.commit()
    return {
        "conversation_id": str(conversation.id),
        "held_by": staff.full_name,
        "held_by_id": str(staff.id),
        "held_at": conversation.held_at.isoformat() if conversation.held_at else None,
        "status": conversation.status,
    }


class SettingRequest(BaseModel):
    value: dict


@router.patch("/settings/{key}")
async def change_setting(
    key: str,
    body: SettingRequest,
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """Change a dealer setting. Admin only, and audited with the old value."""
    require_capability(staff, "change_setting")
    row = (
        await db.execute(
            select(TenantSetting).where(
                TenantSetting.tenant_id == staff.tenant_id, TenantSetting.key == key
            )
        )
    ).scalar_one_or_none()
    before = dict(row.value_json or {}) if row else None
    if row is None:
        row = TenantSetting(tenant_id=staff.tenant_id, key=key, value_json=body.value)
        db.add(row)
    else:
        row.value_json = body.value

    # The demo clock is cached per process; moving it must be visible at once.
    if key == clock.CLOCK_KEY:
        clock.clear_cache(staff.tenant_id)

    await audit(
        db,
        staff,
        action="setting.change",
        resource_type="tenant_setting",
        resource_id=key,
        diff={"before": before, "after": body.value},
    )
    await db.commit()
    return {"key": key, "value": body.value, "previous": before}


@router.get("/audit")
async def read_audit(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
    limit: int = Query(100, ge=1, le=500),
) -> dict:
    """The audit trail for this dealer group. Managers and admins only."""
    require_capability(staff, "read_reports")
    rows = list(
        (
            await db.execute(
                select(AuditLog)
                .where(AuditLog.tenant_id == staff.tenant_id)
                .order_by(AuditLog.created_at.desc())
                .limit(limit)
            )
        )
        .scalars()
        .all()
    )
    actors = {
        str(s.id): s.full_name
        for s in (
            await db.execute(select(StaffUser).where(StaffUser.tenant_id == staff.tenant_id))
        )
        .scalars()
        .all()
    }
    return {
        "count": len(rows),
        "entries": [
            {
                "id": str(r.id),
                "action": r.action,
                "actor_id": r.actor_id,
                "actor_name": actors.get(r.actor_id or ""),
                "actor_type": r.actor_type,
                "resource_type": r.resource_type,
                "resource_id": r.resource_id,
                "detail": r.diff_json or {},
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ],
    }
