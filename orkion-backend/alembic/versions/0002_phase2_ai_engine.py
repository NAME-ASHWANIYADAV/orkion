"""phase2 ai engine tables

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-04

"""
from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from alembic import op

revision: str = "0002"
down_revision: Union[str, None] = "0001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Owner Twin — continuously updated profile per customer+vehicle
    op.create_table(
        "owner_twins",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False, index=True),
        sa.Column("customer_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("customers.id"), nullable=False, unique=True),
        sa.Column("vehicle_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("vehicles.id"), nullable=True),

        # Driving profile
        sa.Column("avg_daily_km", sa.Float(), nullable=True),
        sa.Column("highway_ratio", sa.Float(), nullable=True, server_default="0.5"),
        sa.Column("city_ratio", sa.Float(), nullable=True, server_default="0.5"),
        sa.Column("traffic_intensity", sa.String(20), nullable=True),  # low/medium/high
        sa.Column("rough_road_exposure", sa.Float(), nullable=True, server_default="0.0"),

        # Estimated odometer
        sa.Column("estimated_odometer_km", sa.Integer(), nullable=True),
        sa.Column("odometer_updated_at", sa.DateTime(timezone=True), nullable=True),

        # Service
        sa.Column("last_service_date", sa.Date(), nullable=True),
        sa.Column("next_service_due_date", sa.Date(), nullable=True),
        sa.Column("next_service_due_km", sa.Integer(), nullable=True),
        sa.Column("service_trigger", sa.String(20), nullable=True),  # time/distance

        # Warranty
        sa.Column("warranty_stage", sa.String(30), nullable=True),  # active/expiring_soon/expired
        sa.Column("warranty_days_remaining", sa.Integer(), nullable=True),

        # Engagement / communication
        sa.Column("response_rate", sa.Float(), nullable=True, server_default="1.0"),
        sa.Column("last_responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("preferred_send_hour", sa.Integer(), nullable=True),
        sa.Column("preferred_send_dow", sa.Integer(), nullable=True),  # 0=Mon

        # Churn & CLV
        sa.Column("churn_risk_score", sa.Float(), nullable=True, server_default="0.0"),
        sa.Column("clv_estimate", sa.Numeric(12, 2), nullable=True),
        sa.Column("loyalty_tier", sa.String(20), nullable=True, server_default="bronze"),
        sa.Column("loyalty_points", sa.Integer(), nullable=True, server_default="0"),

        # Open complaint flag
        sa.Column("has_open_complaint", sa.Boolean(), server_default="false"),
        sa.Column("in_workshop", sa.Boolean(), server_default="false"),

        # Holdout
        sa.Column("holdout_group", sa.Boolean(), server_default="false"),

        # JSON blob for extended attributes
        sa.Column("extended_json", postgresql.JSON(), nullable=True, server_default="{}"),

        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_owner_twins_tenant_id", "owner_twins", ["tenant_id"])
    op.create_index("ix_owner_twins_customer_id", "owner_twins", ["customer_id"])

    # Conversations
    op.create_table(
        "conversations",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False, index=True),
        sa.Column("customer_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("customers.id"), nullable=False, index=True),
        sa.Column("status", sa.String(20), server_default="active"),  # active / human_takeover / closed
        sa.Column("assigned_staff_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("staff_users.id"), nullable=True),
        sa.Column("ai_summary", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )

    # Messages
    op.create_table(
        "messages",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("conversation_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("conversations.id"), nullable=False, index=True),
        sa.Column("role", sa.String(20), nullable=False),  # owner / assistant / staff / system
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("channel", sa.String(20), nullable=True),  # app / whatsapp / email / sms
        sa.Column("metadata_json", postgresql.JSON(), nullable=True, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_messages_conversation_id", "messages", ["conversation_id"])

    # Support cases (complaints)
    op.create_table(
        "cases",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False, index=True),
        sa.Column("customer_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("customers.id"), nullable=False, index=True),
        sa.Column("conversation_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("conversations.id"), nullable=True),
        sa.Column("status", sa.String(20), server_default="open"),  # open / in_progress / resolved / closed
        sa.Column("priority", sa.String(10), server_default="normal"),  # low / normal / high
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("assigned_to_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("staff_users.id"), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )

    # Staff tasks
    op.create_table(
        "tasks",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("assigned_to_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("staff_users.id"), nullable=True),
        sa.Column("customer_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("customers.id"), nullable=True),
        sa.Column("task_type", sa.String(50), nullable=False),  # call / follow_up / trade_in / complaint
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("status", sa.String(20), server_default="pending"),  # pending / done / cancelled
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )

    # Loyalty
    op.create_table(
        "loyalty_accounts",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("customer_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("customers.id"), nullable=False, unique=True),
        sa.Column("tier", sa.String(20), server_default="bronze"),  # bronze / silver / gold
        sa.Column("points_balance", sa.Integer(), server_default="0"),
        sa.Column("lifetime_points", sa.Integer(), server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )

    op.create_table(
        "loyalty_ledger",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("loyalty_account_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("loyalty_accounts.id"), nullable=False, index=True),
        sa.Column("event_type", sa.String(50), nullable=False),  # earn / redeem / expire
        sa.Column("points", sa.Integer(), nullable=False),
        sa.Column("description", sa.String(255), nullable=True),
        sa.Column("idempotency_key", sa.String(255), nullable=False, unique=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )

    # AI decision pipeline
    op.create_table(
        "proposals",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("event_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("events.id"), nullable=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("customer_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("agent_name", sa.String(50), nullable=False),  # service / sales / offers / support / documents / care
        sa.Column("action_type", sa.String(50), nullable=False),
        sa.Column("proposed_message", sa.Text(), nullable=True),
        sa.Column("proposed_channel", sa.String(20), nullable=True),
        sa.Column("score", sa.Float(), nullable=True),
        sa.Column("status", sa.String(20), server_default="pending"),  # pending / approved / rejected / sent / silenced
        sa.Column("rejection_reason", sa.String(255), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )

    op.create_table(
        "decisions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("event_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("customer_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("decision", sa.String(20), nullable=False),  # send / silence
        sa.Column("winning_proposal_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("reason_log", postgresql.JSON(), nullable=True, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )

    op.create_table(
        "message_outbox",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("decision_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("decisions.id"), nullable=True),
        sa.Column("customer_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("channel", sa.String(20), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("status", sa.String(20), server_default="queued"),  # queued / sent / failed / cancelled
        sa.Column("idempotency_key", sa.String(255), nullable=False, unique=True),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_message_outbox_customer_id", "message_outbox", ["customer_id"])

    # Accessories
    op.create_table(
        "accessories",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("price", sa.Numeric(10, 2), nullable=True),
        sa.Column("tags_json", postgresql.JSON(), nullable=True, server_default="[]"),  # ["highway", "monsoon", etc.]
        sa.Column("vehicle_model_ids", postgresql.JSON(), nullable=True, server_default="[]"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )

    # Valuations
    op.create_table(
        "valuations",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("vehicle_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("vehicles.id"), nullable=False, index=True),
        sa.Column("estimated_low", sa.Numeric(12, 2), nullable=False),
        sa.Column("estimated_high", sa.Numeric(12, 2), nullable=False),
        sa.Column("source", sa.String(50), server_default="mock"),
        sa.Column("valid_until", sa.Date(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )

    # Recalls
    op.create_table(
        "recalls",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("vehicle_model_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("vehicle_models.id"), nullable=True),
        sa.Column("recall_number", sa.String(100), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("severity", sa.String(20), server_default="safety"),  # safety / comfort / technical
        sa.Column("issued_date", sa.Date(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )

    # Preferences / consent audit
    op.create_table(
        "consent_audit",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("customer_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("customers.id"), nullable=False, index=True),
        sa.Column("consent_type", sa.String(50), nullable=False),
        sa.Column("old_value", sa.Boolean(), nullable=True),
        sa.Column("new_value", sa.Boolean(), nullable=False),
        sa.Column("changed_by", sa.String(100), nullable=True),  # owner / staff_id
        sa.Column("ip_address", sa.String(50), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )

    # KPI snapshots for manager dashboard
    op.create_table(
        "kpi_snapshots",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), nullable=False, index=True),
        sa.Column("snapshot_date", sa.Date(), nullable=False),
        sa.Column("metrics_json", postgresql.JSON(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )


def downgrade() -> None:
    for t in [
        "kpi_snapshots", "consent_audit", "recalls", "valuations", "accessories",
        "message_outbox", "decisions", "proposals",
        "loyalty_ledger", "loyalty_accounts",
        "tasks", "cases", "messages", "conversations", "owner_twins",
    ]:
        op.drop_table(t)
