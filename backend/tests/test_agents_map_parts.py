"""Map agent on a diagram with more hosts than one answer holds: an outline first, then a few
areas at a time, read at the same time (map_parts.py). The Messages API is faked at the HTTP layer by a model
that gives each prompt its answer, whatever order the prompts come in."""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping
from typing import Any

import pytest

from bluemeld.agents.map_agent import (
    BETWEEN_PROMPT,
    LINKS_PROMPT,
    LINKS_SCHEMA,
    NODES_PROMPT,
    OUTSIDE_HOSTS_PROMPT,
    OUTSIDE_PROMPT,
    PART_HOSTS_PROMPT,
    PART_HOSTS_SCHEMA,
    PART_LINKS_PROMPT,
    PART_PROMPT,
    PART_SCHEMA,
    PARTS_AT_ONCE,
    TOO_BIG_ERROR,
)
from bluemeld.agents.map_parts import OUTLINE_PROMPT, OUTLINE_SCHEMA

from agents_testkit import PDF, PNG, FakeClaude, Team, b64, cloud_team, upload_diagram
from conftest import run_jobs

NO_LINKS = json.dumps({"links": []})
CUT_OFF = '{"hosts": [{"hostname": "F1-WS'  # an answer that ran out of room
FLOOR = {n: f"Floor {n} (10.30.{n}.0/24)" for n in (1, 2, 3)}


def _area(n: int, hosts: int = 60) -> dict[str, Any]:
    return {"name": f"Floor {n}", "cidr": f"10.30.{n}.0/24", "hosts": hosts}


def _outline(*areas: dict[str, Any], outside: int = 0) -> str:
    return json.dumps({"areas": list(areas), "hosts_outside": outside})


# Three floors of 60 hosts: more than one answer holds, and each a part of its own.
BIG = _outline(_area(1), _area(2), _area(3))


def _host(hostname: str, ip: str = "", subnet: str = "") -> dict[str, str]:
    return {"hostname": hostname, "ip": ip, "role": "", "subnet": subnet, "device": ""}


def _part(*hosts: dict[str, str], links: tuple[tuple[str, str], ...] = ()) -> str:
    return json.dumps({"hosts": list(hosts), "links": [{"from": a, "to": b} for a, b in links]})


def _part_prompt(n: int, of: int, areas: str) -> str:
    return PART_PROMPT.format(part=n, parts=of, areas=areas)


def _hosts_prompt(n: int, of: int, areas: str) -> str:
    return PART_HOSTS_PROMPT.format(part=n, parts=of, areas=areas)


def _hosts(*hosts: dict[str, str]) -> str:
    return json.dumps({"hosts": list(hosts)})


def _links_of(*names: str) -> str:
    return PART_LINKS_PROMPT.format(names=", ".join(names))


def _between(*names: str) -> str:
    return BETWEEN_PROMPT.format(names=", ".join(names))


# The prompts for reading the three floors, and their answers: one host each, no links.
FLOOR_PARTS = {
    OUTLINE_PROMPT: BIG,
    _part_prompt(1, 3, FLOOR[1]): _part(_host("F1-SW")),
    _part_prompt(2, 3, FLOOR[2]): _part(_host("F2-SW")),
    _part_prompt(3, 3, FLOOR[3]): _part(_host("F3-SW")),
    _between("F1-SW", "F2-SW", "F3-SW"): NO_LINKS,
}


def _model(answers: Mapping[str, str]) -> Callable[[dict[str, Any]], tuple[str, str]]:
    """A model that gives each prompt its answer (`CUT_OFF` running out of room)."""

    def read(body: dict[str, Any]) -> tuple[str, str]:
        answer = answers[body["messages"][0]["content"][-1]["text"]]
        return answer, "max_tokens" if answer == CUT_OFF else "end_turn"

    return read


@pytest.fixture
def team(app, db, monkeypatch):
    return cloud_team(app, db, monkeypatch)


@pytest.fixture
def claude(monkeypatch):
    return FakeClaude.install(monkeypatch)


def _build(
    team: Team, claude: FakeClaude, answers: Mapping[str, str], data: bytes = PNG, mime: str = "image/png"
) -> Any:
    """Upload a diagram, have the map agent read it with a model giving these answers, and return the upload."""
    claude.read_with(_model(answers))
    upload_id = upload_diagram(team.lead, team.ws_id, data, mime)
    team.lead.ok("post", f"/v1/environment/uploads/{upload_id}/build-map")
    run_jobs()
    return team.lead.ok("get", f"/v1/environment/uploads/{upload_id}")


