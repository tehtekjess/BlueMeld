"""The network map's column layout (SPEC 8, Network map → What is drawn): red, grey and blue columns,
each grouped in subnet tiles once its systems are in subnets, a system whose band was set by hand in
a tile of its subnet in its own band's column, and the world the positions are fractions of."""

from __future__ import annotations

import pytest

from bluemeld.environment.map_layout import (
    LayoutNode,
    MapLayout,
    column_layout,
    subnet_label,
)
from bluemeld.environment.map_world import default_world
from bluemeld.environment.mapping import world_of

from map_layout_kit import SMALLEST_WORLD, layout_node

pytestmark = pytest.mark.unit

SUBNET_LABELS = {"sub_c2": "C2 range", "sub_srv": "Servers", "sub_vpn": "VPN pool"}


def _in_column(layout: MapLayout, node_id: str, band: str) -> bool:
    column = next(b for b in layout.world["bands"] if b["band"] == band)
    return column["x0"] <= layout.positions[node_id][0] * layout.world["width"] <= column["x1"]


def _y(layout: MapLayout, node_id: str) -> float:
    return layout.positions[node_id][1]


def test_a_red_subnets_systems_sit_in_its_tile_before_the_red_systems_in_no_subnet():
    # "A-LONE" comes first by name, so only the tile puts the subnet's systems above it.
    nodes = [layout_node("A-LONE", "red"), *(layout_node(f"C2-{i}", "red", "sub_c2") for i in range(3))]

    layout = column_layout(nodes, SUBNET_LABELS)

    assert all(_in_column(layout, n["id"], "red") for n in nodes)
    assert max(_y(layout, f"C2-{i}") for i in range(3)) < _y(layout, "A-LONE")


def test_a_grey_subnets_systems_sit_in_its_tile_in_the_grey_column():
    nodes = [
        layout_node("A-LONE", "grey"),
        layout_node("VPN-1", "grey", "sub_vpn"),
        layout_node("VPN-2", "grey", "sub_vpn"),
    ]

    layout = column_layout(nodes, SUBNET_LABELS)

    assert all(_in_column(layout, n["id"], "grey") for n in nodes)
    # One row of the tile, then the rest.
    assert _y(layout, "VPN-1") == _y(layout, "VPN-2") < _y(layout, "A-LONE")


def test_a_columns_tiles_follow_their_subnets_labels():
    nodes = [layout_node("A-SRV", "red", "sub_srv"), layout_node("Z-C2", "red", "sub_c2")]

    layout = column_layout(nodes, SUBNET_LABELS)

    # "C2 range" before "Servers", whatever the systems' names.
    assert _y(layout, "Z-C2") < _y(layout, "A-SRV")


def test_red_space_without_subnets_keeps_its_list_of_systems():
    nodes = [layout_node("B", "red"), layout_node("A", "red")]

    layout = column_layout(nodes, SUBNET_LABELS)

    assert layout.positions["A"][0] == layout.positions["B"][0]
    assert _y(layout, "A") < _y(layout, "B")


def test_a_system_moved_out_of_its_subnets_space_by_hand_sits_in_its_subnets_tile_in_its_own_column():
    nodes = [
        layout_node("SRV-1", "blue", "sub_srv"),
        layout_node("SRV-2", "blue", "sub_srv"),
        layout_node("SRV-9", "red", "sub_srv"),  # a server a person moved to red space
        layout_node("A-LONE", "red"),
    ]

    layout = column_layout(nodes, SUBNET_LABELS)

    assert _in_column(layout, "SRV-9", "red") and _in_column(layout, "SRV-1", "blue")
    assert _y(layout, "SRV-9") < _y(layout, "A-LONE")


def test_a_red_guest_without_a_subnet_sits_in_its_hosts_tile():
    nodes = [
        layout_node("A-LONE", "red"),
        layout_node("C2-HOST", "red", "sub_c2"),
        layout_node("C2-VM", "red", runs_on_id="C2-HOST"),
    ]

    layout = column_layout(nodes, SUBNET_LABELS)

    assert _y(layout, "C2-VM") < _y(layout, "A-LONE")


