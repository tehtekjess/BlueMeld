"""What "contained" means on the map, the COP and in a replay (SPEC 4.5): which actions contain a system, which
systems an isolated range holds, and that a system active again after it was contained is compromised again."""

from __future__ import annotations

from typing import Any, Final

import pytest
from lan_kit import Lan, carry_out, contain, state, two_teams

from bluemeld.db import utcnow
from bluemeld.serialize import iso

from conftest import UserClient
from small_org import SmallOrg

LOCKOUT, ISOLATE, ISOLATE_RANGE = "lockout_user", "isolate_host_edr", "isolate_subnet_router"
BLOCK_IP, BLOCK_DNS = "block_ip_firewall", "block_dns"
C2: Final = "203.0.113.50"
LATER, EARLIER = "2099-01-01T00:00:00Z", "2020-01-01T00:00:00Z"


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


@pytest.fixture
def lan(app, db) -> Lan:
    return two_teams(SmallOrg(app, db), "shared_network")


@pytest.fixture
def enclaves(app, db) -> Lan:
    return two_teams(SmallOrg(app, db), "separate_enclaves")


def _netops(org: SmallOrg) -> UserClient:
    return org.person("net@other.test", [], executor_groups=["netops"])


def _system(org: SmallOrg, label: str, *ips: str) -> Any:
    """A system of the team with these addresses."""
    s = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json={"label": label})
    for ip in ips:
        org.lead.ok("post", f"/v1/systems/{s['id']}/identifiers", json={"type": "ip", "value": ip})
    return s


def _record(team: UserClient, ws_id: str, system_id: str, **event: Any) -> str:
    """The team records an event on the system (an execution unless told otherwise); returns its board's id."""
    board = team.ok("post", f"/v1/workspaces/{ws_id}/investigations", json={"title": "Seen again"})
    inv_id = str(board["investigation"]["id"])
    body = {"kind": "execution", "occurred_at": LATER, "target": {"system_id": system_id}, **event}
    team.ok("post", f"/v1/investigations/{inv_id}/events", json=body)
    return inv_id


def _event_of(org: SmallOrg, request: Any) -> Any:
    events = org.lead.ok("get", f"/v1/investigations/{request['investigation']['id']}/events")
    return next(e for e in events if e["id"] == request["containment_event_id"])


# ---- which actions contain ----------------------------------------------------------------


@pytest.mark.parametrize("action", [LOCKOUT, BLOCK_IP, BLOCK_DNS])
def test_an_action_that_cuts_nothing_off_contains_no_system_even_when_it_names_one(org, action):
    system = _system(org, "WKS-01", "10.9.0.5")

    done = carry_out(org, org.ws_id, action_key=action, target_system_id=system["id"])

    assert state(org.lead, org.ws_id, "WKS-01") == "touched"
    assert _event_of(org, done)["contained_system_ids"] == []


def test_a_lockout_on_a_shared_system_contains_it_for_no_team(lan):
    carry_out(lan.org, lan.ws1, action_key=LOCKOUT, target_system_id=lan.system(lan.ws1, "FS-01")["id"])

    assert state(lan.org.lead, lan.ws1, "FS-01") != "contained"
    assert state(lan.lead2, lan.ws2, "FS-01") == "untouched"
    assert lan.org.admin.ok("get", "/v1/admin/audit?action=cop.containment_propagated") == []
    assert {n["label"]: n["state"] for n in lan.org.intel_lead.ok("get", "/v1/cop/map")["nodes"]}[
        "FS-01"
    ] != "contained"


def test_blocking_an_attackers_address_does_not_contain_the_attacker(org):
    carry_out(org, org.ws_id, action_key=BLOCK_IP, target=C2)

    assert state(org.lead, org.ws_id, C2) == "touched"


def test_isolating_a_system_contains_it_and_says_so_on_its_event(org):
    system = _system(org, "WKS-01", "10.9.0.5")

    done = carry_out(org, org.ws_id, action_key=ISOLATE, target_system_id=system["id"])

    assert state(org.lead, org.ws_id, "WKS-01") == "contained"
    assert _event_of(org, done)["contained_system_ids"] == [system["id"]]


def _catalog(org: SmallOrg, *items: dict[str, Any]) -> dict[str, bool]:
    """Save the catalog as these actions; whether each contains its target, by key."""
    saved = org.admin.ok("put", "/v1/admin/action-types", json={"items": list(items)})
    return {a["key"]: a["contains_target"] for a in saved if a["enabled"]}


