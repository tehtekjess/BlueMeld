"""link chart: campaigns, questions, pinned positions; the old mind map tables go

Revision ID: 0004_link_chart
Revises: 0003_team_code
Create Date: 2026-09-29 19:49:12.351527
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

import bluemeld.db

revision = "0004_link_chart"
down_revision = "0003_team_code"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "campaigns",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("workspace_id", sa.String(length=40), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("confidence", sa.String(length=12), nullable=False),
        sa.Column("threat_actor_id", sa.String(length=40), nullable=True),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("closed_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True),
        sa.Column("closed_by", sa.String(length=40), nullable=True),
        sa.Column(
            "board_ids", sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"), nullable=False
        ),
        sa.Column("theory_mode", sa.String(length=4), nullable=False),
        sa.Column("theory_text", sa.Text(), nullable=False),
        sa.Column("draft_text", sa.Text(), nullable=False),
        sa.Column(
            "draft_board_ids",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column("draft_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True),
        sa.Column("draft_source", sa.String(length=80), nullable=True),
        sa.Column("draft_pending", sa.Boolean(), nullable=False),
        sa.Column("created_by", sa.String(length=40), nullable=True),
        sa.Column("created_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.Column("updated_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id"], ["workspaces.id"], name=op.f("fk_campaigns_workspace_id_workspaces"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_campaigns")),
    )
    with op.batch_alter_table("campaigns", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_campaigns_org_id"), ["org_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_campaigns_workspace_id"), ["workspace_id"], unique=False)

    op.create_table(
        "chart_positions",
        sa.Column("workspace_id", sa.String(length=40), nullable=False),
        sa.Column("node_id", sa.String(length=40), nullable=False),
        sa.Column("x", sa.Float(), nullable=False),
        sa.Column("y", sa.Float(), nullable=False),
        sa.Column("updated_by", sa.String(length=40), nullable=True),
        sa.Column("updated_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_chart_positions_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("workspace_id", "node_id", name=op.f("pk_chart_positions")),
    )
    op.create_table(
        "questions",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("workspace_id", sa.String(length=40), nullable=False),
        sa.Column("anchor_kind", sa.String(length=14), nullable=False),
        sa.Column("anchor_id", sa.String(length=40), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("asked_by", sa.String(length=40), nullable=True),
        sa.Column("asked_cell", sa.String(length=6), nullable=False),
        sa.Column(
            "source", sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"), nullable=False
        ),
        sa.Column("for_kind", sa.String(length=6), nullable=False),
        sa.Column("for_user_id", sa.String(length=40), nullable=True),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("answer", sa.Text(), nullable=False),
        sa.Column(
            "evidence_ids",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column("answered_by", sa.String(length=40), nullable=True),
        sa.Column("answered_cell", sa.String(length=6), nullable=True),
        sa.Column("answered_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True),
        sa.Column("created_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id"], ["workspaces.id"], name=op.f("fk_questions_workspace_id_workspaces"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_questions")),
    )
    with op.batch_alter_table("questions", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_questions_anchor_id"), ["anchor_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_questions_org_id"), ["org_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_questions_status"), ["status"], unique=False)
        batch_op.create_index(batch_op.f("ix_questions_workspace_id"), ["workspace_id"], unique=False)

    op.create_table(
        "chart_suggestion_dismissals",
        sa.Column("investigation_id", sa.String(length=40), nullable=False),
        sa.Column("observable_id", sa.String(length=40), nullable=False),
        sa.Column("workspace_id", sa.String(length=40), nullable=False),
        sa.Column("dismissed_by", sa.String(length=40), nullable=True),
        sa.Column("dismissed_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["investigation_id"],
            ["investigations.id"],
            name=op.f("fk_chart_suggestion_dismissals_investigation_id_investigations"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["observable_id"],
            ["observables.id"],
            name=op.f("fk_chart_suggestion_dismissals_observable_id_observables"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("investigation_id", "observable_id", name=op.f("pk_chart_suggestion_dismissals")),
    )
    with op.batch_alter_table("chart_suggestion_dismissals", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_chart_suggestion_dismissals_workspace_id"), ["workspace_id"], unique=False)

    with op.batch_alter_table("mindmap_positions", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_mindmap_positions_workspace_id"))

    op.drop_table("mindmap_positions")
    with op.batch_alter_table("mindmap_groups", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_mindmap_groups_workspace_id"))

    op.drop_table("mindmap_groups")


def downgrade() -> None:
    op.create_table(
        "mindmap_groups",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("workspace_id", sa.String(length=40), nullable=False),
        sa.Column("label", sa.String(length=200), nullable=False),
        sa.Column("auto", sa.Boolean(), nullable=False),
        sa.Column("created_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_mindmap_groups_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_mindmap_groups")),
    )
    with op.batch_alter_table("mindmap_groups", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_mindmap_groups_workspace_id"), ["workspace_id"], unique=False)

    op.create_table(
        "mindmap_positions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("workspace_id", sa.String(length=40), nullable=False),
        sa.Column("investigation_id", sa.String(length=40), nullable=False),
        sa.Column("x", sa.Float(), nullable=False),
        sa.Column("y", sa.Float(), nullable=False),
        sa.Column("group_id", sa.String(length=40), nullable=True),
        sa.Column("pinned", sa.Boolean(), nullable=False),
        sa.Column("updated_by", sa.String(length=40), nullable=True),
        sa.Column("updated_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["investigation_id"],
            ["investigations.id"],
            name=op.f("fk_mindmap_positions_investigation_id_investigations"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_mindmap_positions_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_mindmap_positions")),
        sa.UniqueConstraint("workspace_id", "investigation_id", name=op.f("uq_mindmap_positions_workspace_id")),
    )
    with op.batch_alter_table("mindmap_positions", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_mindmap_positions_workspace_id"), ["workspace_id"], unique=False)

    with op.batch_alter_table("chart_suggestion_dismissals", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_chart_suggestion_dismissals_workspace_id"))

    op.drop_table("chart_suggestion_dismissals")
    with op.batch_alter_table("questions", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_questions_workspace_id"))
        batch_op.drop_index(batch_op.f("ix_questions_status"))
        batch_op.drop_index(batch_op.f("ix_questions_org_id"))
        batch_op.drop_index(batch_op.f("ix_questions_anchor_id"))

    op.drop_table("questions")
    op.drop_table("chart_positions")
    with op.batch_alter_table("campaigns", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_campaigns_workspace_id"))
        batch_op.drop_index(batch_op.f("ix_campaigns_org_id"))

    op.drop_table("campaigns")
