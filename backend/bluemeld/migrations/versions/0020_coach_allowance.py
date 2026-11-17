"""coach allowance: whether a coach run may ask a model, counted per person

`agent_messages.assisted` says whether a run was allowed to ask a model when it was requested, so a
person's runs in the last hour and the last 24 hours can be counted against the organization's limits
(SPEC 5). A coach run is now logged when it is asked for, queued, so a burst of requests counts before
any of them runs. Runs logged before this were never limited, so every existing row starts as not
assisted and counts toward no one's allowance. The index serves the count: one person's runs, newest
first.

The column is added in place with the literal "0" as its default (see 0011_guided_ux), and the
downgrade drops the index, then the column with ALTER TABLE DROP COLUMN.

Revision ID: 0020_coach_allowance
Revises: 0019_user_pictures
Create Date: 2026-11-13 12:00:00
"""

from __future__ import annotations

from typing import Final

import sqlalchemy as sa
from alembic import op

revision = "0020_coach_allowance"
down_revision = "0019_user_pictures"
branch_labels = None
depends_on = None

FALSE: Final = "0"
INDEX: Final = "ix_agent_messages_user_created"


def upgrade() -> None:
    op.add_column("agent_messages", sa.Column("assisted", sa.Boolean(), nullable=False, server_default=FALSE))
    op.create_index(INDEX, "agent_messages", ["user_id", "created_at"])


def downgrade() -> None:
    op.drop_index(INDEX, table_name="agent_messages")
    op.drop_column("agent_messages", "assisted")
