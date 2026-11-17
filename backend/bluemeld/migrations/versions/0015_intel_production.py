"""intel production: questions the Intel cell asks several teams at once, and who wrote a campaign

`questions.batch_id` links the questions the Intel cell asks several teams (or all of them) in one go,
one per team, so the cell sees their answers together; such a question is about the team itself
(`anchor_kind` `workspace`, which the column already holds). `campaigns.created_cell` says whether the
team or the Intel cell named a campaign, and `campaigns.theory_by` and `campaigns.theory_cell` who
wrote its theory by hand, now that the Intel cell writes on a team's mind map too (SPEC 4.8).
Existing campaigns were all named by their teams; their theories' authors are not known.
`actor_brief_versions.shared_with_teams` says whether the Intel lead shared a published brief with
the teams too (SPEC 2.12); every brief published before was written for Management alone, so none is.

Every column is added in place: `created_cell` has the literal default "team" and
`shared_with_teams` "0", the others are nullable with no default (see 0011_guided_ux). The
downgrade drops each with ALTER TABLE DROP COLUMN, and the index first.

Revision ID: 0015_intel_production
Revises: 0014_action_authority
Create Date: 2026-10-19 12:00:00
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0015_intel_production"
down_revision = "0014_action_authority"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("questions", sa.Column("batch_id", sa.String(length=40), nullable=True))
    op.create_index("ix_questions_batch_id", "questions", ["batch_id"])
    op.add_column("campaigns", sa.Column("created_cell", sa.String(length=6), nullable=False, server_default="team"))
    op.add_column("campaigns", sa.Column("theory_by", sa.String(length=40), nullable=True))
    op.add_column("campaigns", sa.Column("theory_cell", sa.String(length=6), nullable=True))
    op.add_column(
        "actor_brief_versions", sa.Column("shared_with_teams", sa.Boolean(), nullable=False, server_default="0")
    )


def downgrade() -> None:
    op.drop_column("actor_brief_versions", "shared_with_teams")
    op.drop_column("campaigns", "theory_cell")
    op.drop_column("campaigns", "theory_by")
    op.drop_column("campaigns", "created_cell")
    op.drop_index("ix_questions_batch_id", table_name="questions")
    op.drop_column("questions", "batch_id")
