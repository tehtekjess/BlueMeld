"""requirements: suggestions, and an answer for each team

A requirement anyone but Management adds is suggested until Management approves or declines it, and whoever
suggested it may withdraw it (SPEC 2.19); `decided_by` and `decided_at` record who did and when. The statuses are
strings, so the new ones (`suggested`, `declined`, `withdrawn`) need no change to the column. An answer can now be
for one team: `requirement_answers.workspace_id`, empty for the incident's answer, so every existing answer stays
the incident's. A team's answers go with the team.

Three new nullable columns and an index; the downgrade drops them, the constraint and index first.

Revision ID: 0024_requirement_suggestions
Revises: 0023_plan_top
Create Date: 2026-12-01 20:33:32
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0024_requirement_suggestions"
down_revision = "0023_plan_top"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("requirement_answers", schema=None) as batch_op:
        batch_op.add_column(sa.Column("workspace_id", sa.String(length=40), nullable=True))
        batch_op.create_index(batch_op.f("ix_requirement_answers_workspace_id"), ["workspace_id"], unique=False)
        batch_op.create_foreign_key(
            batch_op.f("fk_requirement_answers_workspace_id_workspaces"),
            "workspaces",
            ["workspace_id"],
            ["id"],
            ondelete="CASCADE",
        )

    with op.batch_alter_table("requirements", schema=None) as batch_op:
        batch_op.add_column(sa.Column("decided_by", sa.String(length=40), nullable=True))
        batch_op.add_column(sa.Column("decided_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("requirements", schema=None) as batch_op:
        batch_op.drop_column("decided_at")
        batch_op.drop_column("decided_by")

    with op.batch_alter_table("requirement_answers", schema=None) as batch_op:
        batch_op.drop_constraint(batch_op.f("fk_requirement_answers_workspace_id_workspaces"), type_="foreignkey")
        batch_op.drop_index(batch_op.f("ix_requirement_answers_workspace_id"))
        batch_op.drop_column("workspace_id")
