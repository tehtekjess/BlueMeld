"""The world a map is drawn in (SPEC 8, Network map; the replay player; the COP map; SPEC 4.15): the
live map, replays and the COP say how large their world is and where each band's column is, a dragged
system keeps its place in its band's column when the world grows, a version's replay shows only the
part of the team's world around its systems, and a replay or COP release stored before maps grew is
served in the smallest world, 1600×1000."""

from __future__ import annotations

from collections.abc import Callable, Iterator, Mapping, Sequence
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.environment.map_context import map_context
from bluemeld.environment.map_layout import MapLayout, World
from bluemeld.environment.map_world import cropped
from bluemeld.environment.models import System
from bluemeld.environment.systems import resolve_system
from bluemeld.reports.keyframes import version_keyframes

from api_samples import discover
from map_layout_kit import SMALLEST_WORLD, STORED, Stored

GROWTH = 40  # systems added to one subnet: more than the smallest world's blue column holds


def _map(c: Any, ws: str) -> Any:
    return c.ok("get", f"/v1/workspaces/{ws}/map")


def _grow(c: Any, ws: str) -> None:
    """Add GROWTH systems to the workspace's Servers subnet."""
    servers = next(s["id"] for s in _map(c, ws)["subnets"] if s["name"] == "Servers")
    for i in range(GROWTH):
        c.ok("post", f"/v1/workspaces/{ws}/systems", json={"label": f"SRV-GROW-{i:02d}", "subnet_id": servers})


def _maps(doc: Any) -> Iterator[dict[str, Any]]:
    """Every map in a served document (a level with `nodes`), at any depth."""
    if isinstance(doc, dict):
        if isinstance(doc.get("nodes"), list):
            yield doc
        for value in doc.values():
            yield from _maps(value)
    elif isinstance(doc, list):
        for item in doc:
            yield from _maps(item)


def _without_world(doc: Any) -> Any:
    """The document as it was stored before maps grew: no `world` anywhere."""
    if isinstance(doc, dict):
        return {k: _without_world(v) for k, v in doc.items() if k != "world"}
    if isinstance(doc, list):
        return [_without_world(item) for item in doc]
    return doc


def test_the_map_says_what_world_its_positions_are_fractions_of(demo, client_for):
    ws = demo["ws"]["blue-1"].id

    body = _map(client_for("lee"), ws)

    assert body["world"] == SMALLEST_WORLD  # the demo's network fits the smallest world
    assert all(0 < n["x"] < 1 and 0 < n["y"] < 1 for n in body["nodes"])


def _share_of_blue_column(body: Any, system_id: str) -> float:
    x0, x1 = next((float(b["x0"]), float(b["x1"])) for b in body["world"]["bands"] if b["band"] == "blue")
    x: float = next(n["x"] for n in body["nodes"] if n["id"] == system_id) * body["world"]["width"]
    return (x - x0) / (x1 - x0)


def test_a_dragged_system_keeps_its_place_in_its_bands_column_when_the_world_grows(demo, client_for):
    lee, ws = client_for("lee"), demo["ws"]["blue-1"].id
    dc = next(n["id"] for n in _map(lee, ws)["nodes"] if n["label"] == "DC-01")
    lee.ok("put", f"/v1/workspaces/{ws}/map/positions", json={"positions": [{"system_id": dc, "x": 0.9, "y": 0.1}]})
    before = _share_of_blue_column(_map(lee, ws), dc)

    _grow(lee, ws)

    body = _map(lee, ws)
    assert body["world"]["width"] > SMALLEST_WORLD["width"] and body["world"]["height"] > SMALLEST_WORLD["height"]
    assert _share_of_blue_column(body, dc) == pytest.approx(before, abs=1e-4)
    assert next(n["y"] for n in body["nodes"] if n["id"] == dc) == 0.1


def test_a_workspace_replay_is_drawn_in_its_maps_world(demo, client_for):
    lee, ws = client_for("lee"), demo["ws"]["blue-1"].id
    _grow(lee, ws)

    replay = lee.ok("get", f"/v1/replay?scope=workspace&workspace_id={ws}")

    assert replay["world"] == _map(lee, ws)["world"] != SMALLEST_WORLD


def test_the_cop_map_says_what_world_it_is_drawn_in(demo, client_for):
    body = client_for("ian").ok("get", "/v1/cop/map")

    assert [b["band"] for b in body["world"]["bands"]] == ["red", "grey", "blue"]
    assert body["world"]["width"] >= SMALLEST_WORLD["width"] and body["world"]["height"] >= SMALLEST_WORLD["height"]


@pytest.fixture
def ids(demo, client_for) -> dict[str, str]:
    return discover({who: client_for(who) for who in ("lee", "ian")})


