"""Places in a map's world (SPEC 8, Network map; SPEC 4.15), beside the layout (`map_layout.py`):
where a placed system is kept, as a share of its band's column, so it stays in its own space as the
world grows; and the part of a team's world a replay shows when it carries only some of the team's
systems, so the replay keeps their arrangement without telling how large the team's map is."""

from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Final

from .map_layout import (
    CELL_HEIGHT,
    CELL_WIDTH,
    COORD_DIGITS,
    MIN_WORLD_HEIGHT,
    MIN_WORLD_WIDTH,
    BandColumn,
    MapLayout,
    World,
    column_layout,
)
from .models import Band

# A placed system's centre stays this far (world units, a badge's radius) clear of a neighbouring
# band's column: the map's own limit while dragging (canvasModel.ts DRAG.bandInset), so a position
# the map allows is stored as it is.
BAND_INSET: Final = 18
# A placed position is served to a millionth of the world, as the map saves it (canvasDrag.ts).
PLACED_DIGITS: Final = 6
# A replay's crop reaches this far (world units) past its outermost systems: a cell, across and down.
CROP_MARGIN_X: Final = CELL_WIDTH
CROP_MARGIN_Y: Final = CELL_HEIGHT


def band_column(world: World, band: str) -> tuple[int, int]:
    """The band's column in `world`, its left and right edges in world units: grey space's for a band
    the world has no column for (the layout draws such a system in grey space)."""
    columns = {c["band"]: (c["x0"], c["x1"]) for c in world["bands"]}
    return columns.get(band) or columns.get(Band.GREY) or (0, world["width"])


def share_of_column(world: World, band: str, x: float) -> float:
    """Where `x`, a share of the world's width, lies in the band's column, as a share of the column;
    kept inside the column, `BAND_INSET` clear of a neighbouring one, so a system put in another
    band's space stays in its own."""
    x0, x1 = band_column(world, band)
    lo = x0 + BAND_INSET if x0 > 0 else x0
    hi = x1 - BAND_INSET if x1 < world["width"] else x1
    return (min(max(x * world["width"], lo), hi) - x0) / (x1 - x0)


def share_of_world(world: World, band: str, share: float) -> float:
    """A share of the band's column (`share_of_column`) as a share of the world's width."""
    x0, x1 = band_column(world, band)
    return round((x0 + share * (x1 - x0)) / world["width"], PLACED_DIGITS)


def _span(ends: tuple[float, float], smallest: int, size: int) -> tuple[int, int]:
    """Where a crop of `ends` (world units, along one axis of a world `size` long) starts, and how long
    it is: at least `smallest`, centred on `ends`, and never past the world."""
    lo, hi = ends
    length = min(size, max(smallest, math.ceil(hi - lo)))
    return max(0, min(size - length, math.floor((lo + hi - length) / 2))), length


def cropped(world: World, positions: Mapping[str, tuple[float, float]]) -> MapLayout:
    """The part of `world` around `positions` (shares of it), as a world of its own, and the positions
    as shares of that.

    The part is the positions' bounding box with a cell's margin, never smaller than the smallest
    world (centred on them where that is larger) and never past `world`; with no positions, the
    smallest world at the top left. Its band columns are clipped to it, and a band with no width in
    it is left out. A world no larger than the part is returned as it is.
    """
    xs = [x * world["width"] for x, _ in positions.values()] or [0.0]
    ys = [y * world["height"] for _, y in positions.values()] or [0.0]
    left, width = _span((min(xs) - CROP_MARGIN_X, max(xs) + CROP_MARGIN_X), MIN_WORLD_WIDTH, world["width"])
    top, height = _span((min(ys) - CROP_MARGIN_Y, max(ys) + CROP_MARGIN_Y), MIN_WORLD_HEIGHT, world["height"])
    if (width, height) == (world["width"], world["height"]):
        return MapLayout(dict(positions), world)
    right = left + width
    bands: list[BandColumn] = [
        {"band": c["band"], "x0": max(c["x0"], left) - left, "x1": min(c["x1"], right) - left}
        for c in world["bands"]
        if min(c["x1"], right) > max(c["x0"], left)
    ]
    return MapLayout(
        positions={
            k: (
                round((x * world["width"] - left) / width, COORD_DIGITS),
                round((y * world["height"] - top) / height, COORD_DIGITS),
            )
            for k, (x, y) in positions.items()
        },
        world={"width": width, "height": height, "bands": bands},
    )


def default_world() -> World:
    """The smallest world (1600×1000, the bands at their narrowest): every map's before maps grew."""
    return column_layout([]).world
