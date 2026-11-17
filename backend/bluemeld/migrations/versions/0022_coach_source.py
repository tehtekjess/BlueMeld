"""coach source: whether a person's coach answers from a model or from the question bank

`users.coach_source` is the person's own choice (SPEC 5): "bank" has the coach answer them from the question bank
even when a model may answer; null, or "model", leaves it to the organization's model policy. Everyone starts
with none. Added in place, nullable with no default; the downgrade drops it.

Revision ID: 0022_coach_source
Revises: 0021_coach_reasons
Create Date: 2026-11-14 09:00:00
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0022_coach_source"
down_revision = "0021_coach_reasons"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("coach_source", sa.String(length=10), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "coach_source")
