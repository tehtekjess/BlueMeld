"""The network map's layout at realistic sizes (SPEC 8, Network map → What is drawn): on generated
networks of 250, 1,000 and 2,000 systems no two systems are closer than a cell, no two labels on a
line touch, no two subnet tiles overlap, every system and tile sits in its band's column, guests sit
in their host's tile and frame (in a small network's smallest world too), and the world grows with
the network (regression: in a fixed 1600×1000 world
with tiles at most four systems wide, blue space stacked systems "like coins" from 250 systems, and
tiles and labels overlapped)."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from functools import cache

import pytest

from bluemeld.environment.map_layout import (
    CELL_HEIGHT,
    CELL_WIDTH,
    MIN_BAND_WIDTH,
    WORLD_ASPECT,
    LayoutNode,
    MapLayout,
    column_layout,
)

from map_layout_kit import (
    SMALLEST_WORLD,
    GeneratedMap,
    drawn_tiles,
    frame_strays,
    generated_map,
    host_frames,
    layout_node,
    overlapping_frames,
    overlapping_tiles,
    small_map,
    too_close,
    touching_labels,
    world_points,
)

pytestmark = pytest.mark.regression

SIZES = [250, 1000, 2000]
# Positions are fractions rounded to four decimals: a few tenths of a unit in the largest world.
ROUNDING = 1.0


@cache
def _network(total: int) -> GeneratedMap:
    return generated_map(total)


@cache
def _layout(total: int) -> MapLayout:
    g = _network(total)
    return column_layout(g.nodes, g.labels)


def _strays(total: int) -> list[tuple[str, str]]:
    """Systems inside the tile of a subnet they are not in (a guest with no subnet of its own belongs
    in its host's tile)."""
    g, layout = _network(total), _layout(total)
    pts = world_points(layout)
    tiles = drawn_tiles(g.nodes, layout, g.labels)
    loose = [n for n in g.nodes if not n["runs_on_id"] or n["subnet_id"]]
    return [
        (n["id"], t.subnet_id)
        for n in loose
        for t in tiles
        if (n["band"], n["subnet_id"]) != (t.band, t.subnet_id) and t.rect.holds(*pts[n["id"]])
    ]


def _outside_their_band(total: int) -> list[str]:
    """Systems and tiles not inside their band's column (or the world's height)."""
    g, layout = _network(total), _layout(total)
    columns = {b["band"]: (b["x0"], b["x1"]) for b in layout.world["bands"]}
    pts = world_points(layout)
    half = CELL_WIDTH / 2
    out = [n["id"] for n in g.nodes if not columns[n["band"]][0] <= pts[n["id"]][0] - half]
    out += [n["id"] for n in g.nodes if not pts[n["id"]][0] + half <= columns[n["band"]][1]]
    for t in drawn_tiles(g.nodes, layout, g.labels):
        x0, x1 = columns[t.band]
        if not (x0 <= t.rect.x0 and t.rect.x1 <= x1 and 0 <= t.rect.y0 and t.rect.y1 <= layout.world["height"]):
            out.append(t.subnet_id)
    return out


def _guests_outside_their_hosts_tile(total: int) -> list[str]:
    g, layout = _network(total), _layout(total)
    pts = world_points(layout)
    tiles = {(t.band, t.subnet_id): t.rect for t in drawn_tiles(g.nodes, layout, g.labels)}
    host_tile = {n["id"]: (n["band"], n["subnet_id"] or "") for n in g.nodes}
    guests = [n for n in g.nodes if n["runs_on_id"] and n["subnet_id"]]
    return [n["id"] for n in guests if not tiles[host_tile[n["runs_on_id"] or ""]].holds(*pts[n["id"]])]


@pytest.mark.parametrize("total", SIZES)
def test_no_two_systems_are_closer_than_a_cell(total: int):
    assert not too_close(_layout(total), ROUNDING)


@pytest.mark.parametrize("total", SIZES)
def test_no_two_labels_on_a_line_touch(total: int):
    assert not touching_labels(_network(total).nodes, _layout(total), ROUNDING)


@pytest.mark.parametrize("total", SIZES)
def test_no_two_subnet_tiles_overlap(total: int):
    g = _network(total)

    tiles = drawn_tiles(g.nodes, _layout(total), g.labels)

    assert len(tiles) > len(g.labels)  # every subnet has a tile, and one has a second in red space
    assert not overlapping_tiles(tiles)


@pytest.mark.parametrize("total", SIZES)
def test_no_system_sits_in_another_subnets_tile(total: int):
    assert not _strays(total)


@pytest.mark.parametrize("total", SIZES)
def test_every_system_and_tile_sits_in_its_bands_column(total: int):
    assert not _outside_their_band(total)


@pytest.mark.parametrize("total", SIZES)
def test_a_guest_sits_in_its_hosts_tile(total: int):
    assert not _guests_outside_their_hosts_tile(total)


@pytest.mark.parametrize("total", SIZES)
def test_the_frame_around_a_host_and_its_guests_holds_no_other_system(total: int):
    g = _network(total)

    frames = host_frames(g.nodes, _layout(total))

    assert frames
    assert not frame_strays(g.nodes, _layout(total), frames)


def test_every_guest_shares_its_hosts_frame_in_the_smallest_world():
    """Regression: in a small map, the column's spare height spread a host's rows of guests down the
    tile, out of its frame's reach: "ESX-HQ-01 · 10 guests" framed only the guests on its own row, and
    the rest got "runs on" lines to the host just above them."""
    g = small_map()
    layout = column_layout(g.nodes, g.labels)

    frames = host_frames(g.nodes, layout)

    assert layout.world == SMALLEST_WORLD
    assert frames
    assert not frame_strays(g.nodes, layout, frames)


def _server_farm() -> GeneratedMap:
    """Three ESX hosts with seven VMs each and ten servers in a farm's subnet, forty workstations in
    another, and a red and a grey system."""
    nodes: list[LayoutNode] = []
    for h in range(3):
        nodes.append(layout_node(f"ESX-{h:02d}", "blue", "farm"))
        nodes += [layout_node(f"VM-{h:02d}-{i:02d}", "blue", "farm", f"ESX-{h:02d}") for i in range(7)]
    nodes += [layout_node(f"SRV-{i:02d}", "blue", "farm") for i in range(10)]
    nodes += [layout_node(f"WKS-{i:03d}", "blue", "users") for i in range(40)]
    nodes += [layout_node("C2", "red"), layout_node("AWS", "grey")]
    return GeneratedMap(nodes, {"farm": "HQ server farm · 10.1.0.0/24", "users": "HQ users · 10.2.0.0/24"})


def test_a_hosts_frame_holds_every_guest_on_its_row_in_a_world_grown_wider():
    """Regression: the map framed a guest with its host only within 30% of the world's width (and 20%
    of its height) of it, so in a world grown to 1808 units the seventh VM on each ESX host's row, 560
    units along it, got a "runs on" line. The map now frames a guest in its host's tile with it as long
    as the frame holds no other system, which the layout makes so."""
    g = _server_farm()
    layout = column_layout(g.nodes, g.labels)

    frames = host_frames(g.nodes, layout)

    assert (layout.world["width"], layout.world["height"]) == (1808, 1020)
    assert {f.host for f in frames} == {"ESX-00", "ESX-01", "ESX-02"}
    assert not frame_strays(g.nodes, layout, frames)


def _widest_row_gap(total: int) -> float:
    """The largest distance between two neighbouring rows of one subnet's tile, in world units."""
    g, pts = _network(total), world_points(_layout(total))
    rows: dict[tuple[str, str], set[float]] = defaultdict(set)
    for n in g.nodes:
        if n["subnet_id"]:
            rows[(n["band"], n["subnet_id"])].add(round(pts[n["id"]][1] / ROUNDING) * ROUNDING)
    gaps = [b - a for ys in rows.values() for a, b in zip(sorted(ys), sorted(ys)[1:])]
    return max(gaps, default=0.0)


@pytest.mark.parametrize("total", SIZES)
def test_a_tiles_rows_are_never_spread_more_than_a_cell_apart(total: int):
    """Regression: a band's last column of tiles, shorter than the others, shared all its spare height
    among its few rows, so "SYD database tier" drew 5 systems down 783 units of a 160-wide tile."""
    assert _widest_row_gap(total) <= 2 * CELL_HEIGHT + ROUNDING


def _file_servers(label_chars: int) -> list[LayoutNode]:
    """Ten blue file servers in one subnet (a tile four across, three rows down) with labels
    `label_chars` long, and a red and a grey system."""
    servers: list[LayoutNode] = [
        {**layout_node(f"FS-{i:02d}", "blue", "sub_fs"), "label": f"FS-{i:02d}".ljust(label_chars, "x")}
        for i in range(10)
    ]
    return [*servers, layout_node("C2", "red"), layout_node("AWS", "grey")]


def _row_gaps(layout: MapLayout, nodes: Sequence[LayoutNode]) -> list[float]:
    """The distances between neighbouring rows of the nodes, top to bottom, in world units."""
    pts = world_points(layout)
    ys = sorted({round(pts[n["id"]][1], 1) for n in nodes})
    return [b - a for a, b in zip(ys, ys[1:])]


@pytest.mark.parametrize(
    ("label_chars", "world_size", "row_gap"),
    [(13, (1600, 1000), 277.3), (14, (1620, 1000), 2 * CELL_HEIGHT), (24, (1908, 1000), 2 * CELL_HEIGHT)],
    ids=["the smallest world: its rows share the column", "20 units wider: a cell apart", "far wider: a cell apart"],
)
def test_a_tile_in_a_world_grown_only_wider_keeps_its_rows_a_cell_apart(label_chars, world_size, row_gap):
    """Regression: the cap on how much of a column's spare height a tile's rows share applied only in
    a world grown taller, so in one grown wider by long labels but still 1000 tall, ten file servers'
    three rows were drawn 277 units apart."""
    nodes = _file_servers(label_chars)

    layout = column_layout(nodes, {"sub_fs": "HQ file servers · 10.1.0.0/24"})

    assert (layout.world["width"], layout.world["height"]) == world_size
    assert _row_gaps(layout, nodes[:10]) == pytest.approx([row_gap, row_gap], abs=ROUNDING)


@pytest.mark.parametrize("total", SIZES)
def test_no_two_host_frames_overlap(total: int):
    frames = host_frames(_network(total).nodes, _layout(total))

    assert not overlapping_frames(frames)


@pytest.mark.parametrize("total", SIZES)
def test_the_world_is_its_bands_side_by_side(total: int):
    world = _layout(total).world

    edges = [(b["x0"], b["x1"]) for b in world["bands"]]

    assert [b["band"] for b in world["bands"]] == ["red", "grey", "blue"]
    assert [x0 for x0, _ in edges] == [0, edges[0][1], edges[1][1]] and edges[2][1] == world["width"]
    assert all(b["x1"] - b["x0"] >= MIN_BAND_WIDTH[b["band"]] for b in world["bands"])


@pytest.mark.parametrize("total", SIZES)
def test_the_world_keeps_about_a_screens_shape(total: int):
    world = _layout(total).world

    assert world["width"] <= WORLD_ASPECT * world["height"]
    assert world["width"] >= world["height"]


def test_the_world_grows_with_the_network():
    worlds = [_layout(total).world for total in SIZES]

    areas = [w["width"] * w["height"] for w in worlds]

    assert 1600 * 1000 < areas[0] < areas[1] < areas[2]


@pytest.mark.parametrize("total", SIZES)
def test_the_layout_is_the_same_whatever_order_the_systems_come_in(total: int):
    g = _network(total)

    again = column_layout(list(reversed(g.nodes)), dict(reversed(g.labels.items())))

    assert again == _layout(total)
