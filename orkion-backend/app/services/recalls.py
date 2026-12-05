"""Safety recalls: issue one, match the cars it affects, notify once.

The audit found no recalls anywhere in the build — no campaigns, no matching,
and no recall text in the app — even though the spec treats a recall as the one
message that overrides every consent, quiet hour and fatigue cap. A dealer who
cannot tell an owner their car is unsafe has no product.

A campaign is matched to cars by make, model and year range through
`VehicleModel`, because that is what a manufacturer bulletin gives you. One
`VehicleRecall` row per car carries the state, and the unique constraint on
`(recall_id, vehicle_id)` is what makes issuing the same campaign twice
harmless: the second run matches the same cars, finds the rows already there
and notifies nobody again.
"""
from __future__ import annotations

import uuid
from datetime import date

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.engine import Recall, VehicleRecall
from app.models.vehicle import Vehicle, VehicleModel
from app.services.clock import now as clock_now
from app.services.decisions import log_decision

# Severities, worst first. The app shows the worst open campaign at the top.
SEVERITY_ORDER = {"critical": 0, "high": 1, "normal": 2, "low": 3}

# A row is finished only once the work is done; everything else is "open" to
# the owner, whether or not they have started booking it.
CLOSED_STATUSES = ("completed", "closed")


def _severity_rank(value: str | None) -> int:
    return SEVERITY_ORDER.get((value or "normal").lower(), 2)


async def match_vehicles(db: AsyncSession, recall: Recall) -> list[Vehicle]:
    """Every car this campaign covers, and a `VehicleRecall` row for each.

    Matching is on make, model and the year range, case-insensitively, within
    the campaign's own tenant. A missing make, model or bound widens the match
    rather than narrowing it to nothing — a bulletin that says "all years"
    means all years.

    Idempotent: cars already linked to the campaign keep the row they have.
    """
    stmt = (
        select(Vehicle)
        .join(VehicleModel, Vehicle.vehicle_model_id == VehicleModel.id)
        .where(Vehicle.tenant_id == recall.tenant_id)
    )
    if recall.affected_make:
        stmt = stmt.where(func.lower(VehicleModel.make) == recall.affected_make.strip().lower())
    if recall.affected_model:
        stmt = stmt.where(func.lower(VehicleModel.model) == recall.affected_model.strip().lower())
    if recall.year_from is not None:
        stmt = stmt.where(VehicleModel.year >= int(recall.year_from))
    if recall.year_to is not None:
        stmt = stmt.where(VehicleModel.year <= int(recall.year_to))

    vehicles = list((await db.execute(stmt)).scalars().all())
    if not vehicles:
        return []

    existing = set(
        (
            await db.execute(
                select(VehicleRecall.vehicle_id).where(VehicleRecall.recall_id == recall.id)
            )
        )
        .scalars()
        .all()
    )

    for vehicle in vehicles:
        if vehicle.id in existing:
            continue
        db.add(
            VehicleRecall(
                recall_id=recall.id,
                vehicle_id=vehicle.id,
                customer_id=vehicle.customer_id,
                status="open",
            )
        )
    await db.flush()
    return vehicles


