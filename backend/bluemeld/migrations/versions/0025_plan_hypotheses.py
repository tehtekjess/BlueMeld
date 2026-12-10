"""plan: a team's hypotheses

`plan_hypotheses` holds what a team thinks the actor did, each under one ATT&CK tactic (SPEC 2.21): the ones on its
plan, those suggested and waiting for approval, a change suggested to one (a row that names it in `changes_id` and the
fields it sets in `change_fields`), and those declined, withdrawn or removed. `plan_hypothesis_requirements` holds the
requirements each one supports. Both carry the organization, so export, handover and purge cover them. (A board's own
hypotheses are the table `hypotheses`.)

Two new tables, nothing else changed; the downgrade drops them, their indexes first.

Revision ID: 0025_plan_hypotheses
Revises: 0024_requirement_suggestions
Create Date: 2026-12-10 08:03:28
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

import bluemeld.db

revision = "0025_plan_hypotheses"
down_revision = "0024_requirement_suggestions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "plan_hypotheses",
        sa.Column("id", sa.String(length=40), nullable=False),
        sa.Column("tactic", sa.String(length=60), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("why", sa.Text(), nullable=False),
        sa.Column("verdict", sa.String(length=10), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("workspace_id", sa.String(length=40), nullable=False),
        sa.Column("state", sa.String(length=10), nullable=False),
        sa.Column("changes_id", sa.String(length=40), nullable=True),
        sa.Column(
            "change_fields",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column("created_by", sa.String(length=40), nullable=True),
        sa.Column("created_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.Column("decided_by", sa.String(length=40), nullable=True),
        sa.Column("decided_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True),
        sa.Column("updated_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["org_id"], ["organizations.id"], name=op.f("fk_plan_hypotheses_org_id_organizations"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_plan_hypotheses_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_hypotheses")),
    )
    with op.batch_alter_table("plan_hypotheses", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_plan_hypotheses_changes_id"), ["changes_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_plan_hypotheses_org_id"), ["org_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_plan_hypotheses_workspace_id"), ["workspace_id"], unique=False)

    op.create_table(
        "plan_hypothesis_requirements",
        sa.Column("hypothesis_id", sa.String(length=40), nullable=False),
        sa.Column("requirement_id", sa.String(length=40), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.ForeignKeyConstraint(
            ["hypothesis_id"],
            ["plan_hypotheses.id"],
            name=op.f("fk_plan_hypothesis_requirements_hypothesis_id_plan_hypotheses"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["org_id"],
            ["organizations.id"],
            name=op.f("fk_plan_hypothesis_requirements_org_id_organizations"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["requirement_id"],
            ["requirements.id"],
            name=op.f("fk_plan_hypothesis_requirements_requirement_id_requirements"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("hypothesis_id", "requirement_id", name=op.f("pk_plan_hypothesis_requirements")),
    )
    with op.batch_alter_table("plan_hypothesis_requirements", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_plan_hypothesis_requirements_org_id"), ["org_id"], unique=False)
        batch_op.create_index(
            batch_op.f("ix_plan_hypothesis_requirements_requirement_id"), ["requirement_id"], unique=False
        )


def downgrade() -> None:
    with op.batch_alter_table("plan_hypothesis_requirements", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_plan_hypothesis_requirements_requirement_id"))
        batch_op.drop_index(batch_op.f("ix_plan_hypothesis_requirements_org_id"))

    op.drop_table("plan_hypothesis_requirements")
    with op.batch_alter_table("plan_hypotheses", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_plan_hypotheses_workspace_id"))
        batch_op.drop_index(batch_op.f("ix_plan_hypotheses_org_id"))
        batch_op.drop_index(batch_op.f("ix_plan_hypotheses_changes_id"))

    op.drop_table("plan_hypotheses")