def _prompts(claude: FakeClaude) -> list[str]:
    return [b["messages"][0]["content"][-1]["text"] for b in claude.bodies]


# ---- reading in parts -----------------------------------------------------------------------


def test_diagram_with_more_hosts_than_one_answer_holds_is_read_a_few_areas_at_a_time(team, claude):
    _build(team, claude, FLOOR_PARTS)

    asked = {p: b["output_config"]["format"]["schema"] for p, b in zip(_prompts(claude), claude.bodies)}
    assert asked == {
        OUTLINE_PROMPT: OUTLINE_SCHEMA,
        _part_prompt(1, 3, FLOOR[1]): PART_SCHEMA,
        _part_prompt(2, 3, FLOOR[2]): PART_SCHEMA,
        _part_prompt(3, 3, FLOOR[3]): PART_SCHEMA,
        _between("F1-SW", "F2-SW", "F3-SW"): LINKS_SCHEMA,
    }


def test_parts_make_one_proposal_with_the_outlines_subnets(team, claude):
    sw1, ws1 = _host("F1-SW", "10.30.1.2", "10.30.1.0/24"), _host("F1-WS01", "10.30.1.101", "10.30.1.0/24")
    sw2, sw3 = _host("F2-SW", "10.30.2.2", "10.30.2.0/24"), _host("F3-SW", "10.30.3.2", "10.30.3.0/24")
    answers = {
        OUTLINE_PROMPT: BIG,
        _part_prompt(1, 3, FLOOR[1]): _part(sw1, ws1, links=(("F1-SW", "F1-WS01"),)),
        _part_prompt(2, 3, FLOOR[2]): _part(sw2, sw1),  # floor 2's part shows the edge of floor 1
        _part_prompt(3, 3, FLOOR[3]): _part(sw3),
        _between("F1-SW", "F1-WS01", "F2-SW", "F3-SW"): json.dumps(
            {"links": [{"from": "F1-SW", "to": "F2-SW"}, {"from": "F2-SW", "to": "F3-SW"}]}
        ),
    }

    proposal = _build(team, claude, answers)["proposal"]

    assert [(h["hostname"], h["ip"], h["subnet"]) for h in proposal["hosts"]] == [
        ("F1-SW", "10.30.1.2", "10.30.1.0/24"),
        ("F1-WS01", "10.30.1.101", "10.30.1.0/24"),
        ("F2-SW", "10.30.2.2", "10.30.2.0/24"),
        ("F3-SW", "10.30.3.2", "10.30.3.0/24"),
    ]
    assert proposal["subnets"] == [{"cidr": f"10.30.{n}.0/24", "name": f"Floor {n}"} for n in (1, 2, 3)]
    assert [(link["from"], link["to"]) for link in proposal["links"]] == [
        ("F1-SW", "F1-WS01"),
        ("F1-SW", "F2-SW"),
        ("F2-SW", "F3-SW"),
    ]


def test_hosts_outside_every_area_are_read_in_a_pass_of_their_own(team, claude):
    outside = OUTSIDE_PROMPT.format(areas="; ".join(FLOOR.values()))
    answers = {
        **FLOOR_PARTS,
        OUTLINE_PROMPT: _outline(_area(1), _area(2), _area(3), outside=2),
        outside: _part(_host("ISP-RTR")),
        _between("F1-SW", "F2-SW", "F3-SW", "ISP-RTR"): NO_LINKS,
    }

    up = _build(team, claude, answers)

    assert outside in _prompts(claude) and "ISP-RTR" in [h["hostname"] for h in up["proposal"]["hosts"]]


@pytest.mark.parametrize("data, mime", [(PNG, "image/png"), (PDF, "application/pdf")], ids=["picture", "PDF"])
def test_every_part_is_read_from_the_whole_diagram(team, claude, data, mime):
    _build(team, claude, FLOOR_PARTS, data, mime)

    assert [b["messages"][0]["content"][0]["source"]["data"] for b in claude.bodies] == [b64(data)] * 5


