"""The measurement layer: holdout assignment, monthly metrics, month close.

The ideation spec says ORKION must prove it works, not assert it. That means
two things this module owns:

1. A **holdout group** — a stable 10% of owners ORKION stays quiet for, so the
   dealer can read the AI arm and the silent arm side by side. Stable means the
   assignment comes from the owner's id, never from a random draw, so re-running
   it never moves anybody between arms.

2. **One frozen row per month per arm** in `kpi_snapshots`. While the month is
   open the row is recomputed on read. Once it is closed it is frozen, and a
   frozen row is never written again — a closed month reads the same forever.

Definitions that the audit called out, spelled out once here so the dashboard,
the report and the mobile app all mean the same thing:

* **reply rate** is replies divided by *delivered* messages, counted per
  channel. Never messages queued, never an average of a stored per-owner
  `response_rate` column that defaults to 1.0 — that is what produced the
  "100% reply rate" the audit found sitting next to an unanswered hand-off.
* **silent decisions** are `Decision` rows with `decision="silence"`. Silence is
  a real outcome of the policy gate, not a missing one, so the dashboard shows
  it rather than hiding it.
* **churn rate** is owners who have lapsed (no workshop visit in 18 months as of
  the end of the month) over the owners in the arm. The churn *risk* score is
  reported separately as `at_risk`, because a prediction is not an outcome.
"""
from __future__ import annotations

import hashlib
import statistics
import uuid
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai import (
    Case,
    Conversation,
    Decision,
    Message,
    MessageOutbox,
    OwnerTwin,
)
from app.models.document import Document
from app.models.engine import KpiSnapshot, Offer, VehicleRecall
from app.models.owner import Customer
from app.models.service import (
    Appointment,
    AppointmentStatus,
    RepairOrder,
    ServiceType,
    WorkshopSlot,
)
from app.models.vehicle import Vehicle

ARMS = ("ai", "holdout")

# Delivered means it left the building. Queued and cancelled messages are not
# delivered, so they never sit in the denominator of a reply rate.
# Above this, an owner counts as at risk of leaving. The headline figure and
# the list it opens to once read 0.6 and 0.5, so the dashboard said one owner
# while the list behind it named two. One number, read by both.
AT_RISK = 0.5

DELIVERED_STATUSES = ("sent", "delivered")

# An owner is lapsed once their own service window has gone by and this long
# has passed without them coming in. The spec measures it against the personal
# window, not a flat interval, and that matters: 18 months since a visit made
# a careful owner of a low-mileage car look lapsed while a hard-driven car two
# months overdue looked fine. Both arms are measured the same way, so the
# holdout comparison only means something if the rule tracks the owner.
LAPSED_GRACE_DAYS = 60

# Fallback for an owner with no personal window yet — a car just delivered, or
# a twin that has never been built.
LAPSED_DAYS = 548  # 18 months

# How long after a message a booking still counts as following from it.
BOOKING_ATTRIBUTION_DAYS = 7

# Replies land after the message. A message sent on the 30th may be answered on
# the 2nd, so replies are read up to this far past the end of the month.
REPLY_GRACE_DAYS = 7

# Staff replies in a thread carry one of these roles. "assistant" is ORKION.
STAFF_ROLES = ("staff", "advisor", "agent", "human")


# ── helpers ───────────────────────────────────────────────────────────────────


def month_bounds(period_month: str) -> tuple[datetime, datetime]:
    """`"2026-11"` to the half-open window `[1 Nov, 1 Dec)` in UTC."""
    try:
        year, month = int(period_month[:4]), int(period_month[5:7])
        start = datetime(year, month, 1, tzinfo=timezone.utc)
    except (ValueError, IndexError) as exc:
        raise ValueError(f"period_month must look like YYYY-MM, got {period_month!r}") from exc
    end = datetime(year + 1, 1, 1, tzinfo=timezone.utc) if month == 12 else datetime(
        year, month + 1, 1, tzinfo=timezone.utc
    )
    return start, end


def period_of(day: date) -> str:
    return f"{day.year:04d}-{day.month:02d}"


