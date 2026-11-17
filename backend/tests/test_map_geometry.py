"""The network map's geometry that the backend and the frontend share (`map_geometry.json`): the layout
(environment/map_layout.py) leaves room for the shapes the frontend draws (frontend/src/shared/map/
canvasModel.ts), and map_world.py keeps a dragged system where the map lets it go (canvasDrag.ts). The
backend's constants are the file's, and the frontend's copy is byte-identical; canvasGeometry.test.ts
checks the frontend's constants against it."""

from __future__ import annotations

from typing import Final

import pytest

from bluemeld.environment.map_layout import (
    CELL_HEIGHT,
    CELL_WIDTH,
    LABEL_MAX_CHARS,
    MIN_WORLD_HEIGHT,
    MIN_WORLD_WIDTH,
    TILE_BOTTOM_EXTRA,
    TILE_GAP,
    TILE_LABEL_CHAR_WIDTH,
    TILE_LABEL_DX,
    TILE_LABEL_END,
    TILE_LABEL_MAX_CHARS,
    TILE_PAD,
    TILE_TOP_EXTRA,
)
from bluemeld.environment.map_world import BAND_INSET, PLACED_DIGITS, default_world

from map_layout_kit import GEOMETRY, GEOMETRY_PATH

pytestmark = pytest.mark.unit

FRONTEND_GEOMETRY_PATH: Final = GEOMETRY_PATH.parents[2] / "frontend" / "src" / "shared" / "map" / GEOMETRY_PATH.name
UPDATE: Final = f"update {GEOMETRY_PATH.name} and the frontend's constants, and copy the file to the frontend"


def test_the_smallest_world_is_the_shared_one():
    smallest = GEOMETRY["smallest_world"]

    assert default_world() == smallest, UPDATE
    assert (MIN_WORLD_WIDTH, MIN_WORLD_HEIGHT) == (smallest["width"], smallest["height"]), UPDATE


def test_a_systems_cell_and_label_are_the_shared_ones():
    shared = (GEOMETRY["cell"]["width"], GEOMETRY["cell"]["height"], GEOMETRY["system"]["label_max_chars"])

    assert (CELL_WIDTH, CELL_HEIGHT, LABEL_MAX_CHARS) == shared, UPDATE


def test_a_subnet_tile_leaves_the_shared_room_around_its_systems():
    tile = GEOMETRY["subnet_tile"]

    assert TILE_PAD == tile["pad"], UPDATE
    assert TILE_TOP_EXTRA == tile["top_extra"] + tile["frame_headroom"], UPDATE
    assert (TILE_BOTTOM_EXTRA, TILE_GAP) == (tile["bottom_extra"], tile["gap"]), UPDATE


def test_a_subnet_tile_leaves_the_shared_room_for_its_label():
    tile = GEOMETRY["subnet_tile"]
    shared = (tile["label_dx"], tile["label_char_width"], tile["label_max_chars"], tile["label_end_pad"])

    assert (TILE_LABEL_DX, TILE_LABEL_CHAR_WIDTH, TILE_LABEL_MAX_CHARS, TILE_LABEL_END) == shared, UPDATE


def test_a_placed_system_is_kept_the_shared_inset_inside_its_column_to_the_shared_precision():
    assert (BAND_INSET, PLACED_DIGITS) == (GEOMETRY["band_inset"], GEOMETRY["placed_share_digits"]), UPDATE


def test_the_frontend_copy_of_the_map_geometry_is_identical():
    if not FRONTEND_GEOMETRY_PATH.exists():
        pytest.skip("frontend sources not present")

    assert (
        FRONTEND_GEOMETRY_PATH.read_bytes() == GEOMETRY_PATH.read_bytes()
    ), f"copy {GEOMETRY_PATH.name} to the frontend"
