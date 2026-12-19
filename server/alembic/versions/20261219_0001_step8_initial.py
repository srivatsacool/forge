"""Step 8 initial authoritative runtime schema.

Revision ID: 20261219_0001
Revises:
Create Date: 2026-12-19 17:20:00
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261219_0001"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "runs",
        sa.Column("id", sa.String(length=128), primary_key=True),
        sa.Column("preset", sa.String(length=32), nullable=False),
        sa.Column("seed", sa.Integer(), nullable=False),
        sa.Column("mode", sa.String(length=24), nullable=False),
        sa.Column("guided", sa.Boolean(), nullable=False),
        sa.Column("target", sa.Integer(), nullable=False),
        sa.Column("budget", sa.Integer(), nullable=False),
        sa.Column("stop_epoch", sa.Integer(), nullable=False),
        sa.Column("stopped", sa.Boolean(), nullable=False),
        sa.Column("clock_minute", sa.Integer(), nullable=False),
        sa.Column("clock_paused", sa.Boolean(), nullable=False),
        sa.Column("clock_speed", sa.Integer(), nullable=False),
        sa.Column("clock_remainder_ms", sa.Integer(), nullable=False),
        sa.Column("clock_last_tick_ms", sa.Integer(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("latest_sequence", sa.Integer(), nullable=False),
        sa.Column("spent", sa.Integer(), nullable=False),
        sa.Column("avoided", sa.Integer(), nullable=False),
        sa.Column("overrides", sa.Integer(), nullable=False),
        sa.Column("active_snapshot_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "run_events",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", sa.String(length=128), sa.ForeignKey("runs.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("sim_minute", sa.Integer(), nullable=False),
        sa.Column("type", sa.String(length=64), nullable=False),
        sa.Column("entity_id", sa.String(length=128), nullable=False),
        sa.Column("correlation_id", sa.String(length=160), nullable=False),
        sa.Column("payload_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("run_id", "sequence", name="uq_run_events_run_seq"),
    )
    op.create_index("ix_run_events_run_id", "run_events", ["run_id"])

    op.create_table(
        "run_checkpoints",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", sa.String(length=128), sa.ForeignKey("runs.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("sim_minute", sa.Integer(), nullable=False),
        sa.Column("snapshot_version", sa.Integer(), nullable=False),
        sa.Column("snapshot_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("run_id", "sequence", name="uq_run_checkpoints_run_seq"),
    )
    op.create_index("ix_run_checkpoints_run_id", "run_checkpoints", ["run_id"])

    op.create_table(
        "run_commands",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", sa.String(length=128), sa.ForeignKey("runs.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("command_id", sa.String(length=160), nullable=False),
        sa.Column("actor", sa.String(length=128), nullable=False),
        sa.Column("role", sa.String(length=32), nullable=False),
        sa.Column("action_type", sa.String(length=48), nullable=False),
        sa.Column("payload_hash", sa.String(length=64), nullable=False),
        sa.Column("action_json", sa.JSON(), nullable=False),
        sa.Column("result_ok", sa.Boolean(), nullable=False),
        sa.Column("result_message", sa.Text(), nullable=False),
        sa.Column("result_version", sa.Integer(), nullable=False),
        sa.Column("http_status", sa.Integer(), nullable=False),
        sa.Column("result_json", sa.JSON(), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("sim_minute", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("run_id", "command_id", name="uq_run_commands_run_cmd"),
    )
    op.create_index("ix_run_commands_run_id", "run_commands", ["run_id"])

    op.create_table(
        "material_ledger",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", sa.String(length=128), sa.ForeignKey("runs.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("material", sa.String(length=32), nullable=False),
        sa.Column("on_hand", sa.Integer(), nullable=True),
        sa.Column("reserved", sa.Integer(), nullable=False),
        sa.Column("raw_value", sa.Integer(), nullable=False),
        sa.Column("raw_unit", sa.String(length=32), nullable=False),
        sa.Column("unit", sa.String(length=16), nullable=True),
        sa.Column("updated_version", sa.Integer(), nullable=False),
        sa.UniqueConstraint("run_id", "material", name="uq_material_ledger_run_mat"),
    )
    op.create_index("ix_material_ledger_run_id", "material_ledger", ["run_id"])

    op.create_table(
        "quotes",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", sa.String(length=128), sa.ForeignKey("runs.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("decision_id", sa.String(length=128), nullable=False),
        sa.Column("supplier_id", sa.String(length=128), nullable=False),
        sa.Column("quote_hash", sa.String(length=160), nullable=False),
        sa.Column("price", sa.Integer(), nullable=False),
        sa.Column("packs", sa.Integer(), nullable=False),
        sa.Column("total", sa.Integer(), nullable=False),
        sa.Column("eta", sa.Integer(), nullable=False),
        sa.Column("risk", sa.String(length=16), nullable=False),
        sa.Column("expires_at", sa.Integer(), nullable=False),
        sa.Column("score", sa.Float(), nullable=False),
        sa.Column("eligible", sa.Boolean(), nullable=False),
        sa.Column("review", sa.Boolean(), nullable=False),
        sa.Column("reasons_json", sa.JSON(), nullable=False),
        sa.UniqueConstraint("run_id", "decision_id", "supplier_id", name="uq_quotes_run_dec_sup"),
    )
    op.create_index("ix_quotes_run_id", "quotes", ["run_id"])

    op.create_table(
        "evidence",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", sa.String(length=128), sa.ForeignKey("runs.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("evidence_id", sa.String(length=128), nullable=False),
        sa.Column("source", sa.String(length=160), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("sim_minute", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.Integer(), nullable=False),
        sa.Column("mode", sa.String(length=24), nullable=False),
        sa.Column("observed_at", sa.String(length=64), nullable=True),
        sa.Column("confirmed", sa.Boolean(), nullable=False),
        sa.Column("retrieved_wall_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("run_id", "evidence_id", name="uq_evidence_run_ev"),
    )
    op.create_index("ix_evidence_run_id", "evidence", ["run_id"])

    op.create_table(
        "decisions",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", sa.String(length=128), sa.ForeignKey("runs.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("decision_id", sa.String(length=128), nullable=False),
        sa.Column("material", sa.String(length=32), nullable=False),
        sa.Column("shortage", sa.Integer(), nullable=True),
        sa.Column("needed_by", sa.Integer(), nullable=True),
        sa.Column("recommended", sa.String(length=128), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.UniqueConstraint("run_id", "decision_id", name="uq_decisions_run_dec"),
    )
    op.create_index("ix_decisions_run_id", "decisions", ["run_id"])

    op.create_table(
        "approvals",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", sa.String(length=128), sa.ForeignKey("runs.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("approval_id", sa.String(length=160), nullable=False),
        sa.Column("decision_id", sa.String(length=128), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("quote_hash", sa.String(length=160), nullable=False),
        sa.Column("supplier_id", sa.String(length=128), nullable=False),
        sa.Column("total", sa.Integer(), nullable=False),
        sa.Column("packs", sa.Integer(), nullable=False),
        sa.Column("unit", sa.String(length=16), nullable=False),
        sa.Column("actor", sa.String(length=128), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("expires_at", sa.Integer(), nullable=False),
        sa.Column("stop_epoch", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.UniqueConstraint("run_id", "approval_id", name="uq_approvals_run_app"),
    )
    op.create_index("ix_approvals_run_id", "approvals", ["run_id"])

    op.create_table(
        "budget_reservations",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", sa.String(length=128), sa.ForeignKey("runs.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("order_id", sa.String(length=128), nullable=False),
        sa.Column("material", sa.String(length=32), nullable=False),
        sa.Column("supplier_id", sa.String(length=128), nullable=False),
        sa.Column("amount", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("stop_epoch", sa.Integer(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("run_id", "order_id", name="uq_budget_res_run_order"),
    )
    op.create_index("ix_budget_reservations_run_id", "budget_reservations", ["run_id"])

    op.create_table(
        "purchase_orders",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", sa.String(length=128), sa.ForeignKey("runs.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("order_id", sa.String(length=128), nullable=False),
        sa.Column("supplier_id", sa.String(length=128), nullable=False),
        sa.Column("material", sa.String(length=32), nullable=False),
        sa.Column("packs", sa.Integer(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("received", sa.Integer(), nullable=False),
        sa.Column("total", sa.Integer(), nullable=False),
        sa.Column("ordered_at", sa.Integer(), nullable=False),
        sa.Column("eta", sa.Integer(), nullable=False),
        sa.Column("source", sa.String(length=24), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.UniqueConstraint("run_id", "order_id", name="uq_po_run_order"),
    )
    op.create_index("ix_purchase_orders_run_id", "purchase_orders", ["run_id"])

    op.create_table(
        "shipments",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", sa.String(length=128), sa.ForeignKey("runs.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("shipment_id", sa.String(length=128), nullable=False),
        sa.Column("order_id", sa.String(length=128), nullable=False),
        sa.Column("eta", sa.Integer(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("received_at", sa.Integer(), nullable=True),
        sa.UniqueConstraint("run_id", "shipment_id", name="uq_ship_run_ship"),
    )
    op.create_index("ix_shipments_run_id", "shipments", ["run_id"])

    op.create_table(
        "outbox",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", sa.String(length=128), sa.ForeignKey("runs.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("event_type", sa.String(length=64), nullable=False),
        sa.Column("payload_json", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("run_id", "sequence", name="uq_outbox_run_seq"),
    )
    op.create_index("ix_outbox_run_id", "outbox", ["run_id"])


def downgrade() -> None:
    # Non-destructive policy: intentionally do not drop persistent tables automatically.
    raise RuntimeError("Automatic destructive downgrade is disabled for FORGE persistent history.")
