"""plan: tactics not expected, and the question that tests an assumption

`plan_unexpected_tactics` holds the ATT&CK tactics a team expects to find nothing under, each with the reason, who said
so and when (SPEC 2.21); a team has one row for a tactic. It carries the organization, so export, handover and purge
cover it. `plan_known.question_id` is the question an assumption was turned into, empty for every fact and assumption
there is today.

A new table, and a new nullable column with its index and constraint; the downgrade drops them.

Revision ID: 0027_plan_unexpected_tactics
Revises: 0026_plan_questions
Create Date: 2026-12-10 18:20:24
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0027_plan_unexpected_tactics"
down_revision = "0026_plan_questions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "plan_unexpected_tactics",
        sa.Column("workspace_id", sa.String(length=40), nullable=False),
        sa.Column("tactic", sa.String(length=60), nullable=False),
        sa.Column("org_id", sa.String(length=40), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("marked_by", sa.String(length=40), nullable=True),
        sa.Column("marked_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["org_id"],
            ["organizations.id"],
            name=op.f("fk_plan_unexpected_tactics_org_id_organizations"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_plan_unexpected_tactics_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("workspace_id", "tactic", name=op.f("pk_plan_unexpected_tactics")),
    )
    with op.batch_alter_table("plan_unexpected_tactics", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_plan_unexpected_tactics_org_id"), ["org_id"], unique=False)

    with op.batch_alter_table("plan_known", schema=None) as batch_op:
        batch_op.add_column(sa.Column("question_id", sa.String(length=40), nullable=True))
        batch_op.create_index(batch_op.f("ix_plan_known_question_id"), ["question_id"], unique=False)
        batch_op.create_foreign_key(
            batch_op.f("fk_plan_known_question_id_plan_questions"),
            "plan_questions",
            ["question_id"],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade() -> None:
    with op.batch_alter_table("plan_known", schema=None) as batch_op:
        batch_op.drop_constraint(batch_op.f("fk_plan_known_question_id_plan_questions"), type_="foreignkey")
        batch_op.drop_index(batch_op.f("ix_plan_known_question_id"))
        batch_op.drop_column("question_id")

    with op.batch_alter_table("plan_unexpected_tactics", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_plan_unexpected_tactics_org_id"))

    op.drop_table("plan_unexpected_tactics")
