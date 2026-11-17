"""subnet band: a subnet lies in red, grey or blue space, not only the customer's or not

Workspace and COP subnets had one flag, `is_blue`: the customer's own space, or grey. They now have a
`band` (red, grey or blue, SPEC 4.5), so attacker and outside ranges can be recorded as subnets too. A
subnet flagged blue becomes blue and any other grey, which is where the map drew its systems before.
A downgrade sets the flag back from the band: true for blue, false for grey or red (which the older
release draws in grey space).

Both tables are altered in place, never copied (see 0011_guided_ux): the new column's default is the
literal "blue", and the old column is dropped with ALTER TABLE DROP COLUMN (SQLite 3.35 and later),
which a boolean without a CHECK constraint allows. Migrations run with foreign keys off
(`schema.migration_connection`) in any case.

Revision ID: 0012_subnet_band
Revises: 0011_guided_ux
Create Date: 2026-10-14 09:00:00
"""

from __future__ import annotations

from typing import Final

import sqlalchemy as sa
from alembic import op

revision = "0012_subnet_band"
down_revision = "0011_guided_ux"
branch_labels = None
depends_on = None

TABLES: Final = ("env_subnets", "cop_subnets")
BAND_CHARS: Final = 10
BLUE: Final = "blue"
GREY: Final = "grey"
TRUE: Final = "1"


def _subnets(table_name: str) -> sa.TableClause:
    return sa.table(table_name, sa.column("band", sa.String(BAND_CHARS)), sa.column("is_blue", sa.Boolean()))


def upgrade() -> None:
    for table_name in TABLES:
        op.add_column(table_name, sa.Column("band", sa.String(length=BAND_CHARS), nullable=False, server_default=BLUE))
        subnets = _subnets(table_name)
        op.execute(subnets.update().values(band=sa.case((subnets.c.is_blue, BLUE), else_=GREY)))
        op.drop_column(table_name, "is_blue")


def downgrade() -> None:
    for table_name in TABLES:
        op.add_column(table_name, sa.Column("is_blue", sa.Boolean(), nullable=False, server_default=TRUE))
        subnets = _subnets(table_name)
        op.execute(subnets.update().values(is_blue=subnets.c.band == BLUE))
        op.drop_column(table_name, "band")
