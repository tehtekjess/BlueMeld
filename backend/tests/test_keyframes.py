"""Play-mode keyframe compiler."""

from __future__ import annotations

import time
from collections.abc import Mapping, Sequence
from datetime import datetime, timedelta, timezone
from typing import Any, Unpack

import pytest
from sqlalchemy.orm import Session

from bluemeld.environment.map_context import map_context
from bluemeld.environment.systems import resolve_system
from bluemeld.reports.keyframes import (
    UNKNOWN_DEST,
    UNKNOWN_ORIGIN,
    Item,
    KeyframeOptions,
    compile_keyframes,
    default_cluster_window,
    group_steps,
)
from bluemeld.ttp.assemble import kind_for


def ck(
    db: Session, ws: str, tl: Sequence[Item], scope: Mapping[str, str | None], **kw: Unpack[KeyframeOptions]
) -> dict[str, Any]:
    return compile_keyframes(map_context(db, ws), tl, scope, **kw)


@pytest.fixture
def nodes(demo, db):
    ws = demo["ws"]["blue-2"].id  # blue-2 has the environment but no events
    n = {
        "c2": resolve_system(db, ws, "ip", "203.0.113.200"),
        "grey": resolve_system(db, ws, "ip", "198.51.100.200"),
        "wks": resolve_system(db, ws, "host", "WKS-FIN-07"),
        "fs": resolve_system(db, ws, "host", "FS-01"),
        "dc": resolve_system(db, ws, "host", "DC-01"),
    }
    n["c2"].band = "red"
    db.commit()
    return ws, {k: v.id for k, v in n.items()}


def ev(
    i: int, t: str | None, kind: str, f: str | None = None, to: str | None = None, precision: str = "second"
) -> dict[str, Any]:
    return {
        "id": f"evt_{i:04d}",
        "occurred_at": t,
        "precision": precision if t else "unknown",
        "kind": kind,
        "source_system_id": f,
        "target_system_id": to,
        "description_analyst": f"analyst {i}",
        "description_management": f"management {i}",
        "technique": {"id": "T1105", "name": "Ingress Tool Transfer", "gloss": "Downloading attack tools"},
        "principal": None,
        "evidence_ids": [],
        "created_at": f"2026-01-01T00:00:{i % 60:02d}Z",
    }


def at(minutes: float) -> str:
    """The test timeline's time, `minutes` after 12:00 on 21 September 2026 (UTC)."""
    return (
        (datetime(2026, 9, 21, 12, 0, tzinfo=timezone.utc) + timedelta(minutes=minutes))
        .isoformat()
        .replace("+00:00", "Z")
    )


def test_ordering_grouping_unknown_last(db, nodes):
    ws, n = nodes
    tl = [
        ev(1, None, "discovery", to=n["wks"]),
        ev(2, at(60), "connection", n["wks"], n["c2"]),
        ev(3, "2026-09-21T00:00:00Z", "execution", to=n["wks"], precision="day"),
        ev(4, at(60), "connection", n["wks"], n["grey"]),
        ev(5, at(0), "connection", n["c2"], n["wks"], precision="hour"),
    ]
    kf = ck(db, ws, tl, {"kind": "investigation", "id": "x"})
    order = [s["events"] for s in kf["steps"]]
    assert order == [["evt_0003"], ["evt_0005"], ["evt_0002", "evt_0004"], ["evt_0001"]]
    same = kf["steps"][2]
    assert len(same["animations"]) == 2  # same timestamp: one step, parallel animations
    last = kf["steps"][-1]
    assert last["t"] is None and last["elapsed_s"] is None and last["card"]["time_unknown"] is True
    assert kf["steps"][1]["elapsed_s"] == 12 * 3600
    assert kf["cluster_window_s"] == 0


def test_cluster_thresholds():
    assert default_cluster_window(59) == 0
    assert default_cluster_window(60) == 300
    assert default_cluster_window(10, configured=120) == 120
    assert default_cluster_window(501, configured=0) == 300  # forced above 500
    evs = [ev(i, at(i), "other") for i in range(10)]
    assert len(group_steps(evs, 0)) == 10
    assert [len(s) for s in group_steps(evs, 300)] == [6, 4]


def test_first_contact_and_node_states(db, nodes):
    ws, n = nodes
    tl = [
        ev(1, at(0), "movement", n["wks"], n["fs"]),  # blue→blue first; not first contact
        ev(2, at(5), "connection", n["c2"], n["wks"]),  # red→blue: first contact
        ev(3, at(6), "connection", n["grey"], n["dc"]),  # later inbound
        ev(4, at(10), "execution", to=n["dc"]),
        ev(5, at(20), "containment", to=n["dc"]),
        ev(6, at(30), "execution", to=n["dc"]),  # it ran again after: compromised again
    ]
    kf = ck(db, ws, tl, {"kind": "investigation", "id": "x"})
    assert kf["first_contact_step"] == 2
    styles = [s["animations"][0]["style"] for s in kf["steps"]]
    assert styles[:3] == ["lateral", "first_contact", "inbound"]
    st = [s["node_states"] for s in kf["steps"]]
    assert st[0][n["fs"]] == "compromised" and st[0][n["wks"]] == "touched"
    assert st[2][n["dc"]] == "touched"
    assert st[3][n["dc"]] == "compromised"
    assert st[4][n["dc"]] == "contained" and st[5][n["dc"]] == "compromised"
    assert kf["steps"][3]["animations"][0]["type"] == "pulse"
    assert set(kf["steps"][1]["camera"]["fit"]) == {n["c2"], n["wks"], n["fs"]}


