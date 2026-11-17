"""Arranging the network map (SPEC 8, Network map; 6.1): saving where people put systems (one, a
selection, or a whole subnet tile in one request, as shares of the world from 0 to 1), each kept in
its own band's column as the world grows, putting one subnet's systems back in the automatic layout
(any member), and resetting the whole map (a lead only)."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from sqlalchemy import event, insert
from sqlalchemy.orm import Session

from bluemeld import realtime
from bluemeld.db import engine
from bluemeld.environment.models import EnvSubnet, System, SystemPosition

from small_org import SmallOrg

WHOLE_MAP_REFUSED = "Only a lead can reset the whole map"
MAX_POSITIONS = 5000
ID_MAX_CHARS = 40  # a system's or a subnet's id
# The bodies of a reset that names no subnet: the whole map's (SPEC 6.4).
WHOLE_MAP_BODIES = [
    pytest.param(None, id="no body"),
    pytest.param({}, id="an empty body"),
    pytest.param({"subnet_id": None}, id="no subnet"),
]


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, dict[str, Any]]]:
    """Every live message the bus broadcasts during the test: (topic, payload)."""
    out: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(realtime.bus, "broadcast", lambda topic, payload: out.append((topic, dict(payload))))
    return out


@pytest.fixture
def hunter(org) -> Any:
    """An investigator (not a lead) of the organization's team."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


def _subnet(org: SmallOrg, cidr: str, name: str) -> str:
    body = {"cidr": cidr, "name": name, "band": "blue"}
    return str(org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/environment/subnets", json=body)["id"])


def _system(org: SmallOrg, label: str, subnet_id: str | None = None, **fields: str) -> str:
    body: dict[str, Any] = {"label": label, "subnet_id": subnet_id, **fields}
    return str(org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json=body)["id"])


def _put(client: Any, org: SmallOrg, positions: list[dict[str, Any]]) -> Any:
    return client.put(f"/v1/workspaces/{org.ws_id}/map/positions", json={"positions": positions})


def _placed(org: SmallOrg) -> dict[str, tuple[float, float]]:
    return {n["id"]: (n["x"], n["y"]) for n in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["nodes"]}


def _map(org: SmallOrg) -> Any:
    return org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")


def _column(body: Any, band: str) -> tuple[float, float]:
    """A band's column in the map's world, in world units."""
    return next((b["x0"], b["x1"]) for b in body["world"]["bands"] if b["band"] == band)


def _drawn_in(body: Any, system_id: str) -> str:
    """The band whose column the system is drawn in."""
    x = next(n["x"] for n in body["nodes"] if n["id"] == system_id) * body["world"]["width"]
    return str(next(b["band"] for b in body["world"]["bands"] if b["x0"] <= x <= b["x1"]))


def _share_of_column(body: Any, system_id: str, band: str) -> float:
    x0, x1 = _column(body, band)
    x: float = next(n["x"] for n in body["nodes"] if n["id"] == system_id) * body["world"]["width"]
    return (x - x0) / (x1 - x0)


def _reset(client: Any, org: SmallOrg, body: dict[str, Any] | None = None) -> Any:
    return client.post(f"/v1/workspaces/{org.ws_id}/map/reset-positions", json=body)


@pytest.fixture
def two_subnets(org) -> dict[str, Any]:
    """Two systems in a Servers subnet and one in a Users subnet, each dragged somewhere by hand; and
    the map's positions in the automatic layout (`automatic`) and once arranged (`arranged`)."""
    servers, users = _subnet(org, "10.20.0.0/24", "Servers"), _subnet(org, "10.30.0.0/24", "Users")
    ids = {
        "dc": _system(org, "DC-1", servers),
        "fs": _system(org, "FS-1", servers),
        "wks": _system(org, "WKS-1", users),
    }
    automatic = _placed(org)
    moved = {"dc": (0.91, 0.12), "fs": (0.93, 0.14), "wks": (0.71, 0.81)}  # in blue space
    _put(org.lead, org, [{"system_id": ids[k], "x": x, "y": y} for k, (x, y) in moved.items()])
    return {
        "servers": servers,
        "users": users,
        "ids": ids,
        "moved": moved,
        "automatic": automatic,
        "arranged": _placed(org),
    }


