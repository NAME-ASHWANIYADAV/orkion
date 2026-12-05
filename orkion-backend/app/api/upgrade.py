"""Bring an already-seeded database up to the new feature set.

The live demo database was seeded before the audit's features existed, and the
original bootstrap seed disables itself once any staff user is present. This
router fills the new tables in place: offer rules, the rewards catalogue, part
readings taken from the repair-order history, loyalty points backfilled from
closed visits, a sample recall, owner addresses, consent rows and the holdout
assignment.

Every step is idempotent and each one is reported separately, so a partially
applied upgrade can simply be run again.
"""
from __future__ import annotations

import hashlib
import random
import uuid
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_staff, get_session
from app.models.ai import OwnerTwin
from app.models.engine import Consent, PartReading, Recall
from app.models.owner import Customer, OwnerAccount
from app.models.service import RepairOrder
from app.models.staff import StaffRole, StaffUser
from app.models.vehicle import Vehicle, VehicleModel
from app.services.clock import today as clock_today

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])

# Cities the seeded owners live in, so the season and nearest-store rules have
# something real to work with.
CITIES = ["Delhi", "Mumbai", "Bengaluru", "Pune", "Hyderabad", "Chennai", "Jaipur", "Kolkata"]

ADDRESSES = [
    "B-42, Greater Kailash II",
    "14 Hill Road, Bandra West",
    "302, 12th Main, Indiranagar",
    "7 Boat Club Road, Pune",
    "Plot 88, Jubilee Hills",
    "22 Besant Avenue, Adyar",
    "C-5 Civil Lines, Jaipur",
    "19 Southern Avenue, Kolkata",
]

# Rough city centres, enough for the nearest-store and drive-time maths.
CITY_LATLON = {
    "Delhi": (28.6139, 77.2090),
    "Mumbai": (19.0760, 72.8777),
    "Bengaluru": (12.9716, 77.5946),
    "Pune": (18.5204, 73.8567),
    "Hyderabad": (17.3850, 78.4867),
    "Chennai": (13.0827, 80.2707),
    "Jaipur": (26.9124, 75.7873),
    "Kolkata": (22.5726, 88.3639),
}

# What a workshop writes down at a visit, with a believable starting value.
READING_PARTS = {
    "tyre_front": (7.8, 1.1, "mm"),
    "tyre_rear": (7.5, 0.9, "mm"),
    "brake_pads": (10.5, 1.6, "mm"),
    "battery": (12.6, 0.2, "v"),
}


def _seeded(*parts: str) -> random.Random:
    """Deterministic: the same database always upgrades to the same numbers."""
    digest = hashlib.sha256("|".join(parts).encode()).hexdigest()
    return random.Random(int(digest[:16], 16))


async def _servicing_city(db: AsyncSession, customer: Customer) -> str | None:
    """The city of the workshop that last serviced this owner's car.

    Booking resolves the store the same way, so the owner's address and the
    store they are sent to end up in the same place and the drive time means
    something.
    """
    from app.models.service import RepairOrder
    from app.models.store import Store

    city = (
        await db.execute(
            select(Store.city)
            .join(RepairOrder, RepairOrder.store_id == Store.id)
            .join(Vehicle, Vehicle.id == RepairOrder.vehicle_id)
            .where(Vehicle.customer_id == customer.id)
            .order_by(RepairOrder.open_date.desc().nullslast())
            .limit(1)
        )
    ).scalar_one_or_none()
    if not city:
        return None
    # The seed writes "New Delhi"; the coordinate table is keyed on "Delhi".
    return "Delhi" if city.strip().lower() in ("new delhi", "delhi") else city.strip()


async def _require_admin(staff: StaffUser) -> None:
    if staff.role not in (StaffRole.dealer_admin, StaffRole.service_manager):
        raise HTTPException(status_code=403, detail="Dealer admin or service manager only")