def test_an_admin_says_which_of_the_organizations_own_actions_contain(org):
    own = {"key": "unplug", "label": "Unplug the switch port", "target_kind": "host", "contains_target": True}
    assert _catalog(org, own) == {"unplug": True}
    system = _system(org, "WKS-01", "10.9.0.5")

    carry_out(org, org.ws_id, action_key="unplug", target_system_id=system["id"])

    assert state(org.lead, org.ws_id, "WKS-01") == "contained"


def test_an_action_saved_without_saying_keeps_its_answer_and_a_new_one_is_read_from_its_name(org):
    """A script or a firm's kit from before 0.5.0 doesn't say."""
    _catalog(org, {"key": "image", "label": "Image the disk", "contains_target": True})

    saved = _catalog(
        org,
        {"key": "image", "label": "Image the disk"},
        {"key": "vlan", "label": "Quarantine VLAN"},
        {"key": "reset", "label": "Reset the password"},
        {"key": "stop", "label": "Stop a container"},
    )

    assert saved == {"image": True, "vlan": True, "reset": False, "stop": False}


# ---- an isolated range --------------------------------------------------------------------


def test_isolating_a_range_contains_the_systems_known_in_it(org):
    inside = [_system(org, "LAB-01", "10.9.1.5"), _system(org, "LAB-02", "10.9.1.6", "fd00::6")]
    _system(org, "WKS-01", "10.9.2.5")
    _system(org, "JUMP-01", "10.9.1.7", "10.9.2.7")  # it has a leg outside the range

    done = carry_out(org, org.ws_id, gold=_netops(org), action_key=ISOLATE_RANGE, target="10.9.1.0/24")

    states = {label: state(org.lead, org.ws_id, label) for label in ("LAB-01", "LAB-02", "WKS-01", "JUMP-01")}
    assert states == {"LAB-01": "contained", "LAB-02": "contained", "WKS-01": "untouched", "JUMP-01": "untouched"}
    event = _event_of(org, done)
    assert sorted(event["contained_system_ids"]) == sorted(s["id"] for s in inside)
    assert "2 known systems in it" in event["description_analyst"]


def test_isolating_a_range_with_no_known_system_says_so(org):
    done = carry_out(org, org.ws_id, gold=_netops(org), action_key=ISOLATE_RANGE, target="10.9.7.0/24")

    event = _event_of(org, done)
    assert event["contained_system_ids"] == [] and "No known system is in it" in event["description_analyst"]


def test_isolating_a_range_reaches_the_other_teams_copies_on_a_shared_network(lan):
    carry_out(lan.org, lan.ws1, gold=_netops(lan.org), action_key=ISOLATE_RANGE, target="10.4.1.0/24")

    assert (state(lan.lead2, lan.ws2, "FS-01"), state(lan.lead2, lan.ws2, "WKS-02")) == ("contained", "untouched")


def test_a_replay_shows_every_system_of_an_isolated_range_contained(org):
    ids = [_system(org, "LAB-01", "10.9.1.5")["id"], _system(org, "LAB-02", "10.9.1.6")["id"]]
    done = carry_out(org, org.ws_id, gold=_netops(org), action_key=ISOLATE_RANGE, target="10.9.1.0/24")

    step = org.lead.ok("get", f"/v1/investigations/{done['investigation']['id']}/replay")["steps"][-1]

    assert {i: step["node_states"].get(i) for i in ids} == dict.fromkeys(ids, "contained")
    assert {a["node"] for a in step["animations"] if a["style"] == "containment"} == set(ids)


# ---- active again -------------------------------------------------------------------------


def test_a_system_something_ran_on_after_it_was_contained_is_compromised_again(org):
    system = _system(org, "WKS-01", "10.9.0.5")
    carry_out(org, org.ws_id, action_key=ISOLATE, target_system_id=system["id"])

    _record(org.lead, org.ws_id, system["id"])

    node = next(n for n in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["nodes"] if n["label"] == "WKS-01")
    assert (node["state"], node["active_again_at"]) == ("compromised", LATER)