# ---- saving positions ---------------------------------------------------------------------------


def test_a_whole_tile_is_saved_in_one_request(org):
    servers = _subnet(org, "10.20.0.0/24", "Servers")
    ids = [_system(org, f"SRV-{i}", servers) for i in range(3)]
    # In blue space, where the subnet's systems are.
    tile = [{"system_id": sid, "x": x, "y": 0.25} for sid, x in zip(ids, (0.8, 0.81, 0.82))]

    r = _put(org.lead, org, tile)

    assert r.status_code == 200
    placed = _placed(org)
    assert [placed[sid] for sid in ids] == [(0.8, 0.25), (0.81, 0.25), (0.82, 0.25)]


def test_an_investigator_may_arrange_the_map(org, hunter):
    sid = _system(org, "WKS-1", band="grey")

    _put(hunter, org, [{"system_id": sid, "x": 0.4, "y": 0.6}])

    assert _placed(org)[sid] == (0.4, 0.6)


def test_a_system_of_another_workspace_is_skipped(org):
    other_ws = org.workspace("Blue team 2")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": other_ws}])
    theirs = lead2.ok("post", f"/v1/workspaces/{other_ws}/systems", json={"label": "THEIRS"})["id"]
    ours = _system(org, "OURS", band="grey")

    r = _put(org.lead, org, [{"system_id": theirs, "x": 0.1, "y": 0.1}, {"system_id": ours, "x": 0.45, "y": 0.3}])

    assert r.status_code == 200
    assert _placed(org)[ours] == (0.45, 0.3)
    assert lead2.ok("get", f"/v1/workspaces/{other_ws}/map")["nodes"][0]["x"] != 0.1


@pytest.mark.parametrize(
    ("band", "corner", "kept"),
    [
        ("red", (0, 0), (0, 0)),
        ("grey", (0, 0), ((496 + 18) / 1600, 0)),
        ("grey", (1, 1), ((1040 - 18) / 1600, 1)),
        ("blue", (1, 1), (1, 1)),
    ],
    ids=["red, top left", "grey, top left: in grey space", "grey, bottom right: in grey space", "blue, bottom right"],
)
def test_a_position_at_the_edge_of_the_world_is_saved_inside_its_systems_column(org, band, corner, kept):
    """The world's edges are positions like any other: a system whose column reaches the edge is kept
    on it, and one whose column does not is kept at its column's edge, a badge's radius in."""
    sid = _system(org, "WKS-1", band=band)

    r = _put(org.lead, org, [{"system_id": sid, "x": corner[0], "y": corner[1]}])

    assert (r.status_code, _placed(org)[sid]) == (200, kept)


@pytest.mark.parametrize(
    ("field", "value", "sentence"),
    [
        ("x", -0.01, 'The field "positions[0].x" must be 0.0 or more'),
        ("x", 1.01, 'The field "positions[0].x" must be 1.0 or less'),
        ("y", 1.5, 'The field "positions[0].y" must be 1.0 or less'),
        ("x", "0.5", 'The field "positions[0].x" must be a number'),
        ("x", True, 'The field "positions[0].x" must be a number'),
        ("y", None, 'The field "positions[0].y" must be a number'),
    ],
)
def test_a_position_outside_the_world_or_not_a_number_is_refused(org, field, value, sentence):
    sid = _system(org, "WKS-1")

    r = _put(org.lead, org, [{"system_id": sid, "x": 0.5, "y": 0.5, field: value}])

    assert r.status_code == 422
    assert [e["msg"] for e in r.json()["detail"]] == [sentence]


@pytest.mark.regression
@pytest.mark.parametrize("literal", ["NaN", "Infinity", "-Infinity"])
def test_a_position_that_is_no_finite_number_is_refused_naming_the_field(org, literal):
    """Regression: the refusal of a NaN or infinity (which the API's JSON parser reads) could not be
    written as JSON, so the 422 said only that a value could not be read, not which one."""
    sid = _system(org, "WKS-1")
    body = f'{{"positions": [{{"system_id": "{sid}", "x": {literal}, "y": 0.5}}]}}'

    r = org.lead.put(
        f"/v1/workspaces/{org.ws_id}/map/positions", content=body, headers={"content-type": "application/json"}
    )

    assert r.status_code == 422
    assert [e["msg"] for e in r.json()["detail"]] == ['The field "positions[0].x" must be a finite number']


