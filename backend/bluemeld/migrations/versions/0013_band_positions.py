"""band positions: a placed system's x is a share of its band's column, not of the whole map

A placed position was a share of the map's world, which was a fixed 1600×1000 until maps grew with
the network (SPEC 8, Network map). A world grows mostly in blue space, so a share of the whole world
drifted out of its own space: a grey system placed in a small map was drawn in blue space once the
team had added about 100 blue systems. `x` is now a share of the column of the system's band, kept
in `band`, so a placed system stays in its own space at any size; `y` stays a share of the world's
height.

The upgrade converts every row from the old world, whose columns were red 0–496, grey 496–1040 and
blue 1040–1600 (the smallest world's today), with the band of the system it places (grey for a
system no longer there); a position outside its column is brought inside it, its centre 18 (a
badge's radius) clear of a neighbouring column, as a save now keeps it. The downgrade converts back
with the row's band.

The column is added in place, with the literal default "grey", and dropped with ALTER TABLE DROP
COLUMN, so SQLite copies no table (see 0011_guided_ux). The rows are converted in Python, the same
way on SQLite and PostgreSQL.

Revision ID: 0013_band_positions
Revises: 0012_subnet_band
Create Date: 2026-10-15 09:00:00
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Final

import sqlalchemy as sa
from alembic import op

revision = "0013_band_positions"
down_revision = "0012_subnet_band"
branch_labels = None
depends_on = None

BAND_CHARS: Final = 10
GREY: Final = "grey"
# The world every map was drawn in before maps grew, and each band's column in it.
OLD_WORLD_WIDTH: Final = 1600
OLD_COLUMNS: Final[Mapping[str, tuple[int, int]]] = {"red": (0, 496), "grey": (496, 1040), "blue": (1040, 1600)}
BAND_INSET: Final = 18  # a placed system's centre stays this far clear of a neighbouring column

POSITIONS: Final = sa.table(
    "system_positions",
    sa.column("workspace_id", sa.String()),
    sa.column("system_id", sa.String()),
    sa.column("band", sa.String(BAND_CHARS)),
    sa.column("x", sa.Float()),
    sa.column("y", sa.Float()),
)
SYSTEMS: Final = sa.table("systems", sa.column("id", sa.String()), sa.column("band", sa.String(BAND_CHARS)))
ROW: Final = sa.and_(POSITIONS.c.workspace_id == sa.bindparam("ws"), POSITIONS.c.system_id == sa.bindparam("sid"))


def _column(band: str | None) -> tuple[int, int]:
    return OLD_COLUMNS.get(band or GREY, OLD_COLUMNS[GREY])


def _share_of_column(band: str | None, x: float) -> float:
    """The old world's share `x` as a share of the band's column, kept inside the column."""
    x0, x1 = _column(band)
    lo = x0 + BAND_INSET if x0 > 0 else x0
    hi = x1 - BAND_INSET if x1 < OLD_WORLD_WIDTH else x1
    return (min(max(x * OLD_WORLD_WIDTH, lo), hi) - x0) / (x1 - x0)


def _share_of_old_world(band: str | None, share: float) -> float:
    x0, x1 = _column(band)
    return (x0 + share * (x1 - x0)) / OLD_WORLD_WIDTH


def _update(rows: Sequence[Mapping[str, object]], *values: str) -> None:
    if rows:
        op.get_bind().execute(
            POSITIONS.update().where(ROW).values({v: sa.bindparam(f"new_{v}") for v in values}), list(rows)
        )


def upgrade() -> None:
    op.add_column(
        "system_positions", sa.Column("band", sa.String(length=BAND_CHARS), nullable=False, server_default=GREY)
    )
    placed = sa.select(POSITIONS.c.workspace_id, POSITIONS.c.system_id, POSITIONS.c.x, POSITIONS.c.y, SYSTEMS.c.band)
    rows = op.get_bind().execute(
        placed.select_from(POSITIONS.outerjoin(SYSTEMS, SYSTEMS.c.id == POSITIONS.c.system_id))
    )
    converted = [
        {
            "ws": ws,
            "sid": sid,
            "new_band": band if band in OLD_COLUMNS else GREY,
            "new_x": _share_of_column(band, x),
            "new_y": min(max(y, 0.0), 1.0),
        }
        for ws, sid, x, y, band in rows.tuples().all()
    ]
    _update(converted, "band", "x", "y")


def downgrade() -> None:
    rows = op.get_bind().execute(
        sa.select(POSITIONS.c.workspace_id, POSITIONS.c.system_id, POSITIONS.c.band, POSITIONS.c.x)
    )
    converted = [
        {"ws": ws, "sid": sid, "new_x": _share_of_old_world(band, share)}
        for ws, sid, band, share in rows.tuples().all()
    ]
    _update(converted, "x")
    op.drop_column("system_positions", "band")