def _median(values: list[float]) -> float | None:
    return round(statistics.median(values), 2) if values else None


def _rate(numerator: int, denominator: int) -> float:
    """A rate with an honest zero: no denominator means no rate, not 100%."""
    if not denominator:
        return 0.0
    return round(numerator / denominator, 4)


def _hours(later: datetime | None, earlier: datetime | None) -> float | None:
    if not later or not earlier:
        return None
    if later.tzinfo is None:
        later = later.replace(tzinfo=timezone.utc)
    if earlier.tzinfo is None:
        earlier = earlier.replace(tzinfo=timezone.utc)
    return max((later - earlier).total_seconds() / 3600.0, 0.0)


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


# ── the holdout group ─────────────────────────────────────────────────────────


def in_holdout(customer_id: uuid.UUID | str, pct: int = 10) -> bool:
    """Whether this owner sits in the holdout arm.

    Derived from the id alone, so the answer is the same in every process, on
    every run, forever. Nobody is ever moved by re-running the assignment.
    """
    digest = hashlib.sha256(str(customer_id).encode()).hexdigest()
    return int(digest, 16) % 100 < pct


async def assign_holdout(db: AsyncSession, *, tenant_id: uuid.UUID, pct: int = 10) -> int:
    """Write the stable holdout flag onto every twin in the tenant.

    Returns how many owners are in the holdout arm afterwards. Idempotent: run
    it twice and the same owners are flagged, so nothing moves.
    """
    twins = list(
        (await db.execute(select(OwnerTwin).where(OwnerTwin.tenant_id == tenant_id)))
        .scalars()
        .all()
    )
    # Taking everyone the hash puts under the threshold gives 10% on average
    # but not on the day: with 14 owners it picked 2, and the dashboard then
    # compared a 14% arm against the rest and called it a 10% holdout. Ranking
    # by the hash and taking exactly the top share keeps the choice stable —
    # the same owners, every run — while making the size right.
    wanted = round(len(twins) * pct / 100)
    ranked = sorted(twins, key=lambda t: hashlib.sha256(str(t.customer_id).encode()).hexdigest())
    chosen = {t.customer_id for t in ranked[:wanted]}

    held = 0
    for twin in twins:
        flag = twin.customer_id in chosen
        if twin.holdout_group != flag:
            twin.holdout_group = flag
        if flag:
            held += 1
    await db.flush()
    return held


async def _cohort(db: AsyncSession, *, tenant_id: uuid.UUID, arm: str) -> list[uuid.UUID]:
    """The customer ids in one arm. An owner with no twin yet is in the AI arm."""
    if arm not in ARMS:
        raise ValueError(f"arm must be one of {ARMS}, got {arm!r}")
    query = (
        select(Customer.id)
        .outerjoin(OwnerTwin, OwnerTwin.customer_id == Customer.id)
        .where(Customer.tenant_id == tenant_id)
    )
    if arm == "holdout":
        query = query.where(OwnerTwin.holdout_group.is_(True))
    else:
        query = query.where(
            or_(OwnerTwin.id.is_(None), OwnerTwin.holdout_group.is_(False))
        )
    return list((await db.execute(query)).scalars().all())


# ── the monthly figures ───────────────────────────────────────────────────────


