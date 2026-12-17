"""Containment across teams (SPEC 3.1): on a shared network a machine is contained, and active again, for every
team that has it; in separate enclaves each team's copy is its own. Every map reads it from the teams' events."""

from __future__ import annotations

from typing import Any

import pytest
from lan_kit import Lan, add_system, carry_out, contain, netops, record, state, two_teams

from bluemeld import realtime

from small_org import SmallOrg


@pytest.fixture
def lan(app, db) -> Lan:
    return two_teams(SmallOrg(app, db), "shared_network")


@pytest.fixture
def enclaves(app, db) -> Lan:
    return two_teams(SmallOrg(app, db), "separate_enclaves")


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, str]]:
    """The topic and type of every message broadcast during the test."""
    out: list[tuple[str, str]] = []
    monkeypatch.setattr(realtime.bus, "broadcast", lambda topic, payload: out.append((topic, payload["type"])))
    return out


def _on_the_cop(lan: Lan, label: str) -> str:
    nodes = lan.org.intel_lead.ok("get", "/v1/cop/map")["nodes"]
    return next(str(n["state"]) for n in nodes if n["label"] == label)


def _node(lan: Lan, ws: str, label: str) -> Any:
    team = lan.org.lead if ws == lan.ws1 else lan.lead2
    return next(n for n in team.ok("get", f"/v1/workspaces/{ws}/map")["nodes"] if n["label"] == label)


def test_a_lockout_on_a_shared_system_contains_it_for_no_team(lan):
    carry_out(lan.org, lan.ws1, action_key="lockout_user", target_system_id=lan.system(lan.ws1, "FS-01")["id"])

    assert state(lan.org.lead, lan.ws1, "FS-01") != "contained"
    assert state(lan.lead2, lan.ws2, "FS-01") == "untouched"
    assert lan.org.admin.ok("get", "/v1/admin/audit?action=cop.containment_propagated") == []
    assert {n["label"]: n["state"] for n in lan.org.intel_lead.ok("get", "/v1/cop/map")["nodes"]}[
        "FS-01"
    ] != "contained"


def test_isolating_a_range_reaches_the_other_teams_copies_on_a_shared_network(lan):
    carry_out(lan.org, lan.ws1, gold=netops(lan.org), action_key="isolate_subnet_router", target="10.4.1.0/24")

    assert (state(lan.lead2, lan.ws2, "FS-01"), state(lan.lead2, lan.ws2, "WKS-02")) == ("contained", "untouched")


@pytest.mark.parametrize("seen_by", ["team 1", "team 2"])
def test_on_a_shared_network_activity_either_team_sees_ends_containment_for_both(lan, seen_by):
    contain(lan, "FS-01")
    team, ws = (lan.org.lead, lan.ws1) if seen_by == "team 1" else (lan.lead2, lan.ws2)

    record(team, ws, lan.system(ws, "FS-01")["id"])

    assert state(lan.org.lead, lan.ws1, "FS-01") == "compromised"
    assert state(lan.lead2, lan.ws2, "FS-01") == "compromised"
    cop = {n["label"]: n["state"] for n in lan.org.intel_lead.ok("get", "/v1/cop/map")["nodes"]}
    assert cop["FS-01"] == "compromised"


def test_in_separate_enclaves_another_teams_activity_says_nothing_of_this_teams_machine(enclaves):
    contain(enclaves, "FS-01")

    record(enclaves.lead2, enclaves.ws2, enclaves.system(enclaves.ws2, "FS-01")["id"])

    assert state(enclaves.org.lead, enclaves.ws1, "FS-01") == "contained"
    assert state(enclaves.lead2, enclaves.ws2, "FS-01") == "compromised"


def test_a_team_that_links_the_machine_later_sees_it_contained(app, db):
    """Containment is read from the events, so it doesn't matter when a team imported the COP."""
    lan = two_teams(SmallOrg(app, db), "shared_network")
    fs = lan.system(lan.ws2, "FS-01")
    cop_id = lan.cop()["FS-01"]["id"]
    lan.org.intel_lead.ok("delete", f"/v1/cop/links/{fs['id']}")
    contain(lan, "FS-01")
    assert state(lan.lead2, lan.ws2, "FS-01") == "untouched"

    lan.org.intel_lead.ok("post", "/v1/cop/links", json={"system_id": fs["id"], "cop_system_id": cop_id})

    assert state(lan.lead2, lan.ws2, "FS-01") == "contained"


