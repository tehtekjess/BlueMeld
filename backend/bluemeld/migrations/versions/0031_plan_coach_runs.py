"""coach on a team's plan: what a person asked about the plan, and a review's checks and observations

A coach run on a team's plan has its workspace and no investigation (SPEC 5). `agent_messages.question` keeps the
question a person asked about the plan, which no card holds, as a board's question is held; `agent_messages.review`
keeps a review's checks, as they were when it was asked for, and what a model added to them. Every earlier run has
neither.

Both columns are added in place: nullable, with no default (see 0021_coach_reasons). The downgrade drops them.

Revision ID: 0031_plan_coach_runs
Revises: 0030_plan_worked_in
Create Date: 2026-12-11 12:00:00
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0031_plan_coach_runs"
down_revision = "0030_plan_worked_in"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("agent_messages", sa.Column("question", sa.Text(), nullable=True))
    op.add_column(
        "agent_messages",
        sa.Column(
            "review", sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"), nullable=True
        ),
    )


def downgrade() -> None:
    op.drop_column("agent_messages", "review")
    op.drop_column("agent_messages", "question")