async def compute_metrics(
    db: AsyncSession, *, tenant_id: uuid.UUID, period_month: str, arm: str
) -> dict:
    """Every figure the spec names, for one arm over one month."""
    start, end = month_bounds(period_month)
    end_date = (end - timedelta(days=1)).date()
    ids = await _cohort(db, tenant_id=tenant_id, arm=arm)
    owners = len(ids)

    empty = {
        "arm": arm,
        "period_month": period_month,
        "owners": 0,
        "churn": {"rate": 0.0, "lapsed": 0, "at_risk": 0, "at_risk_rate": 0.0},
        "lifetime_value": {"mean": 0.0, "total": 0.0, "revenue_this_month": 0.0},
        "opt_out": {"rate": 0.0, "opted_out": 0},
        "engagement": {
            "delivered": 0,
            "replies": 0,
            "reply_rate": 0.0,
            "reply_rate_by_channel": {},
            "messages_per_owner": 0.0,
            "silent_decisions": 0,
            "decisions": 0,
            "silence_share": 0.0,
        },
        "business": {
            "reminders_delivered": 0,
            "bookings_after_reminders": 0,
            "booking_rate_after_reminders": 0.0,
            "on_time_service_rate": 0.0,
            "appointments_kept": 0,
            "appointments_missed": 0,
            "offer_revenue": 0.0,
            "offers_accepted": 0,
            "seasonal_checks_done": 0,
            "recall_completion_rate": 0.0,
            "recalls_open": 0,
            "glovebox_up_to_date_rate": 0.0,
        },
        "service": {
            "complaint_resolution_median_hours": None,
            "complaints_resolved": 0,
            "handoff_response_median_hours": None,
            "handoffs": 0,
            "handoffs_unanswered": 0,
            "handoff_answered_rate": 0.0,
        },
    }
    if not ids:
        return empty

    # ── churn: lapsed owners, and the predicted risk alongside it ──
    # Vehicles tie a repair order to the owner who drives it, so the last
    # workshop visit per owner is the newest close (or open) date across them.
    lapse_cutoff = end_date - timedelta(days=LAPSED_DAYS)
    last_visit: dict[uuid.UUID, date | None] = {cid: None for cid in ids}
    for customer_id, visited in (
        await db.execute(
            select(
                Vehicle.customer_id,
                func.max(func.coalesce(RepairOrder.close_date, RepairOrder.open_date)),
            )
            .join(RepairOrder, RepairOrder.vehicle_id == Vehicle.id)
            .where(Vehicle.customer_id.in_(ids), RepairOrder.open_date < end.date())
            .group_by(Vehicle.customer_id)
        )
    ).all():
        last_visit[customer_id] = visited
    twins = list(
        (await db.execute(select(OwnerTwin).where(OwnerTwin.customer_id.in_(ids))))
        .scalars()
        .all()
    )
    due_by_customer = {
        t.customer_id: t.next_service_due_date
        for t in twins
        if t.next_service_due_date is not None
    }

    def _lapsed(cid: uuid.UUID) -> bool:
        due = due_by_customer.get(cid)
        if due is not None:
            # Their own window went by, and the grace period on top of it.
            if due + timedelta(days=LAPSED_GRACE_DAYS) >= end_date:
                return False
            # Coming in after the window closes clears it.
            seen = last_visit[cid]
            return seen is None or seen < due
        # No personal window to measure against: fall back to the flat rule.
        return last_visit[cid] is None or last_visit[cid] < lapse_cutoff

    lapsed = sum(1 for cid in ids if _lapsed(cid))
    at_risk = sum(1 for t in twins if (t.churn_risk_score or 0) > AT_RISK)

    # ── lifetime value ──
    clvs = [float(t.clv_estimate) for t in twins if t.clv_estimate is not None]
    revenue_this_month = float(
        (
            await db.execute(
                select(func.coalesce(func.sum(RepairOrder.total_amount), 0))
                .join(Vehicle, RepairOrder.vehicle_id == Vehicle.id)
                .where(
                    Vehicle.customer_id.in_(ids),
                    RepairOrder.close_date >= start.date(),
                    RepairOrder.close_date < end.date(),
                )
            )
        ).scalar()
        or 0
    )

    # ── opt-outs ──
    opted_out = int(
        (
            await db.execute(
                select(func.count(Customer.id)).where(
                    Customer.id.in_(ids), Customer.marketing_consent.is_(False)
                )
            )
        ).scalar()
        or 0
    )

    # ── engagement: delivered, replies per channel, silence ──
    engagement = await _engagement(db, ids=ids, start=start, end=end, owners=owners)

    # ── business ──
    business = await _business(db, ids=ids, start=start, end=end, end_date=end_date, owners=owners)

    # ── service ──
    service = await _service(db, ids=ids, start=start, end=end)

    return {
        "arm": arm,
        "period_month": period_month,
        "owners": owners,
        "churn": {
            "rate": _rate(lapsed, owners),
            "lapsed": lapsed,
            "at_risk": at_risk,
            "at_risk_rate": _rate(at_risk, owners),
        },
        "lifetime_value": {
            "mean": round(sum(clvs) / len(clvs), 2) if clvs else 0.0,
            "total": round(sum(clvs), 2),
            "revenue_this_month": round(revenue_this_month, 2),
        },
        "opt_out": {"rate": _rate(opted_out, owners), "opted_out": opted_out},
        "engagement": engagement,
        "business": business,
        "service": service,
    }


