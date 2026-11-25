"""plan: a team's working theory and what it knows

`plan_theories` keeps every version of a team's working theory (SPEC 2.21): the current one, the earlier
ones, a change someone suggested that waits for approval, and declined ones. `plan_known` holds a team's facts
and assumptions, with their sources, and when an assumption was ruled out. Both carry the organization and the
team, so export, handover and purge cover them.

Two new tables, nothing else changed; the downgrade drops them, their indexes first.

Revision ID: 0023_plan_top
Revises: 0022_coach_source
Create Date: 2026-11-25 10:09:41
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0023_plan_top"
down_revision = "0022_coach_source"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "plan_known",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("workspace_id", sa.String(length=40), nullable=False),
        sa.Column("kind", sa.String(length=12), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("source", sa.Text(), nullable=False),
        sa.Column("added_by", sa.String(length=40), nullable=True),
        sa.Column("added_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.Column("updated_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.Column("ruled_out_by", sa.String(length=40), nullable=True),
        sa.Column("ruled_out_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["org_id"], ["organizations.id"], name=op.f("fk_plan_known_org_id_organizations"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id"], ["workspaces.id"], name=op.f("fk_plan_known_workspace_id_workspaces"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_known")),
    )
    with op.batch_alter_table("plan_known", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_plan_known_org_id"), ["org_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_plan_known_workspace_id"), ["workspace_id"], unique=False)

    op.create_table(
        "plan_theories",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("workspace_id", sa.String(length=40), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("state", sa.String(length=10), nullable=False),
        sa.Column("written_by", sa.String(length=40), nullable=True),
        sa.Column("written_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.Column("decided_by", sa.String(length=40), nullable=True),
        sa.Column("decided_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["org_id"], ["organizations.id"], name=op.f("fk_plan_theories_org_id_organizations"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_plan_theories_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_theories")),
    )
    with op.batch_alter_table("plan_theories", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_plan_theories_org_id"), ["org_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_plan_theories_workspace_id"), ["workspace_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("plan_theories", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_plan_theories_workspace_id"))
        batch_op.drop_index(batch_op.f("ix_plan_theories_org_id"))

    op.drop_table("plan_theories")
    with op.batch_alter_table("plan_known", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_plan_known_workspace_id"))
        batch_op.drop_index(batch_op.f("ix_plan_known_org_id"))

    op.drop_table("plan_known")
