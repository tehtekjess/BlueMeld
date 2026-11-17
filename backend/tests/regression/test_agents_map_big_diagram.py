"""Regression: a network diagram of 305 systems could not be read ("The map agent could not read this diagram:
anthropic/claude-sonnet-5: output truncated"). The map agent asked for every host in one answer, and they ran
past the model's limit. The Messages API is faked at the HTTP layer by a model that can list only so many
hosts in one answer."""

from __future__ import annotations

import json
from typing import Any

import pytest

from agents_testkit import FakeClaude, Team, cloud_team, upload_diagram
from conftest import run_jobs

FLOORS = {f"Floor {n}": [f"F{n}-WS{i:02d}" for i in range(1, 51)] for n in range(1, 5)}
MOST_HOSTS_IN_ONE_ANSWER = 120


def _floor(n: int, name: str) -> dict[str, Any]:
    return {"name": name, "cidr": f"10.30.{n}.0/24", "hosts": len(FLOORS[name])}


def _host(name: str) -> dict[str, str]:
    return {"hostname": name, "ip": "", "role": "", "subnet": "", "device": "workstation"}


def read_four_floors(body: dict[str, Any]) -> tuple[str, str]:
    """A model reading a diagram of four floors of 50 workstations: it lists the hosts of the floors a prompt
    names (of all of them when it names none), and runs out of room past `MOST_HOSTS_IN_ONE_ANSWER`."""
    asked = body["output_config"]["format"]["schema"]["properties"]
    if "areas" in asked:
        return json.dumps({"areas": [_floor(n, f) for n, f in enumerate(FLOORS, 1)], "hosts_outside": 0}), "end_turn"
    if "hosts" not in asked:
        return json.dumps({"links": []}), "end_turn"
    prompt = body["messages"][0]["content"][-1]["text"]
    named = [f for f in FLOORS if f in prompt] or list(FLOORS)
    hosts = [_host(h) for f in named for h in FLOORS[f]]
    if len(hosts) > MOST_HOSTS_IN_ONE_ANSWER:
        return json.dumps({"hosts": hosts[:MOST_HOSTS_IN_ONE_ANSWER]})[:-2], "max_tokens"
    return json.dumps({"hosts": hosts, "subnets": [], "links": []}), "end_turn"


@pytest.fixture
def team(app, db, monkeypatch):
    return cloud_team(app, db, monkeypatch)


def test_a_diagram_with_more_hosts_than_one_answer_holds_is_read(team: Team, monkeypatch):
    FakeClaude.install(monkeypatch).read_with(read_four_floors)
    upload_id = upload_diagram(team.lead, team.ws_id)
    team.lead.ok("post", f"/v1/environment/uploads/{upload_id}/build-map")

    run_jobs()

    read = team.lead.ok("get", f"/v1/environment/uploads/{upload_id}")
    assert (read["status"], read["error"]) == ("proposal_ready", None)
    assert len(read["proposal"]["hosts"]) == 200
