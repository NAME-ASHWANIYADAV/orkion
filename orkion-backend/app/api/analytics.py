"""The manager dashboard.

The audit found this screen was counts only: no holdout group to compare
against, no monthly report, no way to close a month, and a "100% reply rate"
sitting next to a hand-off nobody had answered. That last one came from
averaging `owner_twins.response_rate`, a column that defaults to 1.0 — so an
owner we had never written to counted as a perfect replier.

Every figure on this screen now comes from `app/services/kpi.py`, where the
definitions are written down once: a reply rate is replies over *delivered*
messages, per channel, and a silence is a real decision that gets shown.

The existing `/kpis`, `/churn-list` and `/service-summary` endpoints still
answer the shapes the app already reads — `/kpis` has the honest reply rate and
a `silent_decisions` count added, and its open-case number now comes from the
same query as the cases board.
"""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.staff import audit, open_case_count
from app.core.deps import get_current_staff, require_role
from app.db.session import get_session
from app.models.ai import MessageOutbox, OwnerTwin
from app.models.owner import Customer
from app.models.staff import StaffRole, StaffUser
from app.models.vehicle import Vehicle
from app.services.clock import now, today
from app.services.kpi import (
    AT_RISK,
    DELIVERED_STATUSES,
    month_bounds,
    service_times,
    assign_holdout,
    engagement_for_tenant,
    headline,
    is_frozen,
    metrics_for,
    period_of,
    snapshot_month,
)

router = APIRouter(prefix="/api/v1/analytics", tags=["analytics"])


async def _month(
    db: AsyncSession, staff: StaffUser, month: str | None
) -> str:
    """The month being asked about, defaulting to the one the app thinks it is."""
    if month is None:
        return period_of(await today(db, staff.tenant_id))
    if len(month) != 7 or month[4] != "-" or not month[:4].isdigit() or not month[5:].isdigit():
        raise HTTPException(status_code=422, detail="month must look like YYYY-MM")
    return month


# ── the two arms, side by side ────────────────────────────────────────────────


@router.get("/dashboard")
async def get_dashboard(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
    month: str | None = Query(None, description="YYYY-MM; defaults to the current month"),
) -> dict:
    """The AI arm and the holdout side by side, and the difference between them.

    `delta` is AI minus holdout, so a negative churn delta and a negative
    opt-out delta are ORKION earning its place, and a positive lifetime-value
    delta is the same claim in money.
    """
    period = await _month(db, staff, month)
    result = await headline(db, tenant_id=staff.tenant_id, period_month=period)
    held = int(
        (
            await db.execute(
                select(func.count(OwnerTwin.id)).where(
                    OwnerTwin.tenant_id == staff.tenant_id,
                    OwnerTwin.holdout_group.is_(True),
                )
            )
        ).scalar()
        or 0
    )
    total = int(
        (
            await db.execute(
                select(func.count(OwnerTwin.id)).where(OwnerTwin.tenant_id == staff.tenant_id)
            )
        ).scalar()
        or 0
    )
    result["holdout_assigned"] = held
    result["holdout_share"] = round(held / total, 4) if total else 0.0
    return result


@router.get("/report")
async def get_report(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    db: Annotated[AsyncSession, Depends(get_session)],
    month: str | None = Query(None, description="YYYY-MM; defaults to the current month"),
) -> dict:
    """The full monthly report: engagement, business and service, both arms.

    While the month is open these figures are computed on read, so they move
    with the data. Once the month is closed `frozen` is true and the numbers are
    read back from the snapshot exactly as they were — see `/close-month`.
    """
    period = await _month(db, staff, month)
    ai, ai_frozen = await metrics_for(
        db, tenant_id=staff.tenant_id, period_month=period, arm="ai"
    )
    holdout, holdout_frozen = await metrics_for(
        db, tenant_id=staff.tenant_id, period_month=period, arm="holdout"
    )
    head = await headline(db, tenant_id=staff.tenant_id, period_month=period)

    return {
        "period_month": period,
        "frozen": bool(ai_frozen and holdout_frozen),
        "generated_at": (await now(db, staff.tenant_id)).isoformat(),
        "headline": head,
        # The AI arm is what the dealer runs on, so its sections sit at the top
        # level where the report reads them. Both arms are below.
        "engagement": ai.get("engagement", {}),
        "business": ai.get("business", {}),
        "service": ai.get("service", {}),
        "arms": {"ai": ai, "holdout": holdout},
    }