async def _engagement(
    db: AsyncSession,
    *,
    ids: list[uuid.UUID],
    start: datetime,
    end: datetime,
    owners: int,
) -> dict:
    """Delivered messages, replies to them per channel, and silent decisions."""
    delivered = list(
        (
            await db.execute(
                select(MessageOutbox)
                .where(
                    MessageOutbox.customer_id.in_(ids),
                    MessageOutbox.status.in_(DELIVERED_STATUSES),
                    MessageOutbox.cancelled_at.is_(None),
                    MessageOutbox.sent_at.is_not(None),
                    MessageOutbox.sent_at >= start - timedelta(days=BOOKING_ATTRIBUTION_DAYS),
                    MessageOutbox.sent_at < end,
                )
                .order_by(MessageOutbox.customer_id, MessageOutbox.sent_at)
            )
        )
        .scalars()
        .all()
    )
    in_month = [m for m in delivered if _aware(m.sent_at) >= start]

    # Owner replies, read a little past the end of the month so a message sent
    # on the 30th can still be credited with the answer that came on the 2nd.
    replies = list(
        (
            await db.execute(
                select(Message.created_at, Message.channel, Conversation.customer_id)
                .join(Conversation, Message.conversation_id == Conversation.id)
                .where(
                    Conversation.customer_id.in_(ids),
                    Message.role == "owner",
                    Message.created_at >= start,
                    Message.created_at < end + timedelta(days=REPLY_GRACE_DAYS),
                )
                .order_by(Message.created_at)
            )
        ).all()
    )
    replies_by_customer: dict[uuid.UUID, list[datetime]] = {}
    for created_at, _channel, customer_id in replies:
        replies_by_customer.setdefault(customer_id, []).append(_aware(created_at))

    # A delivered message is answered when the owner writes back after it and
    # before the next thing we sent them. One reply never pays for two sends.
    by_channel: dict[str, dict] = {}
    answered_total = 0
    for index, msg in enumerate(in_month):
        channel = msg.channel or "unknown"
        bucket = by_channel.setdefault(channel, {"delivered": 0, "replies": 0, "rate": 0.0})
        bucket["delivered"] += 1
        sent_at = _aware(msg.sent_at)
        window_end = end + timedelta(days=REPLY_GRACE_DAYS)
        for later in in_month[index + 1 :]:
            if later.customer_id == msg.customer_id:
                window_end = _aware(later.sent_at)
                break
        answered = any(
            sent_at < when < window_end
            for when in replies_by_customer.get(msg.customer_id, [])
        )
        if answered:
            bucket["replies"] += 1
            answered_total += 1
    for bucket in by_channel.values():
        bucket["rate"] = _rate(bucket["replies"], bucket["delivered"])

    silent = int(
        (
            await db.execute(
                select(func.count(Decision.id)).where(
                    Decision.customer_id.in_(ids),
                    Decision.decision == "silence",
                    Decision.created_at >= start,
                    Decision.created_at < end,
                )
            )
        ).scalar()
        or 0
    )
    decisions = int(
        (
            await db.execute(
                select(func.count(Decision.id)).where(
                    Decision.customer_id.in_(ids),
                    Decision.created_at >= start,
                    Decision.created_at < end,
                )
            )
        ).scalar()
        or 0
    )

    return {
        "delivered": len(in_month),
        "replies": answered_total,
        "reply_rate": _rate(answered_total, len(in_month)),
        "reply_rate_by_channel": by_channel,
        "messages_per_owner": round(len(in_month) / owners, 2) if owners else 0.0,
        "silent_decisions": silent,
        "decisions": decisions,
        "silence_share": _rate(silent, decisions),
    }