def test_an_event_of_unknown_time_does_not_end_containment(db, nodes):
    """It plays last, as every event of unknown time does, but nobody knows it happened last."""
    ws, n = nodes
    tl = [ev(1, at(0), "containment", to=n["dc"]), ev(2, None, "execution", to=n["dc"])]

    steps = ck(db, ws, tl, {"kind": "investigation", "id": "x"})["steps"]

    assert [s["node_states"][n["dc"]] for s in steps] == ["contained", "contained"]


def test_a_response_action_a_report_cites_compromises_nothing(db, nodes):
    """The report's tactic says what the actor did, not what the responders did about it."""
    ws, n = nodes
    contained = ev(1, at(0), "containment", to=n["dc"])
    lockout = {**ev(2, at(5), "containment", to=n["dc"]), "contained_system_ids": [], "tactic": "credential-access"}

    steps = ck(db, ws, [contained, lockout], {"kind": "investigation", "id": "x"})["steps"]

    assert [s["node_states"][n["dc"]] for s in steps] == ["contained", "contained"]


def test_unknown_origin_placeholder(db, nodes):
    ws, n = nodes
    kf = ck(db, ws, [ev(1, at(0), "connection", None, n["wks"])], {"kind": "investigation", "id": "x"})
    anim = kf["steps"][0]["animations"][0]
    assert anim["from"] == UNKNOWN_ORIGIN and anim["style"] == "first_contact"
    assert any(x["id"] == UNKNOWN_ORIGIN and x["band"] == "grey" for x in kf["nodes"])


def test_determinism(db, nodes):
    ws, n = nodes
    tl = [ev(i, at(i), "connection", n["wks"], n["c2"]) for i in range(20)]
    a = ck(db, ws, tl, {"kind": "investigation", "id": "x"}, tlp="AMBER")
    b = ck(db, ws, tl, {"kind": "investigation", "id": "x"}, tlp="AMBER")
    a.pop("generated_at")
    b.pop("generated_at")
    assert a == b
    assert all(0 <= x["x"] <= 1 and 0 <= x["y"] <= 1 for x in a["nodes"])


def test_management_audience_hides_analyst_text(db, nodes):
    ws, n = nodes
    tl = [ev(1, at(0), "connection", n["wks"], n["c2"])]
    mgmt = ck(db, ws, tl, {"kind": "investigation", "id": "x"})
    team = ck(db, ws, tl, {"kind": "investigation", "id": "x"}, audience="team")
    assert "analyst_text" not in mgmt["steps"][0]["card"] and team["steps"][0]["card"]["analyst_text"] == "analyst 1"
    assert mgmt["steps"][0]["card"]["management_text"] == "management 1"


def test_500_events_compile_fast(db, nodes):
    ws, n = nodes
    ids = list(n.values())
    tl = [ev(i, at(i * 0.5), "connection", ids[i % 5], ids[(i + 1) % 5]) for i in range(500)]
    start = time.perf_counter()
    kf = ck(db, ws, tl, {"kind": "workspace", "id": ws})
    assert time.perf_counter() - start < 5
    assert kf["cluster_window_s"] == 300 and len(kf["steps"]) < 500
    assert sum(len(s["events"]) for s in kf["steps"]) == 500


def _last_states(db: Session, ws: str, items: Sequence[Item]) -> Any:
    return ck(db, ws, items, {"kind": "investigation", "id": "x"})["steps"][-1]["node_states"]


def test_a_persistence_event_compromises_where_it_lands(db, nodes):
    ws, n = nodes

    states = _last_states(db, ws, [ev(1, at(0), "persistence", to=n["dc"])])

    assert states[n["dc"]] == "compromised"


def test_a_credential_theft_on_one_machine_pulses_it_and_compromises_it(db, nodes):
    ws, n = nodes

    step = ck(db, ws, [ev(1, at(0), "credential", to=n["wks"])], {"kind": "investigation", "id": "x"})["steps"][0]

    assert [(a["type"], a["style"]) for a in step["animations"]] == [("pulse", "credential")]
    assert step["node_states"][n["wks"]] == "compromised"
    assert step["card"]["title"].startswith("Credential access on ")


