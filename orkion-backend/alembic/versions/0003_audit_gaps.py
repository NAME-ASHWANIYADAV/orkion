"""tables and columns the audit found missing

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-05

Adds what the build-vs-ideation audit listed as absent: recalls matched by VIN,
trip summaries, part readings, an append-only consent ledger, KPI snapshots and
the holdout arm, a rewards catalogue, staff tasks (hand-off, trade-in lead,
call queue, follow-up), dealer-editable offer rules and live offers, case
status history, per-tenant settings including the demo clock and season
calendar, cached weather, and push tokens.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from alembic import op

revision: str = "0003"
down_revision: Union[str, None] = "0002"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

UUID = postgresql.UUID(as_uuid=True)
NEW_UUID = sa.text("gen_random_uuid()")
NOW = sa.text("now()")


def _has_table(table: str) -> bool:
    bind = op.get_bind()
    return bool(
        bind.execute(
            sa.text(
                "SELECT 1 FROM information_schema.tables "
                "WHERE table_name = :t AND table_schema = 'public'"
            ),
            {"t": table},
        ).scalar()
    )


def _create(table: str, *columns) -> None:
    """Create a table only when it isn't there.

    A deploy that half-applied this migration, or a database stamped at head
    with the tables already built, must still be able to run it. Postgres
    rolls DDL back inside a transaction, but it does not help when the tables
    arrived some other way, and a migration that can only run on a pristine
    database is a migration that cannot be deployed.
    """
    if not _has_table(table):
        op.create_table(table, *columns)


def _index(name: str, table: str, columns: list[str], **kwargs) -> None:
    """Create an index only when neither it nor an index of that name exists."""
    bind = op.get_bind()
    exists = bind.execute(
        sa.text(
            "SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = :n"
        ),
        {"n": name},
    ).scalar()
    if not exists:
        op.create_index(name, table, columns, **kwargs)


def _has_column(table: str, column: str) -> bool:
    bind = op.get_bind()
    return bool(
        bind.execute(
            sa.text(
                "SELECT 1 FROM information_schema.columns "
                "WHERE table_name = :t AND column_name = :c AND table_schema = 'public'"
            ),
            {"t": table, "c": column},
        ).scalar()
    )


def _add(table: str, column: sa.Column) -> None:
    """Add a column only when it isn't there — the deploy may have stamped head."""
    if not _has_column(table, column.name):
        op.add_column(table, column)


def _retire(table: str, marker_column: str) -> None:
    """Clear the way for a table 0002 already made under the same name.

    0002 created `recalls` keyed on `recall_number` and `kpi_snapshots` keyed on
    `snapshot_date`; neither shape is what the recall matcher and the holdout
    comparison need, and no code reads the old columns. An empty one is dropped;
    one with rows in it is renamed aside rather than thrown away, so nothing is
    lost if a database somewhere did fill it.
    """
    if not _has_table(table):
        return
    if _has_column(table, marker_column):
        return  # already the new shape
    bind = op.get_bind()
    rows = bind.execute(sa.text(f"SELECT count(*) FROM {table}")).scalar() or 0
    if rows:
        op.rename_table(table, f"{table}_legacy")
    else:
        op.drop_table(table)


