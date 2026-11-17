"""board legal hold: who put a board on legal hold, and when

A board's own `legal_hold` flag has existed since the baseline (retention and tombstoning honour
it), but nothing set it. Leads and admins now place and lift it (SPEC 3.6); the board records who
placed the hold and when, so its page can say so. Both are empty while the board is not on hold,
and for boards an earlier release held directly in the database.

Revision ID: 0010_board_legal_hold
Revises: 0009_utc_times_in_z
Create Date: 2026-10-04 20:00:00
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0010_board_legal_hold"
down_revision = "0009_utc_times_in_z"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("investigations", schema=None) as batch_op:
        batch_op.add_column(sa.Column("legal_hold_by", sa.String(length=40), nullable=True))
        batch_op.add_column(sa.Column("legal_hold_at", bluemeld.db.UTCDateTime(timezone=True), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("investigations", schema=None) as batch_op:
        batch_op.drop_column("legal_hold_at")
        batch_op.drop_column("legal_hold_by")