def test_two_systems_of_one_team_linked_to_one_machine_stand_together(lan):
    """Activity seen on the one ends the containment of the other, on the team's own map too."""
    twin = add_system(lan.org, "FS-01-ILO", "10.4.9.9")
    cop_id = lan.cop()["FS-01"]["id"]
    lan.org.intel_lead.ok("post", "/v1/cop/links", json={"system_id": twin["id"], "cop_system_id": cop_id})
    contain(lan, "FS-01")
    assert state(lan.org.lead, lan.ws1, "FS-01-ILO") == "contained"

    record(lan.org.lead, lan.ws1, twin["id"])

    states = {_node(lan, ws, "FS-01")["state"] for ws in (lan.ws1, lan.ws2)} | {_on_the_cop(lan, "FS-01")}
    assert states == {"compromised"}


def test_in_separate_enclaves_the_cop_shows_a_machine_contained_while_any_copy_is(enclaves):
    contain(enclaves, "FS-01")
    theirs = enclaves.system(enclaves.ws2, "FS-01")["id"]
    record(enclaves.lead2, enclaves.ws2, theirs, kind="containment", occurred_at="2026-10-01T10:00:00Z")

    record(enclaves.lead2, enclaves.ws2, theirs)
    assert _on_the_cop(enclaves, "FS-01") == "contained"  # the other team's copy still is

    record(enclaves.org.lead, enclaves.ws1, enclaves.system(enclaves.ws1, "FS-01")["id"])
    assert _on_the_cop(enclaves, "FS-01") == "compromised"


# ---- who is told ------------------------------------------------------------------------------


def test_activity_on_a_shared_contained_machine_reloads_the_other_teams_maps_and_the_cop(lan, sent):
    contain(lan, "FS-01")
    fs = lan.system(lan.ws2, "FS-01")["id"]
    others = {(f"ws:{lan.ws1}", "map"), ("intel", "cop"), ("mgmt", "cop")}

    sent.clear()
    event = record(lan.lead2, lan.ws2, fs)
    assert others <= set(sent)

    sent.clear()
    lan.lead2.ok("patch", f"/v1/events/{event['id']}", json={"occurred_at": "2020-01-01T00:00:00Z"})
    assert others <= set(sent) and state(lan.org.lead, lan.ws1, "FS-01") == "contained"

    sent.clear()
    lan.lead2.ok("delete", f"/v1/events/{event['id']}")
    assert others <= set(sent)


def test_activity_on_a_machine_nobody_contained_reloads_no_other_teams_map(lan, sent):
    contain(lan, "FS-01")
    sent.clear()

    record(lan.lead2, lan.ws2, lan.system(lan.ws2, "WKS-02")["id"])

    assert (f"ws:{lan.ws1}", "map") not in sent and ("mgmt", "cop") not in sent


def test_activity_in_an_enclave_reloads_the_cop_and_no_other_teams_map(enclaves, sent):
    contain(enclaves, "FS-01")
    sent.clear()

    record(enclaves.org.lead, enclaves.ws1, enclaves.system(enclaves.ws1, "FS-01")["id"])

    assert ("mgmt", "cop") in sent and (f"ws:{enclaves.ws2}", "map") not in sent


def test_a_service_account_that_may_not_read_events_learns_only_that_another_team_contained_it(lan):
    contain(lan, "FS-01")
    client = lan.org.api_client(["systems:read"], [lan.ws1, lan.ws2])
    headers = lan.org.bearer(client)

    def seen(ws: str) -> tuple[Any, ...]:
        nodes = lan.org.anon.get(f"/v1/workspaces/{ws}/map", headers=headers).json()["nodes"]
        n = next(n for n in nodes if n["label"] == "FS-01")
        return n["state"], n["contained_via_cop"], n["contained_at"], n["active_again_at"]

    assert seen(lan.ws1) == ("untouched", False, None, None)  # its own team's event
    assert seen(lan.ws2) == ("contained", True, None, None)

    record(lan.lead2, lan.ws2, lan.system(lan.ws2, "FS-01")["id"])
    assert seen(lan.ws2) == ("untouched", True, None, None)