@pytest.mark.parametrize("seen", [{"occurred_at": EARLIER}, {"occurred_at": None}, {"kind": "connection"}])
def test_what_does_not_show_activity_after_containment_leaves_it_contained(org, seen):
    """An earlier event recorded late, one whose time nobody knows, and one that compromises nothing."""
    system = _system(org, "WKS-01", "10.9.0.5")
    carry_out(org, org.ws_id, action_key=ISOLATE, target_system_id=system["id"])

    _record(org.lead, org.ws_id, system["id"], **seen)

    assert state(org.lead, org.ws_id, "WKS-01") == "contained"


def test_containing_it_again_contains_it(org):
    system = _system(org, "WKS-01", "10.9.0.5")
    carry_out(org, org.ws_id, action_key=ISOLATE, target_system_id=system["id"])
    _record(org.lead, org.ws_id, system["id"], occurred_at=iso(utcnow()))
    assert state(org.lead, org.ws_id, "WKS-01") == "compromised"

    carry_out(org, org.ws_id, action_key=ISOLATE, target_system_id=system["id"])

    assert state(org.lead, org.ws_id, "WKS-01") == "contained"


@pytest.mark.parametrize("seen_by", ["team 1", "team 2"])
def test_on_a_shared_network_activity_either_team_sees_ends_containment_for_both(lan, seen_by):
    contain(lan, "FS-01")
    team, ws = (lan.org.lead, lan.ws1) if seen_by == "team 1" else (lan.lead2, lan.ws2)

    _record(team, ws, lan.system(ws, "FS-01")["id"])

    assert state(lan.org.lead, lan.ws1, "FS-01") == "compromised"
    assert state(lan.lead2, lan.ws2, "FS-01") == "compromised"
    cop = {n["label"]: n["state"] for n in lan.org.intel_lead.ok("get", "/v1/cop/map")["nodes"]}
    assert cop["FS-01"] == "compromised"


def test_in_separate_enclaves_another_teams_activity_says_nothing_of_this_teams_machine(enclaves):
    contain(enclaves, "FS-01")

    _record(enclaves.lead2, enclaves.ws2, enclaves.system(enclaves.ws2, "FS-01")["id"])

    assert state(enclaves.org.lead, enclaves.ws1, "FS-01") == "contained"
    assert state(enclaves.lead2, enclaves.ws2, "FS-01") == "compromised"


def test_a_replay_shows_a_contained_system_compromised_again(org):
    system = _system(org, "WKS-01", "10.9.0.5")
    done = carry_out(org, org.ws_id, action_key=ISOLATE, target_system_id=system["id"])
    inv_id = done["investigation"]["id"]
    body = {"kind": "execution", "occurred_at": LATER, "target": {"system_id": system["id"]}}
    org.lead.ok("post", f"/v1/investigations/{inv_id}/events", json=body)

    steps = org.lead.ok("get", f"/v1/investigations/{inv_id}/replay")["steps"]

    assert [s["node_states"][system["id"]] for s in steps] == ["contained", "compromised"]


# ---- events a team records itself ---------------------------------------------------------


def test_a_teams_own_containment_event_contains_the_one_system_it_names(org):
    system = _system(org, "WKS-01", "10.9.0.5")

    _record(org.lead, org.ws_id, system["id"], kind="containment")

    assert state(org.lead, org.ws_id, "WKS-01") == "contained"


def test_a_containment_event_between_two_systems_contains_neither(org):
    a, b = _system(org, "WKS-01", "10.9.0.5"), _system(org, "FS-01", "10.9.0.6")

    _record(org.lead, org.ws_id, b["id"], kind="containment", source={"system_id": a["id"]})

    assert (state(org.lead, org.ws_id, "WKS-01"), state(org.lead, org.ws_id, "FS-01")) == ("touched", "touched")


def test_a_pasted_blocked_connection_contains_neither_end(org):
    _system(org, "WKS-01", "10.9.0.5")
    board = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Firewall"})
    inv_id = board["investigation"]["id"]
    line = f"2026-09-21T14:31:07Z fw01 connection src=10.9.0.5 dst={C2} dport=443 blocked by rule 4471"
    read = org.lead.ok("post", f"/v1/investigations/{inv_id}/findings/preview", json={"text": line})

    org.lead.ok(
        "post",
        f"/v1/investigations/{inv_id}/findings",
        json={"source": "Firewall", "text": line, "observables": [], "events": read["events"]},
    )

    assert read["events"][0]["kind"] == "connection"
    assert (state(org.lead, org.ws_id, "WKS-01"), state(org.lead, org.ws_id, C2)) == ("touched", "touched")
