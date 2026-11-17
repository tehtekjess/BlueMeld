"""guided UX: the organization's what's-next strip switch, and each person's advanced tools

`organizations.next_steps_strip` lets an admin hide the board's what's-next strip for the whole
organization (SPEC Part 13); every organization starts with it on. `users.show_advanced_tools` is a
person's own choice to show the board's advanced tools (SPEC Part 9). A new member starts without
them, in the simpler view, but everyone who already uses BlueMeld keeps the board as they know it,
so every existing user is set to show them. A downgrade drops both columns.

Both tables are altered in place, never copied. On SQLite a batch operation copies the table when a
new column's default is an expression (`sa.true()`) or a column is dropped; migrations run with
foreign keys off (`schema.migration_connection`), so a copy keeps the rows that refer to the table,
but copying `organizations` or `users` is still needless work. So the defaults are the literals "1"
and "0", which both databases read as a boolean, and the downgrade drops each column with ALTER TABLE
DROP COLUMN (SQLite 3.35 and later), which a boolean without a CHECK constraint allows.

Revision ID: 0011_guided_ux
Revises: 0010_board_legal_hold
Create Date: 2026-10-08 09:00:00
"""

from __future__ import annotations

from typing import Final

import sqlalchemy as sa
from alembic import op

revision = "0011_guided_ux"
down_revision = "0010_board_legal_hold"
branch_labels = None
depends_on = None

TRUE: Final = "1"
FALSE: Final = "0"


def upgrade() -> None:
    op.add_column("organizations", sa.Column("next_steps_strip", sa.Boolean(), nullable=False, server_default=TRUE))
    op.add_column("users", sa.Column("show_advanced_tools", sa.Boolean(), nullable=False, server_default=FALSE))
    users = sa.table("users", sa.column("show_advanced_tools", sa.Boolean()))
    op.execute(users.update().values(show_advanced_tools=True))


def downgrade() -> None:
    op.drop_column("users", "show_advanced_tools")
    op.drop_column("organizations", "next_steps_strip")
