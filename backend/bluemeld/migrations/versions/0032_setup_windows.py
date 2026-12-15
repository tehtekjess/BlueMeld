"""first-run setup: the setup's window

`setup_windows` keeps when the first-run setup opened, at the server's last start while it had no organization (SPEC 7,
"First-run setup"): the setup is open to whoever reaches the server for 15 minutes from then. At most one row, replaced
at each start until the first organization exists, and deleted when it is. It is the server's own state, tied to no
organization (`incident/org_rows.py`, `SERVER_TABLES`), so export and handover leave it out, and the purge of the last
organization empties it.

A new table; the downgrade drops it.

Revision ID: 0032_setup_windows
Revises: 0031_plan_coach_runs
Create Date: 2026-12-14 12:00:00
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import bluemeld.db

revision = "0032_setup_windows"
down_revision = "0031_plan_coach_runs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "setup_windows",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("opened_at", bluemeld.db.UTCDateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_setup_windows")),
    )


def downgrade() -> None:
    op.drop_table("setup_windows")