@router.post("/upgrade-demo-data")
async def upgrade_demo_data(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    await _require_admin(staff)
    tenant_id = staff.tenant_id
    today = await clock_today(db, tenant_id)
    report: dict[str, object] = {}

    # ---------------------------------------------------- offer rules, rewards
    try:
        from app.services.offers import seed_rules

        await seed_rules(db, tenant_id)
        report["offer_rules"] = "seeded"
    except ImportError:
        report["offer_rules"] = "module not deployed yet"
    except Exception as exc:  # pragma: no cover - surfaced to the caller
        report["offer_rules"] = f"failed: {exc}"

    try:
        from app.services.loyalty_engine import seed_rewards

        await seed_rewards(db, tenant_id)
        report["rewards"] = "seeded"
    except ImportError:
        report["rewards"] = "module not deployed yet"
    except Exception as exc:
        report["rewards"] = f"failed: {exc}"

    # -------------------------------------------- addresses, cities, consents
    customers = list(
        (await db.execute(select(Customer).where(Customer.tenant_id == tenant_id))).scalars()
    )
    placed = 0
    consented = 0
    for i, customer in enumerate(customers):
        # An owner lives near the workshop that services their car. Handing out
        # cities round-robin put a Mumbai owner against a Delhi store and the
        # leave-by time came out at 58 hours.
        city = await _servicing_city(db, customer) or CITIES[i % len(CITIES)]
        if customer.city != city or customer.latitude is None:
            lat, lon = CITY_LATLON.get(city, CITY_LATLON["Delhi"])
            jitter = _seeded("addr", str(customer.id))
            customer.city = city
            customer.address = ADDRESSES[i % len(ADDRESSES)]
            customer.latitude = lat + jitter.uniform(-0.06, 0.06)
            customer.longitude = lon + jitter.uniform(-0.06, 0.06)
            placed += 1

        existing = (
            await db.execute(
                select(func.count(Consent.id)).where(Consent.customer_id == customer.id)
            )
        ).scalar() or 0
        if existing == 0:
            for purpose, granted in (
                ("marketing", bool(customer.marketing_consent)),
                ("service", bool(customer.service_consent)),
                ("usage", bool(customer.driving_insights_consent)),
            ):
                db.add(
                    Consent(
                        tenant_id=tenant_id,
                        customer_id=customer.id,
                        purpose=purpose,
                        channel=None,
                        granted=granted,
                        source="seed",
                        notice_version="1.0",
                    )
                )
            consented += 1
    report["addresses_set"] = placed
    report["consent_ledgers_opened"] = consented

    # --------------------------------------- part readings from visit history
    vehicles = list(
        (await db.execute(select(Vehicle).where(Vehicle.tenant_id == tenant_id))).scalars()
    )
    readings_added = 0
    for vehicle in vehicles:
        already = (
            await db.execute(
                select(func.count(PartReading.id)).where(PartReading.vehicle_id == vehicle.id)
            )
        ).scalar() or 0
        if already:
            continue

        orders = list(
            (
                await db.execute(
                    select(RepairOrder)
                    .where(RepairOrder.vehicle_id == vehicle.id)
                    .order_by(RepairOrder.open_date.asc().nullslast())
                )
            ).scalars()
        )
        if not orders:
            continue

        for part, (start, wear_per_visit, unit) in READING_PARTS.items():
            rng = _seeded("reading", str(vehicle.id), part)
            value = start
            for visit_no, order in enumerate(orders):
                measured_on = order.close_date or order.open_date
                if measured_on is None:
                    continue
                value = max(1.0, value - wear_per_visit * rng.uniform(0.75, 1.25))
                db.add(
                    PartReading(
                        vehicle_id=vehicle.id,
                        repair_order_id=order.id,
                        part_key=part,
                        value=round(value, 2),
                        unit=unit,
                        odometer_km=order.odometer_in,
                        measured_on=measured_on,
                    )
                )
                readings_added += 1
    report["part_readings_added"] = readings_added

    # ------------------------------------------- loyalty backfilled from visits
    try:
        from app.services.loyalty_engine import backfill_from_history, recompute_tier

        awarded = 0
        for customer in customers:
            awarded += await backfill_from_history(db, customer_id=customer.id) or 0
            await recompute_tier(db, customer.id)
        report["loyalty_points_awarded"] = awarded
    except ImportError:
        report["loyalty"] = "module not deployed yet"
    except Exception as exc:
        report["loyalty"] = f"failed: {exc}"

    # ----------------------------------------------------------- sample recall
    try:
        from app.services.recalls import issue_recall

        existing_recalls = (
            await db.execute(select(func.count(Recall.id)).where(Recall.tenant_id == tenant_id))
        ).scalar() or 0
        if existing_recalls == 0:
            # Match the most common seeded model so the banner has somewhere to land.
            top = (
                await db.execute(
                    select(VehicleModel.make, VehicleModel.model, func.min(VehicleModel.year))
                    .join(Vehicle, Vehicle.vehicle_model_id == VehicleModel.id)
                    .where(Vehicle.tenant_id == tenant_id)
                    .group_by(VehicleModel.make, VehicleModel.model)
                    .order_by(func.count(Vehicle.id).desc())
                    .limit(1)
                )
            ).first()
            if top:
                make, model, year = top
                result = await issue_recall(
                    db,
                    tenant_id=tenant_id,
                    code="RC-2026-014",
                    title="Fuel pump impeller inspection",
                    description=(
                        "A batch of fuel pump impellers may swell and stall the engine. "
                        "The dealer will inspect and replace the pump at no cost."
                    ),
                    severity="high",
                    make=make,
                    model=model,
                    year_from=year - 1,
                    year_to=year + 2,
                    remedy="Inspect and replace the fuel pump assembly.",
                    labour_hours=1.5,
                    today=today,
                )
                report["recall"] = result
            else:
                report["recall"] = "no vehicles to match"
        else:
            report["recall"] = "already present"
    except ImportError:
        report["recall"] = "module not deployed yet"
    except Exception as exc:
        report["recall"] = f"failed: {exc}"

    # -------------------------------------------------------------- holdout arm
    try:
        from app.services.kpi import assign_holdout

        report["holdout_assigned"] = await assign_holdout(db, tenant_id=tenant_id)
    except ImportError:
        report["holdout"] = "module not deployed yet"
    except Exception as exc:
        report["holdout"] = f"failed: {exc}"

    # ------------------------------------------------------- twins up to date
    try:
        from app.services.owner_twin import refresh_twin

        rebuilt = 0
        for customer in customers:
            try:
                await refresh_twin(db, customer.id)
                rebuilt += 1
            except Exception:
                continue
        report["twins_rebuilt"] = rebuilt
    except ImportError:
        report["twins"] = "rebuild helper not available"
    except Exception as exc:
        report["twins"] = f"failed: {exc}"

    # ------------------------------------------------- a month of KPI history
    # The dealer's numbers and the holdout comparison need something to show
    # before anyone has closed a month. Six months back, each one frozen except
    # the current one, which keeps moving as the demo runs.
    try:
        from app.services.kpi import period_of, snapshot_month

        months: list[str] = []
        year, month = today.year, today.month
        for _ in range(6):
            months.append(f"{year:04d}-{month:02d}")
            month -= 1
            if month == 0:
                month, year = 12, year - 1
        current = period_of(today)
        taken = 0
        for period in reversed(months):
            try:
                rows = await snapshot_month(
                    db, tenant_id=tenant_id, period_month=period, freeze=period != current
                )
                taken += len(rows)
            except Exception:
                continue
        report["kpi_rows_written"] = taken
    except ImportError:
        report["kpi"] = "module not deployed yet"
    except Exception as exc:
        report["kpi"] = f"failed: {exc}"

    # ── the two roles the first seed never created (F14) ─────────────────────
    # The permissions matrix has carried five roles all along, but only three
    # of them had anyone to sign in as, so nobody could see the call queue or
    # the cases-board landing. Both are store 1, beside the existing advisor.
    try:
        from app.core.security import hash_password
        from app.models.store import Store

        store_id = (
            await db.execute(
                select(Store.id).where(Store.tenant_id == tenant_id).order_by(Store.name).limit(1)
            )
        ).scalar_one_or_none()
        added_staff = []
        if store_id is not None:
            for name, email, role in (
                ("Sameer Khan", "sameer.khan@prestige.in", StaffRole.bdc_agent),
                ("Kiran Rao", "kiran.rao@prestige.in", StaffRole.service_manager),
            ):
                exists = (
                    await db.execute(select(StaffUser.id).where(StaffUser.email == email))
                ).scalar_one_or_none()
                if exists is None:
                    db.add(
                        StaffUser(
                            tenant_id=tenant_id,
                            store_id=store_id,
                            role=role,
                            full_name=name,
                            email=email,
                            hashed_password=hash_password("Orkion@123"),
                            is_active=True,
                        )
                    )
                    added_staff.append(email)
            await db.flush()
        report["staff_added"] = added_staff
    except Exception as exc:
        report["staff"] = f"failed: {exc}"

    # ── the rest of the glovebox (F1) ────────────────────────────────────────
    # The seed filed insurance and the registration only. The spec's glovebox
    # is five papers, and one of them has to be close to running out or the
    # nightly expiry scan has nothing to find and nothing to prove.
    try:
        from app.models.document import DocType, Document

        papers = 0
        near_expiry = 0
        pairs = list(
            (
                await db.execute(
                    select(Customer, Vehicle)
                    .join(Vehicle, Vehicle.customer_id == Customer.id)
                    .where(Customer.tenant_id == tenant_id)
                )
            ).all()
        )
        for index, (customer, vehicle) in enumerate(pairs):
            have = set(
                (
                    await db.execute(
                        select(Document.doc_type).where(Document.vehicle_id == vehicle.id)
                    )
                )
                .scalars()
                .all()
            )
            have = {d.value if hasattr(d, "value") else str(d) for d in have}
            rng = _seeded("glovebox", str(vehicle.id))
            # The PUC is the paper that genuinely runs out every six months in
            # India, so it is the one placed inside the 30-day window.
            wanted = [
                (
                    DocType.puc,
                    "PUC_Certificate.pdf",
                    "Authorised PUC Centre",
                    # Inside the 15-day PUC notice window, so the nightly sweep
                    # has a real paper to find and the renewal proposal it
                    # writes is the one the spec describes.
                    today + timedelta(days=4 + index % 9),
                ),
                (
                    DocType.warranty_card,
                    "Warranty_Card.pdf",
                    "Manufacturer",
                    vehicle.warranty_expiry_date,
                ),
                (
                    DocType.fastag,
                    "FASTag_Account.pdf",
                    "ICICI Bank FASTag",
                    today + timedelta(days=300 + rng.randrange(0, 120)),
                ),
            ]
            for doc_type, filename, issuer, expires in wanted:
                if doc_type.value in have:
                    continue
                db.add(
                    Document(
                        tenant_id=tenant_id,
                        customer_id=customer.id,
                        vehicle_id=vehicle.id,
                        doc_type=doc_type,
                        file_path=f"seed/{vehicle.id}/{filename}",
                        original_filename=filename,
                        expires_at=expires,
                        issuer=issuer,
                        doc_number=f"{doc_type.value.upper()[:3]}-{str(vehicle.id)[:8].upper()}",
                        ocr_confidence=round(0.88 + rng.random() * 0.1, 2),
                        verified=True,
                    )
                )
                papers += 1
                if expires and 0 <= (expires - today).days <= 30:
                    near_expiry += 1
        # A PUC this upgrade wrote on an earlier run may sit just outside the
        # window. Pull those in, so the sweep is demonstrable on any database.
        pulled = 0
        stale_pucs = list(
            (
                await db.execute(
                    select(Document).where(
                        Document.tenant_id == tenant_id,
                        Document.doc_type == DocType.puc,
                        Document.file_path.like("seed/%"),
                    )
                )
            )
            .scalars()
            .all()
        )
        for position, doc in enumerate(stale_pucs):
            days = (doc.expires_at - today).days if doc.expires_at else 999
            if days > 14:
                doc.expires_at = today + timedelta(days=4 + position % 9)
                pulled += 1
                near_expiry += 1
        await db.flush()
        report["glovebox_papers_added"] = papers
        report["glovebox_puc_pulled_into_window"] = pulled
        report["glovebox_near_expiry"] = near_expiry
    except Exception as exc:
        report["glovebox"] = f"failed: {exc}"

    # ── the warranty contrast the spec is built on (F6) ──────────────────────
    # Owner A drives 80 km a day and is supposed to reach the end of cover on
    # distance well before Owner B reaches it on time. With an open-ended km
    # limit that can never happen, so every demo car carries the km cap its
    # warranty actually has: three years or 40,000 km, whichever comes first.
    try:
        cap_set = 0
        vehicles = list(
            (
                await db.execute(select(Vehicle).where(Vehicle.tenant_id == tenant_id))
            )
            .scalars()
            .all()
        )
        for vehicle in vehicles:
            if (vehicle.warranty_distance_km or 0) > 60_000 or not vehicle.warranty_distance_km:
                vehicle.warranty_distance_km = 40_000
                cap_set += 1
        await db.flush()
        report["warranty_caps_set"] = cap_set
    except Exception as exc:
        report["warranty_caps"] = f"failed: {exc}"

    # ── owners who have actually stopped coming (F15) ─────────────────────────
    # Every seeded owner had been in within the year, so churn risk was 0.00
    # for all thirteen and the at-risk figure opened to an empty list — the one
    # number a loyalty product is judged on had nobody behind it.
    #
    # Rather than write a score in, two owners well away from the demo pair are
    # given the history of someone who drifted off: their visits are moved back
    # so the last one really was a year and a half, and two and a half years,
    # ago. Arjun and Priya are left alone, because the warranty and home-layout
    # contrasts are built on them.
    try:
        lapsed: list[dict] = []
        for email, months in (("sanjay.mishra@demo.in", 20), ("vikas.chandra@demo.in", 31)):
            row = (
                await db.execute(
                    select(Customer, OwnerAccount)
                    .join(OwnerAccount, Customer.owner_account_id == OwnerAccount.id)
                    .where(
                        Customer.tenant_id == tenant_id,
                        OwnerAccount.email == email,
                    )
                )
            ).first()
            if row is None:
                continue
            customer, owner = row
            vehicle_ids = list(
                (
                    await db.execute(
                        select(Vehicle.id).where(Vehicle.customer_id == customer.id)
                    )
                )
                .scalars()
                .all()
            )
            if not vehicle_ids:
                continue
            orders = list(
                (
                    await db.execute(
                        select(RepairOrder)
                        .where(RepairOrder.vehicle_id.in_(vehicle_ids))
                        .order_by(RepairOrder.close_date.desc().nullslast())
                    )
                )
                .scalars()
                .all()
            )
            closed = [o for o in orders if o.close_date]
            if not closed:
                continue
            target = today - timedelta(days=int(months * 30))
            if closed[0].close_date <= target:
                # Already lapsed from an earlier run; nothing to move.
                lapsed.append({"owner": owner.full_name, "months": months, "moved": 0})
                continue
            # Shift the whole history by one offset, so the gaps between their
            # visits stay as they were and only the end of the history moves.
            shift = closed[0].close_date - target
            moved = 0
            for order in orders:
                if order.close_date:
                    order.close_date = order.close_date - shift
                if order.open_date:
                    order.open_date = order.open_date - shift
                moved += 1
            lapsed.append({"owner": owner.full_name, "months": months, "moved": moved})
        await db.flush()

        # The twin is what the at-risk list reads, so it is recomputed here
        # rather than waiting for the owner to open the app.
        from app.services.owner_twin import refresh_twin

        for email in ("sanjay.mishra@demo.in", "vikas.chandra@demo.in"):
            row = (
                await db.execute(
                    select(Customer.id)
                    .join(OwnerAccount, Customer.owner_account_id == OwnerAccount.id)
                    .where(
                        Customer.tenant_id == tenant_id,
                        OwnerAccount.email == email,
                    )
                )
            ).first()
            if row is not None:
                await refresh_twin(db, row[0])
        report["lapsed_owners"] = lapsed
    except Exception as exc:
        report["lapsed_owners"] = f"failed: {exc}"

    await db.commit()
    report["status"] = "ok"
    report["effective_date"] = today.isoformat()
    return report


@router.get("/upgrade-status")
async def upgrade_status(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """What the new tables hold right now — a quick check before a demo."""
    await _require_admin(staff)
    tenant_id = staff.tenant_id

    async def count(model, *where):
        stmt = select(func.count(model.id))
        for clause in where:
            stmt = stmt.where(clause)
        return int((await db.execute(stmt)).scalar() or 0)

    from app.models.engine import (
        KpiSnapshot,
        Offer,
        OfferRule,
        Reward,
        StaffTask,
        Trip,
        VehicleRecall,
    )

    return {
        "effective_date": (await clock_today(db, tenant_id)).isoformat(),
        "offer_rules": await count(OfferRule, OfferRule.tenant_id == tenant_id),
        "offers": await count(Offer, Offer.tenant_id == tenant_id),
        "rewards": await count(Reward, Reward.tenant_id == tenant_id),
        "recalls": await count(Recall, Recall.tenant_id == tenant_id),
        "vehicle_recalls": await count(VehicleRecall),
        "part_readings": await count(PartReading),
        "trips": await count(Trip, Trip.tenant_id == tenant_id),
        "consents": await count(Consent, Consent.tenant_id == tenant_id),
        "staff_tasks": await count(StaffTask, StaffTask.tenant_id == tenant_id),
        "kpi_snapshots": await count(KpiSnapshot, KpiSnapshot.tenant_id == tenant_id),
        "holdout_owners": await count(OwnerTwin, OwnerTwin.holdout_group.is_(True)),
    }