@router.post("/close-month")
async def close_month(
    staff: Annotated[StaffUser, Depends(require_role(StaffRole.dealer_admin))],
    db: Annotated[AsyncSession, Depends(get_session)],
    month: str | None = Query(None, description="YYYY-MM; defaults to the current month"),
) -> dict:
    """Freeze the month. A closed month reads the same forever after.

    Calling this twice does not recompute: `snapshot_month` refuses to write a
    frozen row, so the second call returns the stored figures unchanged. That is
    the proof the audit asked for — `already_closed` says which call you got.
    """
    period = await _month(db, staff, month)
    already = await is_frozen(db, tenant_id=staff.tenant_id, period_month=period)
    rows = await snapshot_month(
        db, tenant_id=staff.tenant_id, period_month=period, freeze=True
    )
    await audit(
        db,
        staff,
        action="analytics.close_month",
        resource_type="kpi_snapshot",
        resource_id=period,
        diff={"already_closed": already, "arms": [row.arm for row in rows]},
    )
    await db.commit()
    return {
        "period_month": period,
        "frozen": True,
        "already_closed": already,
        "arms": {
            row.arm: {"frozen": row.frozen, "metrics": row.metrics_json} for row in rows
        },
    }


@router.post("/assign-holdout")
async def post_assign_holdout(
    staff: Annotated[StaffUser, Depends(require_role(StaffRole.dealer_admin))],
    db: Annotated[AsyncSession, Depends(get_session)],
    pct: int = Query(10, ge=0, le=50, description="Share of owners held back"),
) -> dict:
    """Place owners in the holdout arm, by a hash of their id.

    Stable: the arm comes from the owner's id, so running this again never moves
    anybody. That is what makes the month-on-month comparison mean anything.
    """
    held = await assign_holdout(db, tenant_id=staff.tenant_id, pct=pct)
    total = int(
        (
            await db.execute(
                select(func.count(OwnerTwin.id)).where(OwnerTwin.tenant_id == staff.tenant_id)
            )
        ).scalar()
        or 0
    )
    await audit(
        db,
        staff,
        action="analytics.assign_holdout",
        resource_type="owner_twin",
        resource_id=None,
        diff={"pct": pct, "holdout": held, "twins": total},
    )
    await db.commit()
    return {
        "pct": pct,
        "holdout": held,
        "ai": total - held,
        "twins": total,
        "holdout_share": round(held / total, 4) if total else 0.0,
        "stable": True,
    }


# ── the endpoints the app already calls ───────────────────────────────────────