def test_a_guest_comes_right_after_its_host():
    nodes = [
        layout_node("A-SRV", "blue", "sub_srv"),
        layout_node("Z-HOST", "blue", "sub_srv"),
        layout_node("B-VM", "blue", "sub_srv", "Z-HOST"),
    ]

    layout = column_layout(nodes, SUBNET_LABELS)

    assert [k for k, _ in sorted(layout.positions.items(), key=lambda kv: (kv[1][1], kv[1][0]))] == [
        "A-SRV",
        "Z-HOST",
        "B-VM",
    ]


def _tile_of_twenty(guests: int) -> list[LayoutNode]:
    """A blue tile of 20 systems (six across): four before a host with `guests` VMs, and the rest
    after it."""
    host = [layout_node("H-HOST", "blue", "sub_srv")]
    vms = [layout_node(f"H-VM-{i:02d}", "blue", "sub_srv", "H-HOST") for i in range(guests)]
    after = [layout_node(f"Z-{i:02d}", "blue", "sub_srv") for i in range(15 - guests)]
    return [*(layout_node(f"A-{i}", "blue", "sub_srv") for i in range(4)), *host, *vms, *after]


def _rows(layout: MapLayout, prefix: str) -> set[float]:
    return {y for k, (_, y) in layout.positions.items() if k.startswith(prefix)}


def test_a_host_and_its_guests_keep_to_one_row_starting_a_new_one_when_this_one_is_too_short():
    layout = column_layout(_tile_of_twenty(guests=3), SUBNET_LABELS)

    assert _rows(layout, "H-") == _rows(layout, "H-HOST") != _rows(layout, "A-")
    assert layout.positions["H-HOST"][0] == layout.positions["A-0"][0]  # the new row's first cell


def test_a_host_with_more_guests_than_a_row_has_rows_of_its_own():
    layout = column_layout(_tile_of_twenty(guests=8), SUBNET_LABELS)

    assert len(_rows(layout, "H-")) == 2
    assert not _rows(layout, "H-") & (_rows(layout, "A-") | _rows(layout, "Z-"))


def test_the_smallest_world_is_the_one_every_map_had_before_maps_grew():
    assert default_world() == SMALLEST_WORLD


@pytest.mark.parametrize("count", [0, 1, 15], ids=["no systems", "one system", "the demo's fifteen"])
def test_a_small_map_is_drawn_in_the_smallest_world(count: int):
    nodes = [layout_node(f"WKS-{i:02d}", "blue", "sub_srv") for i in range(count)]

    assert column_layout(nodes, SUBNET_LABELS).world == SMALLEST_WORLD


def test_a_tile_too_big_for_the_smallest_world_grows_it():
    nodes = [layout_node(f"WKS-{i:03d}", "blue", "sub_srv") for i in range(250)]

    world = column_layout(nodes, SUBNET_LABELS).world

    assert world["width"] > SMALLEST_WORLD["width"] and world["height"] > SMALLEST_WORLD["height"]


@pytest.mark.parametrize(
    ("doc", "expected"),
    [
        ({}, SMALLEST_WORLD),
        ({"nodes": [], "world": None}, SMALLEST_WORLD),
        ({"world": {"width": 0, "height": 1000, "bands": []}}, SMALLEST_WORLD),
        ({"world": {"width": 3200, "height": 2000}}, SMALLEST_WORLD),
        ({"world": {"width": 3200, "height": 2000, "bands": []}}, {"width": 3200, "height": 2000, "bands": []}),
    ],
    ids=["stored before maps grew", "no world", "an empty world", "a world without bands", "its own world"],
)
def test_a_stored_documents_world_is_its_own_or_else_the_smallest(doc, expected):
    assert world_of(doc) == expected


@pytest.mark.parametrize(
    ("name", "label"),
    [("Servers", "Servers · 10.4.1.0/24"), ("", "10.4.1.0/24"), (None, "10.4.1.0/24")],
    ids=["named", "unnamed", "no name"],
)
def test_a_subnets_tile_label_is_its_name_and_cidr(name: str | None, label: str):
    assert subnet_label(name, "10.4.1.0/24") == label
