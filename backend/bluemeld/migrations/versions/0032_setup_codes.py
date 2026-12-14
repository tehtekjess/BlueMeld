"""first-run setup: the one-time setup code

`setup_codes` keeps the hash of the code that lets a person set BlueMeld up in the browser while the server has no
organization (SPEC 7, "First-run setup"): at most one row, made at each start until the first organization exists, and
deleted when it is. It is the server's own state, tied to no organization (`incident/org_rows.py`, `SERVER_TABLES`), so
export and handover leave it out, and the purge of the last organization empties it.

A new table; the downgrade drops it.

Revision ID: 0032_setup_codes
Revises: 0031_plan_coach_runs
Create Date: 2026-12-13 21:20:00
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0032_setup_codes"
down_revision = "0031_plan_coach_runs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "setup_codes",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("code_hash", sa.String(length=64), nullable=False),
        sa.Column("created_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_setup_codes")),
    )


def downgrade() -> None:
    op.drop_table("setup_codes")