def test_a_credential_theft_between_two_machines_is_a_line_that_compromises_neither(db, nodes):
    ws, n = nodes

    step = ck(db, ws, [ev(1, at(0), "credential", n["wks"], n["dc"])], {"kind": "investigation", "id": "x"})["steps"][0]

    assert [a["type"] for a in step["animations"]] == ["edge"]
    assert (step["node_states"][n["wks"]], step["node_states"][n["dc"]]) == ("touched", "touched")


@pytest.mark.parametrize(
    ("tactic", "attack_id", "kind"),
    [
        ("credential-access", "T1558.003", "credential"),
        ("lateral-movement", "T1021.002", "movement"),
        ("initial-access", "T1078", "delivery"),
        ("reconnaissance", "T1566.001", "delivery"),
        (None, None, "other"),
    ],
)
def test_a_report_that_cites_no_events_is_drawn_as_its_tactic(tactic, attack_id, kind):
    assert kind_for(tactic, attack_id) == kind


def test_a_compromising_tactic_compromises_a_blue_target(db, nodes):
    ws, n = nodes

    states = _last_states(db, ws, [{**ev(1, at(0), "other", to=n["dc"]), "tactic": "credential-access"}])

    assert states[n["dc"]] == "compromised"


def test_a_step_card_falls_back_to_the_analyst_description(db, nodes):
    ws, n = nodes

    kf = ck(
        db,
        ws,
        [{**ev(1, at(0), "other", to=n["dc"]), "description_management": None}],
        {"kind": "investigation", "id": "x"},
    )

    assert kf["steps"][0]["card"]["management_text"] == "analyst 1"


@pytest.mark.unit
def test_a_replays_subnets_carry_their_band_and_the_old_flag():
    ctx = {
        "nodes": [],
        "edges": [],
        "canonical": {},
        "subnets": [
            {"id": "sub_c2", "name": "C2", "cidr": "203.0.113.0/24", "band": "red", "is_blue": False},
            {"id": "sub_partner", "name": "Partner", "cidr": "172.16.5.0/24", "band": "grey", "is_blue": False},
            {"id": "sub_dmz", "name": "DMZ", "cidr": "10.1.0.0/24", "band": "blue", "is_blue": True},
        ],
    }

    kf = compile_keyframes(ctx, [], {"kind": "workspace", "id": "x"})

    assert [(s["name"], s["band"], s["is_blue"]) for s in kf["subnets"]] == [
        ("C2", "red", False),
        ("Partner", "grey", False),
        ("DMZ", "blue", True),
    ]


@pytest.mark.unit
def test_unknown_ends_sit_in_the_middle_of_grey_space_at_the_top_and_bottom_of_the_world():
    bands = [("red", 0, 496), ("grey", 496, 1296), ("blue", 1296, 4000)]
    world = {"width": 4000, "height": 2500, "bands": [{"band": b, "x0": x0, "x1": x1} for b, x0, x1 in bands]}
    ctx = {"nodes": [{"id": "sys_wks", "label": "WKS", "band": "blue", "x": 0.9, "y": 0.5}], "world": world}
    timeline = [ev(1, at(0), "connection", to="sys_wks"), ev(2, at(1), "exfil", "sys_wks")]

    kf = compile_keyframes(ctx, timeline, {"kind": "workspace", "id": "x"})

    placed = {n["id"]: (n["x"] * 4000, n["y"] * 2500) for n in kf["nodes"]}
    assert kf["world"] == world
    assert placed[UNKNOWN_ORIGIN] == pytest.approx((896, 30), abs=1)
    assert placed[UNKNOWN_DEST] == pytest.approx((896, 2470), abs=1)


@pytest.mark.unit
@pytest.mark.parametrize("band", ["blue", "red"], ids=["a crop inside blue space", "a crop inside a wide red column"])
def test_unknown_ends_sit_in_the_middle_of_a_replays_crop_that_has_no_grey_space(band):
    world = {"width": 1600, "height": 1000, "bands": [{"band": band, "x0": 0, "x1": 1600}]}
    ctx = {"nodes": [{"id": "sys_wks", "label": "WKS", "band": band, "x": 0.2, "y": 0.5}], "world": world}
    timeline = [ev(1, at(0), "connection", to="sys_wks"), ev(2, at(1), "exfil", "sys_wks")]

    kf = compile_keyframes(ctx, timeline, {"kind": "ttp_report", "id": "x"})

    placed = {n["id"]: (n["x"] * 1600, n["y"] * 1000) for n in kf["nodes"]}
    assert placed[UNKNOWN_ORIGIN] == pytest.approx((800, 30), abs=1)
    assert placed[UNKNOWN_DEST] == pytest.approx((800, 970), abs=1)


@pytest.mark.unit
def test_a_replay_compiled_without_a_world_is_drawn_in_the_smallest():
    kf = compile_keyframes({"nodes": []}, [], {"kind": "workspace", "id": "x"})

    assert (kf["world"]["width"], kf["world"]["height"]) == (1600, 1000)