def test_a_whole_read_that_runs_out_of_room_is_read_area_by_area_hosts_first(team, claude):
    """The outline counted short, so each area is a part of its own, its hosts asked for apart from their
    links, and the hosts outside every area are asked for too."""
    answers = {
        OUTLINE_PROMPT: _outline(_area(1, 20), _area(2, 20)),  # counted short: few enough for one answer
        NODES_PROMPT: CUT_OFF,
        _hosts_prompt(1, 2, FLOOR[1]): _hosts(_host("F1-SW")),
        _links_of("F1-SW"): NO_LINKS,
        _hosts_prompt(2, 2, FLOOR[2]): _hosts(_host("F2-SW")),
        _links_of("F2-SW"): NO_LINKS,
        OUTSIDE_HOSTS_PROMPT.format(areas=f"{FLOOR[1]}; {FLOOR[2]}"): _hosts(),
        _links_of(): NO_LINKS,
        _between("F1-SW", "F2-SW"): NO_LINKS,
    }

    up = _build(team, claude, answers)

    assert sorted(_prompts(claude)) == sorted(answers)
    assert (up["status"], [h["hostname"] for h in up["proposal"]["hosts"]]) == ("proposal_ready", ["F1-SW", "F2-SW"])


def test_an_area_with_more_hosts_than_a_part_holds_is_read_hosts_first_then_their_links(team, claude):
    """Regression (code review): a LAN of 185 hosts and a DMZ of 15 was read in parts, the LAN's hosts and
    links in one answer, which ran out of room; the whole read before parts would have held it."""
    lan, dmz = {"name": "LAN", "cidr": "10.1.0.0/16", "hosts": 185}, {"name": "DMZ", "cidr": "", "hosts": 15}
    answers = {
        OUTLINE_PROMPT: _outline(lan, dmz),
        _hosts_prompt(1, 2, "LAN (10.1.0.0/16)"): _hosts(_host("LAN-SW"), _host("LAN-WS01")),
        _links_of("LAN-SW", "LAN-WS01"): json.dumps({"links": [{"from": "LAN-SW", "to": "LAN-WS01"}]}),
        _part_prompt(2, 2, "DMZ"): _part(_host("WEB-01")),
        _between("LAN-SW", "LAN-WS01", "WEB-01"): json.dumps({"links": [{"from": "LAN-SW", "to": "WEB-01"}]}),
    }

    up = _build(team, claude, answers)

    asked = {p: b["output_config"]["format"]["schema"] for p, b in zip(_prompts(claude), claude.bodies)}
    assert asked[_hosts_prompt(1, 2, "LAN (10.1.0.0/16)")] == PART_HOSTS_SCHEMA
    assert asked[_part_prompt(2, 2, "DMZ")] == PART_SCHEMA
    assert [(link["from"], link["to"]) for link in up["proposal"]["links"]] == [
        ("LAN-SW", "LAN-WS01"),
        ("LAN-SW", "WEB-01"),
    ]


def test_a_part_that_runs_out_of_room_is_read_again_hosts_first_then_their_links(team, claude):
    answers = {
        **FLOOR_PARTS,
        _part_prompt(1, 3, FLOOR[1]): CUT_OFF,  # the outline counted floor 1 short
        _hosts_prompt(1, 3, FLOOR[1]): _hosts(_host("F1-SW")),
        _links_of("F1-SW"): NO_LINKS,
    }

    up = _build(team, claude, answers)

    assert (up["status"], len(up["proposal"]["hosts"])) == ("proposal_ready", 3)


def test_hosts_outside_every_area_more_than_a_part_holds_are_read_hosts_first(team, claude):
    areas = "; ".join(FLOOR.values())
    answers = {
        **FLOOR_PARTS,
        OUTLINE_PROMPT: _outline(_area(1), _area(2), _area(3), outside=80),
        OUTSIDE_HOSTS_PROMPT.format(areas=areas): _hosts(_host("ISP-RTR")),
        _links_of("ISP-RTR"): NO_LINKS,
        _between("F1-SW", "F2-SW", "F3-SW", "ISP-RTR"): NO_LINKS,
    }

    _build(team, claude, answers)

    assert OUTSIDE_HOSTS_PROMPT.format(areas=areas) in _prompts(claude)
    assert OUTSIDE_PROMPT.format(areas=areas) not in _prompts(claude)