async def issue_recall(
    db: AsyncSession,
    *,
    tenant_id: uuid.UUID,
    code: str,
    title: str,
    description: str | None = None,
    severity: str = "normal",
    make: str | None = None,
    model: str | None = None,
    year_from: int | None = None,
    year_to: int | None = None,
    remedy: str | None = None,
    labour_hours: float | None = None,
    today: date,
) -> dict:
    """Publish a campaign, match it to cars, and notify each owner exactly once.

    The campaign itself is keyed on `(tenant_id, code)`, so re-sending the same
    bulletin updates the wording instead of creating a second campaign. Each
    car is notified only if `notified_at` is still empty, and a reason-log row
    citing `recall.safety_override` is written per owner at that moment — so
    the owner can read why a recall reached them when their offers are off.
    """
    recall = (
        await db.execute(
            select(Recall).where(Recall.tenant_id == tenant_id, Recall.code == code)
        )
    ).scalar_one_or_none()

    created = recall is None
    if recall is None:
        recall = Recall(tenant_id=tenant_id, code=code, issued_date=today)
        db.add(recall)

    recall.title = title
    recall.description = description
    recall.severity = (severity or "normal").lower()
    recall.affected_make = make
    recall.affected_model = model
    recall.year_from = year_from
    recall.year_to = year_to
    recall.remedy = remedy
    recall.labour_hours = labour_hours
    if recall.issued_date is None:
        recall.issued_date = today
    await db.flush()

    vehicles = await match_vehicles(db, recall)
    by_vehicle = {v.id: v for v in vehicles}

    rows = list(
        (await db.execute(select(VehicleRecall).where(VehicleRecall.recall_id == recall.id)))
        .scalars()
        .all()
    )

    stamp = await clock_now(db, tenant_id)
    notified: list[dict] = []
    for row in rows:
        if row.notified_at is not None:
            continue
        row.notified_at = stamp
        vehicle = by_vehicle.get(row.vehicle_id)
        await log_decision(
            db,
            tenant_id=tenant_id,
            customer_id=row.customer_id,
            decision="send",
            rule_ids=["recall.safety_override"],
            summary=f"Safety recall {recall.code} sent: {recall.title}",
            facts={
                "recall_code": recall.code,
                "recall_id": str(recall.id),
                "vehicle_recall_id": str(row.id),
                "vehicle_id": str(row.vehicle_id),
                "vin": getattr(vehicle, "vin", None),
                "severity": recall.severity,
                "remedy": recall.remedy,
                "labour_hours": recall.labour_hours,
            },
        )
        notified.append({"vehicle_recall_id": str(row.id), "vehicle_id": str(row.vehicle_id)})

    await db.flush()
    return {
        "recall_id": str(recall.id),
        "code": recall.code,
        "title": recall.title,
        "severity": recall.severity,
        "issued_date": recall.issued_date.isoformat() if recall.issued_date else None,
        "created": created,
        "matched_vehicles": len(rows),
        "notified_now": len(notified),
        "already_notified": len(rows) - len(notified),
        "notified": notified,
    }


async def open_recalls(db: AsyncSession, vehicle_id: uuid.UUID) -> list[dict]:
    """Every campaign still outstanding on one car, worst and newest first."""
    rows = list(
        (
            await db.execute(
                select(VehicleRecall, Recall)
                .join(Recall, VehicleRecall.recall_id == Recall.id)
                .where(
                    VehicleRecall.vehicle_id == vehicle_id,
                    VehicleRecall.completed_at.is_(None),
                    or_(
                        VehicleRecall.status.is_(None),
                        VehicleRecall.status.notin_(CLOSED_STATUSES),
                    ),
                )
            )
        ).all()
    )

    out = [
        {
            "id": str(link.id),
            "recall_id": str(recall.id),
            "code": recall.code,
            "title": recall.title,
            "description": recall.description,
            "severity": recall.severity or "normal",
            "remedy": recall.remedy,
            "status": link.status or "open",
            "issued_date": recall.issued_date.isoformat() if recall.issued_date else None,
            "labour_hours": float(recall.labour_hours) if recall.labour_hours is not None else None,
        }
        for link, recall in rows
    ]
    # Worst severity first; inside one severity, the newest campaign leads.
    out.sort(key=lambda r: (_severity_rank(r["severity"]), -_date_key(r["issued_date"])))
    return out


def _date_key(iso: str | None) -> float:
    if not iso:
        return 0.0
    try:
        return date.fromisoformat(iso).toordinal()
    except ValueError:
        return 0.0