async def engagement_for_tenant(
    db: AsyncSession, *, tenant_id: uuid.UUID, period_month: str
) -> dict:
    """Engagement across both arms, for the KPI strip the app already calls.

    Same definitions as `compute_metrics`: delivered messages in the
    denominator, per channel, and silence counted rather than hidden.
    """
    start, end = month_bounds(period_month)
    ids = list(
        (await db.execute(select(Customer.id).where(Customer.tenant_id == tenant_id)))
        .scalars()
        .all()
    )
    if not ids:
        return {
            "delivered": 0,
            "replies": 0,
            "reply_rate": 0.0,
            "reply_rate_by_channel": {},
            "messages_per_owner": 0.0,
            "silent_decisions": 0,
            "decisions": 0,
            "silence_share": 0.0,
        }
    return await _engagement(db, ids=ids, start=start, end=end, owners=len(ids))


async def _business(
    db: AsyncSession,
    *,
    ids: list[uuid.UUID],
    start: datetime,
    end: datetime,
    end_date: date,
    owners: int,
) -> dict:
    """Bookings after reminders, kept appointments, offers, checks, recalls, docs."""
    reminders = list(
        (
            await db.execute(
                select(MessageOutbox.customer_id, MessageOutbox.sent_at).where(
                    MessageOutbox.customer_id.in_(ids),
                    MessageOutbox.status.in_(DELIVERED_STATUSES),
                    MessageOutbox.cancelled_at.is_(None),
                    MessageOutbox.sent_at.is_not(None),
                    MessageOutbox.sent_at >= start - timedelta(days=BOOKING_ATTRIBUTION_DAYS),
                    MessageOutbox.sent_at < end,
                )
            )
        ).all()
    )
    sent_by_customer: dict[uuid.UUID, list[datetime]] = {}
    for customer_id, sent_at in reminders:
        sent_by_customer.setdefault(customer_id, []).append(_aware(sent_at))
    reminders_in_month = sum(
        1 for whens in sent_by_customer.values() for w in whens if w >= start
    )

    appointments = list(
        (
            await db.execute(
                select(Appointment, WorkshopSlot.slot_date)
                .join(WorkshopSlot, Appointment.slot_id == WorkshopSlot.id)
                .where(Appointment.customer_id.in_(ids))
            )
        ).all()
    )
    booked_after = 0
    kept = 0
    missed = 0
    seasonal = 0
    for appt, slot_date in appointments:
        created = _aware(appt.created_at)
        if created and start <= created < end:
            window = [
                w
                for w in sent_by_customer.get(appt.customer_id, [])
                if created - timedelta(days=BOOKING_ATTRIBUTION_DAYS) <= w <= created
            ]
            if window:
                booked_after += 1
        if slot_date and start.date() <= slot_date < end.date():
            status = appt.status.value if hasattr(appt.status, "value") else str(appt.status)
            if status == AppointmentStatus.completed.value:
                kept += 1
                if "season" in (appt.service_type or "") or "monsoon" in (appt.service_type or ""):
                    seasonal += 1
            elif status in (AppointmentStatus.no_show.value, AppointmentStatus.cancelled.value):
                missed += 1

    seasonal += int(
        (
            await db.execute(
                select(func.count(RepairOrder.id))
                .join(Vehicle, RepairOrder.vehicle_id == Vehicle.id)
                .where(
                    Vehicle.customer_id.in_(ids),
                    RepairOrder.service_type == ServiceType.inspection,
                    RepairOrder.close_date >= start.date(),
                    RepairOrder.close_date < end.date(),
                )
            )
        ).scalar()
        or 0
    )

    offer_rows = list(
        (
            await db.execute(
                select(Offer.price).where(
                    Offer.customer_id.in_(ids),
                    Offer.status.in_(("accepted", "fitted", "paid")),
                    Offer.responded_at >= start,
                    Offer.responded_at < end,
                )
            )
        ).all()
    )
    offer_revenue = sum(float(p[0]) for p in offer_rows if p[0] is not None)

    recall_rows = list(
        (
            await db.execute(
                select(VehicleRecall.status, VehicleRecall.completed_at).where(
                    VehicleRecall.customer_id.in_(ids),
                    VehicleRecall.created_at < end,
                )
            )
        ).all()
    )
    recalls_done = sum(
        1
        for status, completed_at in recall_rows
        if completed_at is not None or status == "completed"
    )
    recalls_open = len(recall_rows) - recalls_done

    doc_rows = list(
        (
            await db.execute(
                select(Document.customer_id, Document.expires_at).where(
                    Document.customer_id.in_(ids)
                )
            )
        ).all()
    )
    docs_by_customer: dict[uuid.UUID, list[date | None]] = {}
    for customer_id, expires_at in doc_rows:
        docs_by_customer.setdefault(customer_id, []).append(expires_at)
    glovebox_ok = sum(
        1
        for expiries in docs_by_customer.values()
        if expiries and not any(e is not None and e < end_date for e in expiries)
    )

    return {
        "reminders_delivered": reminders_in_month,
        "bookings_after_reminders": booked_after,
        "booking_rate_after_reminders": _rate(booked_after, reminders_in_month),
        "on_time_service_rate": _rate(kept, kept + missed),
        "appointments_kept": kept,
        "appointments_missed": missed,
        "offer_revenue": round(offer_revenue, 2),
        "offers_accepted": len(offer_rows),
        "seasonal_checks_done": seasonal,
        "recall_completion_rate": _rate(recalls_done, len(recall_rows)),
        "recalls_open": recalls_open,
        "glovebox_up_to_date_rate": _rate(glovebox_ok, owners),
    }