@pytest.mark.parametrize("system_id", ["", None], ids=["empty", "missing"])
def test_a_position_needs_its_system(org, system_id):
    r = _put(org.lead, org, [{"system_id": system_id, "x": 0.5, "y": 0.5}])

    assert r.status_code == 422
    assert r.json()["detail"][0]["loc"] == ["body", "positions", 0, "system_id"]


@pytest.mark.parametrize(
    ("length", "status"), [(ID_MAX_CHARS, 200), (ID_MAX_CHARS + 1, 422)], ids=["40 characters", "41 characters"]
)
def test_a_positions_system_id_has_at_most_40_characters(org, length, status):
    r = _put(org.lead, org, [{"system_id": "s" * length, "x": 0.5, "y": 0.5}])

    assert r.status_code == status


@pytest.mark.parametrize(("count", "status"), [(MAX_POSITIONS, 200), (MAX_POSITIONS + 1, 422)])
def test_one_save_takes_at_most_5000_positions(org, count, status):
    positions = [{"system_id": f"sys_none_{i}", "x": 0.5, "y": 0.5} for i in range(count)]

    r = _put(org.lead, org, positions)

    assert r.status_code == status


@pytest.mark.regression
def test_two_saves_of_a_new_position_at_the_same_moment_both_succeed(org):
    """Regression: two people placing a system no one had placed yet, at the same moment: both requests
    found no position and inserted one, and the database refused the later with 409."""
    sid = _system(org, "WKS-1", band="grey")

    def theirs_first(_conn: Any, _cursor: Any, statement: str, *_: Any) -> None:
        if statement.startswith("INSERT INTO system_positions") and not placed_by_them:
            placed_by_them.append(sid)  # once: the other request's own insert passes through here too
            with engine().begin() as other:
                other.execute(insert(SystemPosition).values(workspace_id=org.ws_id, system_id=sid, x=0.1, y=0.1))

    placed_by_them: list[str] = []
    event.listen(engine(), "before_cursor_execute", theirs_first)
    try:
        r = _put(org.lead, org, [{"system_id": sid, "x": 0.45, "y": 0.6}])
    finally:
        event.remove(engine(), "before_cursor_execute", theirs_first)

    assert (r.status_code, placed_by_them) == (200, [sid])
    assert _placed(org)[sid] == (0.45, 0.6)


@pytest.fixture
def position_writes() -> Iterator[list[str]]:
    """The system of each position row sent to the database to insert or update, in the order sent."""
    out: list[str] = []

    def record(_conn: Any, _cursor: Any, statement: str, _parameters: Any, context: Any, _many: bool) -> None:
        if statement.startswith("INSERT INTO system_positions"):
            out.extend(row["system_id"] for row in context.compiled_parameters)

    event.listen(engine(), "before_cursor_execute", record)
    yield out
    event.remove(engine(), "before_cursor_execute", record)


@pytest.mark.regression
def test_a_save_writes_its_positions_in_the_order_of_their_systems_whatever_order_they_came_in(org, position_writes):
    """Regression: positions went to the database in the order the map sent them, and PostgreSQL
    locks an upsert's rows in that order, so two members saving some of the same systems at once in
    opposite orders could deadlock, and one save was refused with 409 instead of both succeeding."""
    ids = sorted(_system(org, f"WKS-{i}", band="grey") for i in range(3))

    _put(org.lead, org, [{"system_id": sid, "x": 0.5, "y": 0.5} for sid in reversed(ids)])

    assert position_writes == ids


# ---- each system in its own space ---------------------------------------------------------------


def _grow_blue_space(org: SmallOrg, db: Session, count: int) -> None:
    """Add `count` blue systems in one subnet (straight into the database: hundreds through the API
    would take the test minutes)."""
    users = EnvSubnet(workspace_id=org.ws_id, cidr="10.40.0.0/16", name="Users", band="blue")
    db.add(users)
    db.flush()
    db.add_all(
        System(workspace_id=org.ws_id, label=f"WKS-{i:04d}", band="blue", subnet_id=users.id) for i in range(count)
    )
    db.commit()