def test_more_parts_than_are_read_at_once_are_all_read(team, claude):
    floors = range(1, PARTS_AT_ONCE + 3)
    answers = {
        OUTLINE_PROMPT: _outline(*(_area(n) for n in floors)),
        **{_part_prompt(n, len(floors), f"Floor {n} (10.30.{n}.0/24)"): _part(_host(f"F{n}-SW")) for n in floors},
        _between(*(f"F{n}-SW" for n in floors)): NO_LINKS,
    }

    up = _build(team, claude, answers)

    assert [h["hostname"] for h in up["proposal"]["hosts"]] == [f"F{n}-SW" for n in floors]


def test_a_part_the_model_cannot_read_fails_the_upload_and_asks_nothing_more(team, claude):
    answers = {**FLOOR_PARTS, _part_prompt(2, 3, FLOOR[2]): "not json"}

    up = _build(team, claude, answers)

    assert up["status"] == "failed" and "invalid structured output" in up["error"]
    assert _between("F1-SW", "F2-SW", "F3-SW") not in _prompts(claude)


def test_only_the_parts_mark_the_diagram_for_the_prompt_cache(team, claude):
    """A request reads the cache only with the schema of the one that wrote it (the schema is part of the
    prompt), so the outline, alone with its schema, doesn't pay to write one."""
    _build(team, claude, FLOOR_PARTS)

    marked = {p: "cache_control" in b["messages"][0]["content"][0] for p, b in zip(_prompts(claude), claude.bodies)}
    assert marked == {p: p != OUTLINE_PROMPT for p in FLOOR_PARTS}


def test_a_whole_read_does_not_mark_the_diagram_for_the_prompt_cache(team, claude):
    answers = {
        OUTLINE_PROMPT: _outline(_area(1, 3)),
        NODES_PROMPT: json.dumps({"hosts": [_host("F1-SW")], "subnets": []}),
        LINKS_PROMPT.format(names="F1-SW"): NO_LINKS,
    }

    _build(team, claude, answers)

    assert not any("cache_control" in b["messages"][0]["content"][0] for b in claude.bodies)


def test_a_diagram_discarded_while_it_is_read_stays_discarded(team, claude):
    """Regression (code review): the map agent set an upload discarded while it read the diagram back to
    ready to review when it finished; a big diagram takes minutes to read."""
    upload: dict[str, str] = {}
    model = _model(FLOOR_PARTS)

    def discard_then_answer(body: dict[str, Any]) -> tuple[str, str]:
        if body["messages"][0]["content"][-1]["text"].startswith("These hosts were found"):  # the last pass
            team.lead.ok("post", f"/v1/environment/uploads/{upload['id']}/proposal/discard")
        return model(body)

    claude.read_with(discard_then_answer)
    upload["id"] = upload_diagram(team.lead, team.ws_id)
    team.lead.ok("post", f"/v1/environment/uploads/{upload['id']}/build-map")
    run_jobs()

    assert team.lead.ok("get", f"/v1/environment/uploads/{upload['id']}")["status"] == "discarded"
    [entry] = team.admin.ok("get", "/v1/admin/agent-log", params={"agent": "map"})
    assert entry["status"] == "ok"  # the read is logged all the same


# ---- too big to read ------------------------------------------------------------------------

# Floor 1's hosts run out of room in one answer, and again on their own.
PART_CUT_OFF = {**FLOOR_PARTS, _part_prompt(1, 3, FLOOR[1]): CUT_OFF, _hosts_prompt(1, 3, FLOOR[1]): CUT_OFF}


@pytest.mark.parametrize(
    "answers",
    [PART_CUT_OFF, {OUTLINE_PROMPT: _outline(outside=400), NODES_PROMPT: CUT_OFF}],
    ids=["an area holds too much", "no areas to split the diagram by"],
)
def test_a_diagram_too_big_to_read_fails_the_upload_in_plain_words(team, claude, answers):
    up = _build(team, claude, answers)

    assert (up["status"], up["error"]) == ("failed", TOO_BIG_ERROR)


def test_a_diagram_too_big_to_read_is_logged_with_the_models_reason(team, claude):
    _build(team, claude, PART_CUT_OFF)

    [entry] = team.admin.ok("get", "/v1/admin/agent-log", params={"agent": "map"})
    assert (entry["status"], entry["error"]) == ("error", "anthropic/claude-sonnet-5: output truncated")