async def _service(
    db: AsyncSession, *, ids: list[uuid.UUID], start: datetime, end: datetime
) -> dict:
    """How long a complaint takes to close, and how long a hand-off waits."""
    complaints = list(
        (
            await db.execute(
                select(Case).where(
                    Case.customer_id.in_(ids),
                    Case.case_type == "complaint",
                    Case.resolved_at.is_not(None),
                    Case.resolved_at >= start,
                    Case.resolved_at < end,
                )
            )
        )
        .scalars()
        .all()
    )
    resolution_hours = [
        h
        for h in (_hours(c.resolved_at, c.created_at) for c in complaints)
        if h is not None
    ]

    handoffs = list(
        (
            await db.execute(
                select(Case).where(
                    Case.customer_id.in_(ids),
                    Case.case_type == "handoff",
                    Case.created_at >= start,
                    Case.created_at < end,
                )
            )
        )
        .scalars()
        .all()
    )
    response_hours: list[float] = []
    unanswered = 0
    for case in handoffs:
        first_staff_reply = None
        if case.conversation_id:
            first_staff_reply = (
                await db.execute(
                    select(func.min(Message.created_at)).where(
                        Message.conversation_id == case.conversation_id,
                        Message.role.in_(STAFF_ROLES),
                        Message.created_at >= case.created_at,
                    )
                )
            ).scalar()
        hours = _hours(first_staff_reply, case.created_at)
        if hours is None:
            unanswered += 1
        else:
            response_hours.append(hours)

    return {
        "complaint_resolution_median_hours": _median(resolution_hours),
        "complaints_resolved": len(complaints),
        "handoff_response_median_hours": _median(response_hours),
        "handoffs": len(handoffs),
        "handoffs_unanswered": unanswered,
        "handoff_answered_rate": _rate(len(response_hours), len(handoffs)),
    }


async def service_times(
    db: AsyncSession, *, ids: list[uuid.UUID], start: datetime, end: datetime
) -> dict:
    """The two service medians the spec names, for anyone outside this module."""
    return await _service(db, ids=ids, start=start, end=end)


# ── snapshots and the month close ─────────────────────────────────────────────