@pytest.mark.regression
@pytest.mark.parametrize("band", ["red", "grey"])
def test_a_system_placed_in_red_or_grey_space_stays_there_when_blue_space_grows(org, db, band):
    """Regression: a placed position was a share of the whole world, which grows mostly in blue space,
    so a grey system placed in a small map was drawn in blue space once about 100 blue systems were
    added, and a red one in grey space once about 1,000 were."""
    sid = _system(org, "PLACED-1", band=band)
    x, y = _placed(org)[sid]
    _put(org.lead, org, [{"system_id": sid, "x": x, "y": y}])

    _grow_blue_space(org, db, 1000)

    assert _drawn_in(_map(org), sid) == band


def test_a_system_placed_in_another_bands_column_is_kept_in_its_own(org):
    sid = _system(org, "GREY-1", band="grey")

    _put(org.lead, org, [{"system_id": sid, "x": 0.95, "y": 0.5}])  # in blue space

    body = _map(org)
    assert _drawn_in(body, sid) == "grey"
    assert _share_of_column(body, sid, "grey") > 0.9  # at its column's edge nearest where it was put


@pytest.mark.parametrize(
    ("band", "x"),
    [
        ("red", 0.01),
        ("red", (496 - 18) / 1600),
        ("grey", (496 + 18) / 1600),
        ("grey", (1040 - 18) / 1600),
        ("blue", (1040 + 18) / 1600),
        ("blue", 0.99),
    ],
    ids=["red, at the world's edge", "red, by grey", "grey, by red", "grey, by blue", "blue, by grey", "blue, edge"],
)
def test_a_system_dragged_as_far_as_the_map_lets_it_go_is_kept_exactly_there(org, band, x):
    """The map lets a system's centre come within a badge's radius (18) of a neighbouring band's
    column, and 1% of the world's edges (canvasModel.ts DRAG); the server keeps it no further in."""
    sid = _system(org, "PLACED-1", band=band)

    _put(org.lead, org, [{"system_id": sid, "x": x, "y": 0.5}])

    assert _placed(org)[sid] == (x, 0.5)


def test_a_reclassified_system_moves_to_its_new_band_at_the_same_share_of_its_column(org):
    sid = _system(org, "GREY-1", band="grey")
    x0, x1 = _column(_map(org), "grey")
    _put(org.lead, org, [{"system_id": sid, "x": (x0 + (x1 - x0) / 4) / 1600, "y": 0.5}])

    org.lead.ok("patch", f"/v1/systems/{sid}", json={"band": "red"})

    body = _map(org)
    assert _drawn_in(body, sid) == "red"
    assert _share_of_column(body, sid, "red") == pytest.approx(0.25, abs=0.001)


# ---- resetting ----------------------------------------------------------------------------------


@pytest.mark.parametrize("body", WHOLE_MAP_BODIES)
def test_a_lead_resets_the_whole_map(org, two_subnets, body):
    r = _reset(org.lead, org, body)

    assert r.status_code == 200
    assert _placed(org) == two_subnets["automatic"]


@pytest.mark.parametrize("body", WHOLE_MAP_BODIES)
def test_an_investigator_may_not_reset_the_whole_map(org, hunter, two_subnets, body):
    r = _reset(hunter, org, body)

    assert (r.status_code, r.json()["detail"]) == (403, WHOLE_MAP_REFUSED)
    assert _placed(org) == two_subnets["arranged"]


@pytest.mark.regression
@pytest.mark.parametrize("key", ["subnetId", "subnet"])
def test_a_reset_naming_its_subnet_under_another_key_is_refused_not_taken_for_the_whole_map(org, two_subnets, key):
    """Regression: a reset ignored the keys it does not take, so a lead's `{"subnetId": …}` or
    `{"subnet": …}` forgot every position in the workspace instead of one subnet's, for good."""
    r = _reset(org.lead, org, {key: two_subnets["servers"]})

    assert r.status_code == 422
    assert [e["msg"] for e in r.json()["detail"]] == [f'The field "{key}" is not one this request takes']
    assert _placed(org) == two_subnets["arranged"]