async def start_booking(
    db: AsyncSession,
    *,
    vehicle_recall_id: uuid.UUID,
    appointment_id: uuid.UUID | None = None,
    allowed_vehicle_ids: set[uuid.UUID] | None = None,
) -> dict | None:
    """Mark a campaign as being booked and hand back what needs booking.

    The app sends the owner straight into the service flow with the remedy and
    the labour hours already filled in, so nobody has to describe their own
    recall to an advisor.

    `allowed_vehicle_ids` is the caller's own cars. It narrows the lookup, so a
    recall id belonging to somebody else is not found at all and nothing is
    written before the caller is turned away.
    """
    query = (
        select(VehicleRecall, Recall)
        .join(Recall, VehicleRecall.recall_id == Recall.id)
        .where(VehicleRecall.id == vehicle_recall_id)
    )
    if allowed_vehicle_ids is not None:
        if not allowed_vehicle_ids:
            return None
        query = query.where(VehicleRecall.vehicle_id.in_(allowed_vehicle_ids))
    row = (await db.execute(query)).first()
    if row is None:
        return None
    link, recall = row

    if link.completed_at is None and (link.status or "open") not in CLOSED_STATUSES:
        link.status = "booking"
    if appointment_id is not None:
        link.booked_appointment_id = appointment_id

    await log_decision(
        db,
        tenant_id=recall.tenant_id,
        customer_id=link.customer_id,
        decision="act",
        rule_ids=["recall.safety_override"],
        summary=f"Owner started booking safety recall {recall.code}",
        facts={
            "recall_code": recall.code,
            "vehicle_recall_id": str(link.id),
            "vehicle_id": str(link.vehicle_id),
            "appointment_id": str(appointment_id) if appointment_id else None,
        },
    )
    await db.flush()

    return {
        "id": str(link.id),
        "recall_id": str(recall.id),
        "vehicle_id": str(link.vehicle_id),
        "code": recall.code,
        "title": recall.title,
        "severity": recall.severity or "normal",
        "status": link.status or "open",
        "booked_appointment_id": str(link.booked_appointment_id)
        if link.booked_appointment_id
        else None,
        "book": {
            "service_type": "recall",
            "reason": f"Safety recall {recall.code} — {recall.title}",
            "remedy": recall.remedy,
            "labour_hours": float(recall.labour_hours) if recall.labour_hours is not None else None,
            "estimated_minutes": int(float(recall.labour_hours) * 60)
            if recall.labour_hours is not None
            else None,
            "payable": False,
            "note": "A recall is carried out free of charge, whatever the car's warranty says.",
        },
    }


async def complete_recall(
    db: AsyncSession, *, vehicle_recall_id: uuid.UUID, appointment_id: uuid.UUID | None = None
) -> dict | None:
    """Close the campaign off for one car once the work has been done."""
    row = (
        await db.execute(
            select(VehicleRecall, Recall)
            .join(Recall, VehicleRecall.recall_id == Recall.id)
            .where(VehicleRecall.id == vehicle_recall_id)
        )
    ).first()
    if row is None:
        return None
    link, recall = row

    if link.completed_at is None:
        link.completed_at = await clock_now(db, recall.tenant_id)
    link.status = "completed"
    if appointment_id is not None:
        link.booked_appointment_id = appointment_id

    await log_decision(
        db,
        tenant_id=recall.tenant_id,
        customer_id=link.customer_id,
        decision="act",
        rule_ids=["recall.safety_override"],
        summary=f"Safety recall {recall.code} completed",
        facts={
            "recall_code": recall.code,
            "vehicle_recall_id": str(link.id),
            "vehicle_id": str(link.vehicle_id),
            "appointment_id": str(appointment_id) if appointment_id else None,
        },
    )
    await db.flush()

    return {
        "id": str(link.id),
        "recall_id": str(recall.id),
        "code": recall.code,
        "status": link.status,
        "completed_at": link.completed_at.isoformat() if link.completed_at else None,
        "booked_appointment_id": str(link.booked_appointment_id)
        if link.booked_appointment_id
        else None,
    }