async def snapshot_month(
    db: AsyncSession, *, tenant_id: uuid.UUID, period_month: str, freeze: bool = False
) -> list[KpiSnapshot]:
    """One row per arm. Upserts while the month is open; never touches a frozen row.

    `freeze=True` closes the month. After that the figures are history: calling
    this again returns the stored rows unchanged, whatever the tables now say.
    """
    month_bounds(period_month)  # validates the format before any write
    existing = {
        row.arm: row
        for row in (
            await db.execute(
                select(KpiSnapshot).where(
                    KpiSnapshot.tenant_id == tenant_id,
                    KpiSnapshot.period_month == period_month,
                )
            )
        )
        .scalars()
        .all()
    }

    out: list[KpiSnapshot] = []
    for arm in ARMS:
        row = existing.get(arm)
        if row is not None and row.frozen:
            # A closed month reads the same afterwards. Refuse to recompute it.
            out.append(row)
            continue
        metrics = await compute_metrics(
            db, tenant_id=tenant_id, period_month=period_month, arm=arm
        )
        if row is None:
            row = KpiSnapshot(
                tenant_id=tenant_id,
                period_month=period_month,
                arm=arm,
                metrics_json=metrics,
                frozen=freeze,
            )
            db.add(row)
        else:
            row.metrics_json = metrics
            row.frozen = freeze
        out.append(row)
    await db.flush()
    return out


async def is_frozen(db: AsyncSession, *, tenant_id: uuid.UUID, period_month: str) -> bool:
    return bool(
        (
            await db.execute(
                select(func.count(KpiSnapshot.id)).where(
                    KpiSnapshot.tenant_id == tenant_id,
                    KpiSnapshot.period_month == period_month,
                    KpiSnapshot.frozen.is_(True),
                )
            )
        ).scalar()
        or 0
    )


async def metrics_for(
    db: AsyncSession, *, tenant_id: uuid.UUID, period_month: str, arm: str
) -> tuple[dict, bool]:
    """The figures for one arm, and whether they came from a frozen row.

    A frozen row is read back as stored. An open month is computed live, so the
    dashboard moves with the data until the month is closed.
    """
    row = (
        await db.execute(
            select(KpiSnapshot).where(
                KpiSnapshot.tenant_id == tenant_id,
                KpiSnapshot.period_month == period_month,
                KpiSnapshot.arm == arm,
            )
        )
    ).scalar_one_or_none()
    if row is not None and row.frozen:
        return dict(row.metrics_json or {}), True
    return (
        await compute_metrics(db, tenant_id=tenant_id, period_month=period_month, arm=arm),
        False,
    )


def _headline_figures(metrics: dict) -> dict:
    churn = metrics.get("churn") or {}
    clv = metrics.get("lifetime_value") or {}
    opt_out = metrics.get("opt_out") or {}
    return {
        "owners": metrics.get("owners", 0),
        "churn_rate": churn.get("rate", 0.0),
        "lifetime_value": clv.get("mean", 0.0),
        "opt_out_rate": opt_out.get("rate", 0.0),
    }


async def headline(db: AsyncSession, *, tenant_id: uuid.UUID, period_month: str) -> dict:
    """The AI arm and the holdout side by side, with the difference between them.

    `delta` is AI minus holdout. A negative churn delta and a negative opt-out
    delta are ORKION working; a positive lifetime-value delta is the same thing
    said in money.
    """
    ai, ai_frozen = await metrics_for(
        db, tenant_id=tenant_id, period_month=period_month, arm="ai"
    )
    holdout, holdout_frozen = await metrics_for(
        db, tenant_id=tenant_id, period_month=period_month, arm="holdout"
    )
    left, right = _headline_figures(ai), _headline_figures(holdout)
    return {
        "period_month": period_month,
        "frozen": bool(ai_frozen and holdout_frozen),
        "ai": left,
        "holdout": right,
        "delta": {
            "churn_rate": round(left["churn_rate"] - right["churn_rate"], 4),
            "lifetime_value": round(left["lifetime_value"] - right["lifetime_value"], 2),
            "opt_out_rate": round(left["opt_out_rate"] - right["opt_out_rate"], 4),
        },
    }