def upgrade() -> None:
    _retire("recalls", "code")
    _retire("kpi_snapshots", "period_month")

    # ---------------------------------------------------------------- recalls
    _create(
        "recalls",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("code", sa.String(50), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("severity", sa.String(20), server_default="normal", nullable=False),
        sa.Column("affected_make", sa.String(100), nullable=True),
        sa.Column("affected_model", sa.String(100), nullable=True),
        sa.Column("year_from", sa.Integer(), nullable=True),
        sa.Column("year_to", sa.Integer(), nullable=True),
        sa.Column("remedy", sa.Text(), nullable=True),
        sa.Column("labour_hours", sa.Float(), nullable=True),
        sa.Column("issued_date", sa.Date(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
    )
    _index("ix_recalls_tenant", "recalls", ["tenant_id"])

    _create(
        "vehicle_recalls",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("recall_id", UUID, sa.ForeignKey("recalls.id"), nullable=False),
        sa.Column("vehicle_id", UUID, sa.ForeignKey("vehicles.id"), nullable=False),
        sa.Column("customer_id", UUID, sa.ForeignKey("customers.id"), nullable=False),
        sa.Column("status", sa.String(20), server_default="open", nullable=False),
        sa.Column("notified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("booked_appointment_id", UUID, nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.UniqueConstraint("recall_id", "vehicle_id", name="uq_vehicle_recall"),
    )
    _index("ix_vehicle_recalls_vehicle", "vehicle_recalls", ["vehicle_id"])

    # ------------------------------------------------------------------ trips
    _create(
        "trips",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("customer_id", UUID, sa.ForeignKey("customers.id"), nullable=False),
        sa.Column("vehicle_id", UUID, sa.ForeignKey("vehicles.id"), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("distance_km", sa.Float(), server_default="0", nullable=False),
        sa.Column("duration_min", sa.Integer(), server_default="0", nullable=False),
        sa.Column("slow_traffic_min", sa.Integer(), server_default="0", nullable=False),
        sa.Column("highway_ratio", sa.Float(), server_default="0", nullable=False),
        sa.Column("rough_score", sa.Float(), server_default="0", nullable=False),
        sa.Column("hard_braking_events", sa.Integer(), server_default="0", nullable=False),
        sa.Column("start_label", sa.String(120), nullable=True),
        sa.Column("end_label", sa.String(120), nullable=True),
        sa.Column("polyline", sa.Text(), nullable=True),
        sa.Column("source", sa.String(20), server_default="simulated", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
    )
    _index("ix_trips_customer", "trips", ["customer_id"])

    # ---------------------------------------------------------- part readings
    _create(
        "part_readings",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("vehicle_id", UUID, sa.ForeignKey("vehicles.id"), nullable=False),
        sa.Column("repair_order_id", UUID, sa.ForeignKey("repair_orders.id"), nullable=True),
        sa.Column("part_key", sa.String(50), nullable=False),
        sa.Column("value", sa.Float(), nullable=False),
        sa.Column("unit", sa.String(10), server_default="mm", nullable=False),
        sa.Column("odometer_km", sa.Integer(), nullable=True),
        sa.Column("measured_on", sa.Date(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
    )
    _index("ix_part_readings_vehicle", "part_readings", ["vehicle_id", "part_key"])

    # --------------------------------------------------------- consent ledger
    _create(
        "consents",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("customer_id", UUID, sa.ForeignKey("customers.id"), nullable=False),
        sa.Column("purpose", sa.String(40), nullable=False),
        sa.Column("channel", sa.String(20), nullable=True),
        sa.Column("granted", sa.Boolean(), nullable=False),
        sa.Column("source", sa.String(40), server_default="app", nullable=False),
        sa.Column("notice_version", sa.String(20), server_default="1.0", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
    )
    _index("ix_consents_customer", "consents", ["customer_id", "purpose"])

    # ---------------------------------------------------------- KPI snapshots
    _create(
        "kpi_snapshots",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("period_month", sa.String(7), nullable=False),
        sa.Column("arm", sa.String(10), nullable=False),
        sa.Column("metrics_json", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("frozen", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.UniqueConstraint("tenant_id", "period_month", "arm", name="uq_kpi_period_arm"),
    )

    # ------------------------------------------------------------ rewards
    _create(
        "rewards",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("code", sa.String(50), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("points_cost", sa.Integer(), nullable=False),
        sa.Column("category", sa.String(40), server_default="service", nullable=False),
        sa.Column("min_tier", sa.String(20), server_default="bronze", nullable=False),
        sa.Column("active", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
    )

    _create(
        "redemptions",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("customer_id", UUID, sa.ForeignKey("customers.id"), nullable=False),
        sa.Column("reward_id", UUID, sa.ForeignKey("rewards.id"), nullable=False),
        sa.Column("points_spent", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(20), server_default="issued", nullable=False),
        sa.Column("voucher_code", sa.String(40), nullable=True),
        sa.Column("applied_appointment_id", UUID, nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
    )

    # -------------------------------------------------------------- staff tasks
    _create(
        "staff_tasks",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("store_id", UUID, sa.ForeignKey("stores.id"), nullable=True),
        sa.Column("customer_id", UUID, sa.ForeignKey("customers.id"), nullable=True),
        sa.Column("vehicle_id", UUID, sa.ForeignKey("vehicles.id"), nullable=True),
        sa.Column("case_id", UUID, sa.ForeignKey("cases.id"), nullable=True),
        sa.Column("conversation_id", UUID, sa.ForeignKey("conversations.id"), nullable=True),
        sa.Column("task_type", sa.String(30), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("summary", sa.Text(), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("payload_json", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("priority", sa.String(10), server_default="normal", nullable=False),
        sa.Column("assigned_role", sa.String(30), nullable=True),
        sa.Column("assigned_to_id", UUID, sa.ForeignKey("staff_users.id"), nullable=True),
        sa.Column("status", sa.String(20), server_default="open", nullable=False),
        sa.Column("outcome", sa.String(40), nullable=True),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("snooze_until", sa.Date(), nullable=True),
        sa.Column("supersede_key", sa.String(255), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.UniqueConstraint("supersede_key", name="uq_staff_tasks_supersede"),
    )
    _index("ix_staff_tasks_tenant_status", "staff_tasks", ["tenant_id", "status"])

    # ------------------------------------------------------ offer rules, offers
    _create(
        "offer_rules",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("rule_code", sa.String(50), nullable=False),
        sa.Column("signal", sa.String(50), nullable=False),
        sa.Column("accessory_name", sa.String(255), nullable=False),
        sa.Column("accessory_sku", sa.String(50), nullable=True),
        sa.Column("price", sa.Numeric(10, 2), nullable=True),
        sa.Column("reason_template", sa.Text(), nullable=False),
        sa.Column("priority", sa.Integer(), server_default="50", nullable=False),
        sa.Column("active", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.UniqueConstraint("tenant_id", "rule_code", name="uq_offer_rule_code"),
    )

    _create(
        "offers",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("customer_id", UUID, sa.ForeignKey("customers.id"), nullable=False),
        sa.Column("vehicle_id", UUID, sa.ForeignKey("vehicles.id"), nullable=True),
        sa.Column("rule_id", UUID, sa.ForeignKey("offer_rules.id"), nullable=True),
        sa.Column("decision_id", UUID, nullable=True),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("body", sa.Text(), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("price", sa.Numeric(10, 2), nullable=True),
        sa.Column("status", sa.String(20), server_default="live", nullable=False),
        sa.Column("supersede_key", sa.String(255), nullable=True),
        sa.Column("fitted_appointment_id", UUID, nullable=True),
        sa.Column("payment_link", sa.String(255), nullable=True),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.UniqueConstraint("supersede_key", name="uq_offers_supersede"),
    )
    _index("ix_offers_customer_status", "offers", ["customer_id", "status"])

    # ------------------------------------------------------- case status history
    _create(
        "case_events",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("case_id", UUID, sa.ForeignKey("cases.id"), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("actor_type", sa.String(20), server_default="system", nullable=False),
        sa.Column("actor_name", sa.String(255), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
    )
    _index("ix_case_events_case", "case_events", ["case_id"])

    # ---------------------------------------------------------- tenant settings
    _create(
        "tenant_settings",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("key", sa.String(60), nullable=False),
        sa.Column("value_json", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.UniqueConstraint("tenant_id", "key", name="uq_tenant_setting"),
    )

    # ------------------------------------------------------------------ weather
    _create(
        "weather_outlooks",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("tenant_id", UUID, sa.ForeignKey("tenants.id"), nullable=True),
        sa.Column("city", sa.String(100), nullable=False),
        sa.Column("forecast_json", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.UniqueConstraint("city", name="uq_weather_city"),
    )

    # -------------------------------------------------------------- push tokens
    _create(
        "push_tokens",
        sa.Column("id", UUID, primary_key=True, server_default=NEW_UUID),
        sa.Column("customer_id", UUID, sa.ForeignKey("customers.id"), nullable=False),
        sa.Column("token", sa.String(255), nullable=False),
        sa.Column("platform", sa.String(20), server_default="android", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.UniqueConstraint("token", name="uq_push_token"),
    )

    # ------------------------------------------------------- columns on existing
    _add("cases", sa.Column("case_type", sa.String(20), server_default="complaint", nullable=False))
    _add("cases", sa.Column("owner_confirmed_at", sa.DateTime(timezone=True), nullable=True))
    _add("cases", sa.Column("vehicle_id", UUID, nullable=True))
    _add("cases", sa.Column("supersede_key", sa.String(255), nullable=True))

    _add("conversations", sa.Column("held_by_id", UUID, nullable=True))
    _add("conversations", sa.Column("held_at", sa.DateTime(timezone=True), nullable=True))

    _add("messages", sa.Column("decision_id", UUID, nullable=True))
    _add("messages", sa.Column("sender_name", sa.String(255), nullable=True))

    _add("customers", sa.Column("address", sa.String(500), nullable=True))
    _add("customers", sa.Column("city", sa.String(100), nullable=True))
    _add("customers", sa.Column("latitude", sa.Float(), nullable=True))
    _add("customers", sa.Column("longitude", sa.Float(), nullable=True))
    _add("customers", sa.Column("quiet_hours_start", sa.Integer(), server_default="21", nullable=False))
    _add("customers", sa.Column("quiet_hours_end", sa.Integer(), server_default="8", nullable=False))
    _add("customers", sa.Column("topics_json", sa.JSON(), server_default="{}", nullable=False))
    _add("customers", sa.Column("consent_whatsapp", sa.Boolean(), server_default=sa.true(), nullable=False))
    _add("customers", sa.Column("consent_email", sa.Boolean(), server_default=sa.true(), nullable=False))
    _add("customers", sa.Column("consent_sms", sa.Boolean(), server_default=sa.true(), nullable=False))
    _add("customers", sa.Column("consent_push", sa.Boolean(), server_default=sa.true(), nullable=False))

    _add("appointments", sa.Column("service_type", sa.String(30), server_default="routine", nullable=False))
    _add("appointments", sa.Column("benefits_json", sa.JSON(), server_default="[]", nullable=False))
    _add("appointments", sa.Column("fitting_lines_json", sa.JSON(), server_default="[]", nullable=False))
    _add("appointments", sa.Column("leave_by_time", sa.Time(), nullable=True))
    _add("appointments", sa.Column("drive_minutes", sa.Integer(), nullable=True))
    _add("appointments", sa.Column("pickup_drop", sa.Boolean(), server_default=sa.false(), nullable=False))
    _add("appointments", sa.Column("supersede_key", sa.String(255), nullable=True))

    _add("documents", sa.Column("issuer", sa.String(255), nullable=True))
    _add("documents", sa.Column("doc_number", sa.String(100), nullable=True))
    _add("documents", sa.Column("ocr_confidence", sa.Float(), nullable=True))
    _add("documents", sa.Column("verified", sa.Boolean(), server_default=sa.false(), nullable=False))

    _add("owner_twins", sa.Column("stage", sa.String(30), nullable=True))
    _add("owner_twins", sa.Column("open_complaint_case_id", UUID, nullable=True))

    _add("proposals", sa.Column("supersede_key", sa.String(255), nullable=True))
    _add("proposals", sa.Column("rule_ids_json", sa.JSON(), server_default="[]", nullable=False))

    _add("message_outbox", sa.Column("supersede_key", sa.String(255), nullable=True))
    _add("message_outbox", sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True))
    _add("message_outbox", sa.Column("conversation_id", UUID, nullable=True))


def downgrade() -> None:
    for table in (
        "push_tokens",
        "weather_outlooks",
        "tenant_settings",
        "case_events",
        "offers",
        "offer_rules",
        "staff_tasks",
        "redemptions",
        "rewards",
        "kpi_snapshots",
        "consents",
        "part_readings",
        "trips",
        "vehicle_recalls",
        "recalls",
    ):
        op.drop_table(table)