@pytest.mark.parametrize(
    ("subnet_id", "sentence"),
    [
        ("", 'The field "subnet_id" must have at least 1 characters'),
        ("s" * (ID_MAX_CHARS + 1), 'The field "subnet_id" can have at most 40 characters'),
    ],
    ids=["empty", "41 characters"],
)
def test_a_reset_of_a_subnet_id_that_is_empty_or_too_long_is_refused(org, two_subnets, subnet_id, sentence):
    r = _reset(org.lead, org, {"subnet_id": subnet_id})

    assert r.status_code == 422
    assert [e["msg"] for e in r.json()["detail"]] == [sentence]
    assert _placed(org) == two_subnets["arranged"]


def test_any_member_puts_one_subnet_back_in_the_automatic_layout(org, hunter, two_subnets):
    ids, moved = two_subnets["ids"], two_subnets["moved"]

    r = _reset(hunter, org, {"subnet_id": two_subnets["servers"]})

    assert r.status_code == 200
    placed = _placed(org)
    assert placed[ids["dc"]] != moved["dc"] and placed[ids["fs"]] != moved["fs"]
    assert placed[ids["wks"]] == moved["wks"]  # another subnet keeps its arrangement


def test_resetting_a_subnet_forgets_positions_saved_for_systems_merged_into_it(org, two_subnets):
    servers, dc = two_subnets["servers"], two_subnets["ids"]["dc"]
    alias = _system(org, "DC-1-ALIAS")
    _put(org.lead, org, [{"system_id": alias, "x": 0.97, "y": 0.97}])
    org.lead.ok("post", f"/v1/systems/{dc}/merge", json={"system_ids": [alias]})

    _reset(org.lead, org, {"subnet_id": servers})

    assert _placed(org)[dc] not in {(0.97, 0.97), two_subnets["moved"]["dc"]}


@pytest.mark.regression
def test_resetting_a_subnet_forgets_the_guests_in_its_tile_that_have_no_subnet_of_their_own(org):
    """Regression: a VM with no subnet of its own sits in its host's tile, and a tile drag moves it,
    but Reset this subnet left it where it had been dragged."""
    servers = _subnet(org, "10.20.0.0/24", "Servers")
    host = _system(org, "HV-1", servers, band="blue")
    vm = _system(org, "HV-1-VM", band="blue", runs_on_id=host)
    _put(org.lead, org, [{"system_id": host, "x": 0.9, "y": 0.9}, {"system_id": vm, "x": 0.95, "y": 0.9}])

    _reset(org.lead, org, {"subnet_id": servers})

    assert _placed(org)[vm] != (0.95, 0.9)


@pytest.mark.parametrize("subnet_id", ["sub_none", "s" * ID_MAX_CHARS], ids=["unknown", "40 characters"])
def test_an_unknown_subnet_is_not_found(org, two_subnets, subnet_id):
    r = _reset(org.lead, org, {"subnet_id": subnet_id})

    assert (r.status_code, r.json()["detail"]) == (404, "The subnet was not found")


def test_another_workspaces_subnet_is_not_found(org, two_subnets):
    other_ws = org.workspace("Blue team 2")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": other_ws}])
    theirs = lead2.ok("post", f"/v1/workspaces/{other_ws}/environment/subnets", json={"cidr": "10.9.0.0/24"})["id"]

    r = _reset(org.lead, org, {"subnet_id": theirs})

    assert r.status_code == 404
    assert _placed(org)[two_subnets["ids"]["wks"]] == two_subnets["moved"]["wks"]


def _position_messages(sent: list[tuple[str, dict[str, Any]]]) -> list[tuple[str, dict[str, Any]]]:
    """The live messages among `sent` that say the map's positions changed."""
    return [m for m in sent if m[1]["type"] == "map_positions"]


def test_a_drag_reaches_everyone_live_naming_who_made_it(org, hunter, two_subnets, sent):
    _put(hunter, org, [{"system_id": two_subnets["ids"]["dc"], "x": 0.5, "y": 0.5}])

    who = hunter.me["user"]["id"]
    assert _position_messages(sent) == [(f"ws:{org.ws_id}", {"type": "map_positions", "by": who})]


def test_a_subnet_reset_reaches_everyone_live_naming_who_made_it(org, hunter, two_subnets, sent):
    _reset(hunter, org, {"subnet_id": two_subnets["users"]})

    who = hunter.me["user"]["id"]
    assert _position_messages(sent) == [(f"ws:{org.ws_id}", {"type": "map_positions", "by": who})]
