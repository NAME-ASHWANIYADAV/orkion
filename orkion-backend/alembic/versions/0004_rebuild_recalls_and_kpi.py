"""rebuild the two tables 0003 could not create

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-05

0002 had already created `recalls` (keyed on a recall number, tied to one
vehicle model) and `kpi_snapshots` (one row per day of mixed metrics). 0003
needs a different shape for both: a recall matched by make, model and year
range so it can be matched to a VIN, and one snapshot per month per arm so the
holdout comparison has something frozen to compare. Because the names
collided, 0003's guard skipped them and left the old shapes in place — with
0003 marked as applied, so it will not run again.

This migration does what 0003 could not. `vehicle_recalls` has a foreign key
into `recalls`, so it has to go first and come back after; both are rebuilt to
the exact shape `app/models/engine.py` declares. An empty table is dropped; one
with rows is renamed aside, so nothing is thrown away. Nothing in the app reads
the old columns.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from alembic import op

revision: str = "0004"
down_revision: Union[str, None] = "0003"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

UUID = postgresql.UUID(as_uuid=True)
NEW_UUID = sa.text("gen_random_uuid()")
NOW = sa.text("now()")


def _has_table(table: str) -> bool:
    return bool(
        op.get_bind()
        .execute(
            sa.text(
                "SELECT 1 FROM information_schema.tables "
                "WHERE table_name = :t AND table_schema = 'public'"
            ),
            {"t": table},
        )
        .scalar()
    )


def _has_column(table: str, column: str) -> bool:
    return bool(
        op.get_bind()
        .execute(
            sa.text(
                "SELECT 1 FROM information_schema.columns "
                "WHERE table_name = :t AND column_name = :c AND table_schema = 'public'"
            ),
            {"t": table, "c": column},
        )
        .scalar()
    )


def _rows(table: str) -> int:
    return int(op.get_bind().execute(sa.text(f"SELECT count(*) FROM {table}")).scalar() or 0)


def _clear(table: str) -> None:
    """Take a table out of the way: dropped when empty, renamed when not."""
    if not _has_table(table):
        return
    if _rows(table):
        op.rename_table(table, f"{table}_legacy")
    else:
        op.drop_table(table)


def _index(name: str, table: str, columns: list[str]) -> None:
    exists = (
        op.get_bind()
        .execute(
            sa.text("SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = :n"),
            {"n": name},
        )
        .scalar()
    )
    if not exists:
        op.create_index(name, table, columns)


def _create_recalls() -> None:
    op.create_table(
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


def _create_vehicle_recalls() -> None:
    op.create_table(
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
        # One campaign reaches one car once, however often the matcher runs.
        sa.UniqueConstraint("recall_id", "vehicle_id", name="uq_vehicle_recall"),
    )
    _index("ix_vehicle_recalls_vehicle", "vehicle_recalls", ["vehicle_id"])


def upgrade() -> None:
    if not _has_column("recalls", "code"):
        # The child points into the table being replaced, so it goes first and
        # is rebuilt after. It is written only by the recall matcher, which has
        # never been able to run against the wrong `recalls`, so it is empty.
        _clear("vehicle_recalls")
        _clear("recalls")
        _create_recalls()
        _create_vehicle_recalls()
    elif not _has_table("vehicle_recalls"):
        _create_vehicle_recalls()

    if not _has_column("kpi_snapshots", "period_month"):
        _clear("kpi_snapshots")
        op.create_table(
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


def downgrade() -> None:
    # The old shapes are not worth restoring; dropping is as far back as this goes.
    for table in ("vehicle_recalls", "kpi_snapshots", "recalls"):
        if _has_table(table):
            op.drop_table(table)