@router.get("/kpis")
async def get_kpis(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    """The KPI strip. Same field names as before, honest numbers behind them."""
    tenant_id = staff.tenant_id
    period = period_of(await today(session, tenant_id))

    total_customers = await session.scalar(
        select(func.count(Customer.id)).where(Customer.tenant_id == tenant_id)
    )
    total_vehicles = await session.scalar(
        select(func.count(Vehicle.id)).where(Vehicle.tenant_id == tenant_id)
    )
    high_churn = await session.scalar(
        select(func.count(OwnerTwin.id)).where(
            OwnerTwin.tenant_id == tenant_id,
            OwnerTwin.churn_risk_score > AT_RISK,
        )
    )
    outbox_queued = await session.scalar(
        select(func.count(MessageOutbox.id)).where(
            MessageOutbox.tenant_id == tenant_id,
            MessageOutbox.status == "queued",
        )
    )
    delivered_total = await session.scalar(
        select(func.count(MessageOutbox.id)).where(
            MessageOutbox.tenant_id == tenant_id,
            MessageOutbox.status.in_(DELIVERED_STATUSES),
            MessageOutbox.cancelled_at.is_(None),
        )
    )

    # The open-case number comes from the same query the cases board runs, so
    # the header can no longer say two while the board shows one.
    open_cases = await open_case_count(session, staff)

    engagement = await engagement_for_tenant(
        session, tenant_id=tenant_id, period_month=period
    )

    return {
        "total_customers": total_customers or 0,
        "total_vehicles": total_vehicles or 0,
        "high_churn_risk": high_churn or 0,
        "open_cases": open_cases,
        "outbox_queued": outbox_queued or 0,
        # Replies over delivered messages this month — not an average of a
        # stored per-owner rate that starts life at 1.0.
        "avg_response_rate": engagement["reply_rate"],
        "reply_rate": engagement["reply_rate"],
        "reply_rate_by_channel": engagement["reply_rate_by_channel"],
        "messages_delivered_this_month": engagement["delivered"],
        "messages_delivered_total": delivered_total or 0,
        "replies_this_month": engagement["replies"],
        "silent_decisions": engagement["silent_decisions"],
        "decisions_this_month": engagement["decisions"],
        "period_month": period,
    }


@router.get("/churn-list")
async def get_churn_list(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
    limit: int = Query(20, ge=1, le=200),
) -> list[dict]:
    """Owners most at risk of leaving, worst first."""
    from app.models.owner import OwnerAccount

    day = await today(session, staff.tenant_id)
    rows = (
        await session.execute(
            select(OwnerTwin, Customer, OwnerAccount.full_name)
            .join(Customer, OwnerTwin.customer_id == Customer.id)
            .join(OwnerAccount, Customer.owner_account_id == OwnerAccount.id)
            .where(
                OwnerTwin.tenant_id == staff.tenant_id,
                OwnerTwin.churn_risk_score > AT_RISK,
            )
            .order_by(OwnerTwin.churn_risk_score.desc())
            .limit(limit)
        )
    ).all()

    return [
        {
            "customer_id": str(customer.id),
            "full_name": full_name or "Unknown",
            "churn_risk_score": twin.churn_risk_score,
            "loyalty_tier": twin.loyalty_tier,
            "last_service_date": twin.last_service_date.isoformat()
            if twin.last_service_date
            else None,
            "days_since_service": (day - twin.last_service_date).days
            if twin.last_service_date
            else None,
            "has_open_complaint": twin.has_open_complaint,
            "in_workshop": twin.in_workshop,
            "holdout_group": bool(twin.holdout_group),
            # Written where the score is worked out, so a figure and its
            # explanation can never drift apart. The list wants the words; the
            # console wants the weights as well, and reads the same rows.
            "reasons": [
                r["text"] if isinstance(r, dict) else str(r)
                for r in ((twin.extended_json or {}).get("churn_reasons") or [])
            ],
        }
        for twin, customer, full_name in rows
    ]


@router.get("/service-summary")
async def get_service_summary(
    staff: Annotated[StaffUser, Depends(get_current_staff)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> dict:
    from app.models.service import RepairOrder, RepairOrderStatus

    status_counts = {}
    for status in RepairOrderStatus:
        count = await session.scalar(
            select(func.count(RepairOrder.id)).where(
                RepairOrder.tenant_id == staff.tenant_id,
                RepairOrder.status == status,
            )
        )
        status_counts[status.value] = count or 0

    # The spec's two service figures: how long a complaint takes to close, and
    # how long a hand-off waits for a person. They come from the same function
    # the monthly report uses, so the board and the report never disagree.
    ids = list(
        (
            await session.execute(
                select(Customer.id).where(Customer.tenant_id == staff.tenant_id)
            )
        )
        .scalars()
        .all()
    )
    period = period_of(await today(session, staff.tenant_id))
    start, end = month_bounds(period)
    times = await service_times(session, ids=ids, start=start, end=end)

    return {
        "period_month": period,
        "repair_orders_by_status": status_counts,
        **times,
    }