@pytest.mark.parametrize("stored", STORED, ids=lambda s: s.path)
def test_a_document_stored_before_maps_grew_is_served_in_the_smallest_world(
    db, client_for: Callable[[str], Any], ids, stored: Stored
):
    row = db.scalars(select(stored.model).where(stored.model.id == ids[stored.key])).one()
    setattr(row, stored.attr, _without_world(getattr(row, stored.attr)))
    db.commit()

    body = client_for(stored.who).ok("get", stored.path.format(id=ids[stored.key]))

    maps = list(_maps(body))
    assert maps, "the demo document has a map"
    assert all(m["world"] == SMALLEST_WORLD for m in maps)


# ---- a replay that shows only some of the team's systems ----------------------------------------

GROWN: World = {
    "width": 8100,
    "height": 5100,
    "bands": [
        {"band": "red", "x0": 0, "x1": 496},
        {"band": "grey", "x0": 496, "x1": 1040},
        {"band": "blue", "x0": 1040, "x1": 8100},
    ],
}


def _shares(points: dict[str, tuple[float, float]], world: World) -> dict[str, tuple[float, float]]:
    """Points in world units as shares of `world`."""
    return {k: (x / world["width"], y / world["height"]) for k, (x, y) in points.items()}


def _in_units(layout: MapLayout) -> dict[str, tuple[int, int]]:
    """A layout's positions in its world's units, to the unit."""
    w, h = layout.world["width"], layout.world["height"]
    return {k: (round(x * w), round(y * h)) for k, (x, y) in layout.positions.items()}


@pytest.mark.unit
def test_a_replay_of_a_few_systems_is_cropped_to_the_smallest_world_around_them():
    crop = cropped(GROWN, _shares({"wks": (4000, 2500), "dc": (4100, 2600)}, GROWN))

    assert crop.world == {"width": 1600, "height": 1000, "bands": [{"band": "blue", "x0": 0, "x1": 1600}]}
    assert _in_units(crop) == {"wks": (750, 450), "dc": (850, 550)}


@pytest.mark.unit
def test_a_replays_crop_holds_its_systems_with_a_cells_margin_and_clips_the_band_columns():
    crop = cropped(GROWN, _shares({"partner": (700, 200), "dc": (5000, 3000)}, GROWN))

    assert crop.world == {
        "width": 4460,
        "height": 2960,
        "bands": [{"band": "grey", "x0": 0, "x1": 420}, {"band": "blue", "x0": 420, "x1": 4460}],
    }
    assert _in_units(crop) == {"partner": (80, 80), "dc": (4380, 2880)}


@pytest.mark.unit
def test_a_replays_crop_never_goes_past_the_teams_world():
    crop = cropped(GROWN, _shares({"c2": (100, 100)}, GROWN))

    assert (crop.world["width"], crop.world["height"]) == (1600, 1000)
    assert [b["band"] for b in crop.world["bands"]] == ["red", "grey", "blue"]  # the top left corner
    assert _in_units(crop) == {"c2": (100, 100)}


@pytest.mark.unit
def test_a_replay_in_the_smallest_world_keeps_all_of_it():
    positions = {"wks": (0.7, 0.4), "c2": (0.1, 0.2)}

    crop = cropped(SMALLEST_WORLD, positions)

    assert (crop.world, crop.positions) == (SMALLEST_WORLD, positions)


def _world_points(nodes: Sequence[Mapping[str, Any]], world: World) -> dict[str, tuple[float, float]]:
    return {n["id"]: (n["x"] * world["width"], n["y"] * world["height"]) for n in nodes}


def test_a_versions_replay_shows_only_the_part_of_the_teams_map_around_its_systems(demo, db: Session):
    """SPEC 4.15: nothing else of the team's map reaches Management, its size included; the replay keeps
    the team's arrangement of the systems it shows."""
    ws = demo["ws"]["blue-2"].id
    db.add_all(System(workspace_id=ws, label=f"WKS-GROW-{i:03d}", band="blue") for i in range(300))
    db.commit()
    wks, dc = resolve_system(db, ws, "host", "WKS-FIN-07").id, resolve_system(db, ws, "host", "DC-01").id
    team = map_context(db, ws)
    timeline: list[dict[str, Any]] = [
        {
            "id": "evt_1",
            "occurred_at": "2026-09-21T12:00:00Z",
            "precision": "second",
            "kind": "connection",
            "source_system_id": wks,
            "target_system_id": dc,
            "description_analyst": "Logon from the workstation",
            "description_management": "The attacker reached the domain controller",
            "technique": None,
            "principal": None,
            "evidence_ids": [],
            "created_at": "2026-09-21T12:05:00Z",
        }
    ]

    replay = version_keyframes(db, ws, timeline, {"kind": "ttp_report", "id": "ttp_x"})

    assert replay["world"]["width"] < team["world"]["width"] and replay["world"]["height"] <= team["world"]["height"]
    ours, theirs = _world_points(replay["nodes"], replay["world"]), _world_points(team["nodes"], team["world"])
    assert (ours[dc][0] - ours[wks][0], ours[dc][1] - ours[wks][1]) == pytest.approx(
        (theirs[dc][0] - theirs[wks][0], theirs[dc][1] - theirs[wks][1]), abs=2
    )
