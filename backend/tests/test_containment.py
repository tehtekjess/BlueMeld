"""What "contained" means on the map, the COP and in a replay (SPEC 4.5): which actions contain a system, which
systems an isolated range holds, and that a system active again after it was contained is compromised again."""

from __future__ import annotations

import json
from typing import Any, Final

import pytest
from lan_kit import LATER, add_system, carry_out, netops, new_investigation, record, state

from bluemeld.db import utcnow
from bluemeld.serialize import iso

from helpers import new_board, to_management
from small_org import SmallOrg

LOCKOUT, ISOLATE, ISOLATE_RANGE = "lockout_user", "isolate_host_edr", "isolate_subnet_router"
BLOCK_IP, BLOCK_DNS = "block_ip_firewall", "block_dns"
C2: Final = "203.0.113.50"
EARLIER = "2020-01-01T00:00:00Z"


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


def _event_of(org: SmallOrg, request: Any) -> Any:
    events = org.lead.ok("get", f"/v1/investigations/{request['investigation']['id']}/events")
    return next(e for e in events if e["id"] == request["containment_event_id"])


# ---- which actions contain ----------------------------------------------------------------


@pytest.mark.parametrize("action", [LOCKOUT, BLOCK_IP, BLOCK_DNS])
def test_an_action_that_cuts_nothing_off_contains_no_system_even_when_it_names_one(org, action):
    system = add_system(org, "WKS-01", "10.9.0.5")

    done = carry_out(org, org.ws_id, action_key=action, target_system_id=system["id"])

    assert state(org.lead, org.ws_id, "WKS-01") == "touched"
    assert _event_of(org, done)["contained_system_ids"] == []


def test_blocking_an_attackers_address_does_not_contain_the_attacker(org):
    carry_out(org, org.ws_id, action_key=BLOCK_IP, target=C2)

    assert state(org.lead, org.ws_id, C2) == "touched"


def test_isolating_a_system_contains_it_and_says_so_on_its_event(org):
    system = add_system(org, "WKS-01", "10.9.0.5")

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
    system = add_system(org, "WKS-01", "10.9.0.5")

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
        {"key": "undo", "label": "Release a host from isolation"},
        {"key": "mail", "label": "Quarantine an email"},
        {"key": "file", "label": "Isolate it", "target_kind": "file"},
    )

    assert {key for key, contains in saved.items() if contains} == {"image", "vlan"}


@pytest.mark.parametrize("value", ["WKS-01", "10.9.0.5"])
def test_isolating_an_observable_contains_the_system_it_names(org, value):
    system = add_system(org, "WKS-01", "10.9.0.5")
    org.lead.ok("post", f"/v1/systems/{system['id']}/identifiers", json={"type": "host", "value": "WKS-01"})
    board = new_investigation(org.lead, org.ws_id, "Loader")
    kind = "ip" if value[0].isdigit() else "host"
    named = org.lead.ok("post", f"/v1/investigations/{board}/observables", json={"type": kind, "value": value})

    done = carry_out(org, org.ws_id, board=board, action_key=ISOLATE, target_observable_id=named["id"])

    event = _event_of(org, done)
    assert (event["contained_system_ids"], event["target_system_id"]) == ([system["id"]], system["id"])
    assert state(org.lead, org.ws_id, "WKS-01") == "contained"


def test_isolating_what_no_system_goes_by_says_that_nothing_is_contained(org):
    board = new_investigation(org.lead, org.ws_id, "Loader")
    named = org.lead.ok("post", f"/v1/investigations/{board}/observables", json={"type": "user", "value": "r.lopez"})

    done = carry_out(org, org.ws_id, board=board, action_key=ISOLATE, target_observable_id=named["id"])

    event = _event_of(org, done)
    assert event["contained_system_ids"] == []
    assert "No system on the map goes by r.lopez" in event["description_analyst"]


# ---- an isolated range --------------------------------------------------------------------


def test_isolating_a_range_contains_the_systems_known_in_it(org):
    inside = [add_system(org, "LAB-01", "10.9.1.5"), add_system(org, "LAB-02", "10.9.1.6", "fd00::6")]
    add_system(org, "WKS-01", "10.9.2.5")
    add_system(org, "JUMP-01", "10.9.1.7", "10.9.2.7")  # it has a leg outside the range

    done = carry_out(org, org.ws_id, gold=netops(org), action_key=ISOLATE_RANGE, target="10.9.1.0/24")

    states = {label: state(org.lead, org.ws_id, label) for label in ("LAB-01", "LAB-02", "WKS-01", "JUMP-01")}
    assert states == {"LAB-01": "contained", "LAB-02": "contained", "WKS-01": "untouched", "JUMP-01": "untouched"}
    event = _event_of(org, done)
    assert sorted(event["contained_system_ids"]) == sorted(s["id"] for s in inside)
    assert "2 known systems in it" in event["description_analyst"]


def test_a_merged_systems_addresses_count_for_the_system_it_became(org):
    """Both ways: one puts the survivor in the range, the other gives it a leg outside."""
    named, jump = add_system(org, "LAB-01"), add_system(org, "JUMP-01", "10.9.1.7")
    for survivor, address in ((named, "10.9.1.5"), (jump, "10.9.2.7")):
        alias = add_system(org, address, address)
        org.lead.ok("post", f"/v1/systems/{survivor['id']}/merge", json={"system_ids": [alias["id"]]})

    done = carry_out(org, org.ws_id, gold=netops(org), action_key=ISOLATE_RANGE, target="10.9.1.0/24")

    assert _event_of(org, done)["contained_system_ids"] == [named["id"]]


def test_the_system_panel_lists_the_isolation_of_the_range_that_held_the_system(org):
    system = add_system(org, "LAB-01", "10.9.1.5")
    done = carry_out(org, org.ws_id, gold=netops(org), action_key=ISOLATE_RANGE, target="10.9.1.0/24")

    listed = org.lead.ok("get", f"/v1/systems/{system['id']}/events")
    hub = org.lead.ok("get", f"/v1/systems/{system['id']}")

    assert [e["id"] for e in listed["events"]] == [done["containment_event_id"]]
    assert [(i["id"], i["events"]) for i in hub["investigations"]] == [(done["investigation"]["id"], 1)]


def test_a_version_shows_management_no_system_of_an_isolated_range_its_report_does_not_name(org):
    """SPEC 4.15: a version carries the systems its report names, and nothing else of the team's map."""
    board = new_board(org.lead, org.ws_id)
    inside = add_system(org, "LAB-01", "10.9.1.5")
    done = carry_out(
        org, org.ws_id, gold=netops(org), board=board["id"], action_key=ISOLATE_RANGE, target="10.9.1.0/24"
    )
    org.lead.ok("post", f"/v1/ttp-reports/{board['ttp']['id']}/events", json={"id": done["containment_event_id"]})

    version = to_management(org.lead, org.intel_lead, board["ttp"]["id"])

    replay = org.mgmt.ok("get", f"/v1/versions/{version['id']}/replay")
    read = org.mgmt.ok("get", f"/v1/management/versions/{version['id']}")
    assert len(replay["steps"]) == 2
    assert inside["id"] not in json.dumps(replay) and "LAB-01" not in json.dumps(replay)
    assert inside["id"] not in json.dumps(read)


def test_isolating_a_range_with_no_known_system_says_so(org):
    done = carry_out(org, org.ws_id, gold=netops(org), action_key=ISOLATE_RANGE, target="10.9.7.0/24")

    event = _event_of(org, done)
    assert event["contained_system_ids"] == [] and "No known system is in it" in event["description_analyst"]


def test_a_replay_shows_every_system_of_an_isolated_range_contained(org):
    ids = [add_system(org, "LAB-01", "10.9.1.5")["id"], add_system(org, "LAB-02", "10.9.1.6")["id"]]
    done = carry_out(org, org.ws_id, gold=netops(org), action_key=ISOLATE_RANGE, target="10.9.1.0/24")

    step = org.lead.ok("get", f"/v1/investigations/{done['investigation']['id']}/replay")["steps"][-1]

    assert {i: step["node_states"].get(i) for i in ids} == dict.fromkeys(ids, "contained")
    assert {a["node"] for a in step["animations"] if a["style"] == "containment"} == set(ids)


# ---- active again -------------------------------------------------------------------------


def test_a_system_something_ran_on_after_it_was_contained_is_compromised_again(org):
    system = add_system(org, "WKS-01", "10.9.0.5")
    carry_out(org, org.ws_id, action_key=ISOLATE, target_system_id=system["id"])

    record(org.lead, org.ws_id, system["id"])

    node = next(n for n in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["nodes"] if n["label"] == "WKS-01")
    assert (node["state"], node["active_again_at"]) == ("compromised", LATER)


@pytest.mark.parametrize("seen", [{"occurred_at": EARLIER}, {"occurred_at": None}, {"kind": "connection"}])
def test_what_does_not_show_activity_after_containment_leaves_it_contained(org, seen):
    """An earlier event recorded late, one whose time nobody knows, and one that compromises nothing."""
    system = add_system(org, "WKS-01", "10.9.0.5")
    carry_out(org, org.ws_id, action_key=ISOLATE, target_system_id=system["id"])

    record(org.lead, org.ws_id, system["id"], **seen)

    assert state(org.lead, org.ws_id, "WKS-01") == "contained"


@pytest.mark.parametrize(
    ("contained", "active", "seen"),
    [
        ({"occurred_at": "2026-09-21", "precision": "day"}, "2026-09-21T09:00:00Z", "contained"),
        ({"occurred_at": "2026-09-21", "precision": "day"}, "2026-09-22T09:00:00Z", "compromised"),
        ({"occurred_at": None}, "2026-09-22T09:00:00Z", "contained"),
    ],
    ids=["the same day", "the day after", "at an unknown time"],
)
def test_a_containment_known_roughly_is_ended_only_by_what_surely_came_after(org, contained, active, seen):
    """The map and the replay agree."""
    system = add_system(org, "WKS-01", "10.9.0.5")
    board = new_investigation(org.lead, org.ws_id, "Read in the logs")
    on = {"target": {"system_id": system["id"]}}
    for event in ({"kind": "containment", **contained}, {"kind": "execution", "occurred_at": active}):
        org.lead.ok("post", f"/v1/investigations/{board}/events", json={**event, **on})

    replay = org.lead.ok("get", f"/v1/investigations/{board}/replay")

    assert state(org.lead, org.ws_id, "WKS-01") == seen
    assert replay["steps"][-1]["node_states"][system["id"]] == seen


def test_containing_it_again_contains_it(org):
    system = add_system(org, "WKS-01", "10.9.0.5")
    carry_out(org, org.ws_id, action_key=ISOLATE, target_system_id=system["id"])
    record(org.lead, org.ws_id, system["id"], occurred_at=iso(utcnow()))
    assert state(org.lead, org.ws_id, "WKS-01") == "compromised"

    carry_out(org, org.ws_id, action_key=ISOLATE, target_system_id=system["id"])

    assert state(org.lead, org.ws_id, "WKS-01") == "contained"


def test_a_replay_shows_a_contained_system_compromised_again(org):
    system = add_system(org, "WKS-01", "10.9.0.5")
    done = carry_out(org, org.ws_id, action_key=ISOLATE, target_system_id=system["id"])
    inv_id = done["investigation"]["id"]
    body = {"kind": "execution", "occurred_at": LATER, "target": {"system_id": system["id"]}}
    org.lead.ok("post", f"/v1/investigations/{inv_id}/events", json=body)

    steps = org.lead.ok("get", f"/v1/investigations/{inv_id}/replay")["steps"]

    assert [s["node_states"][system["id"]] for s in steps] == ["contained", "compromised"]


# ---- events a team records itself ---------------------------------------------------------


def test_a_teams_own_containment_event_contains_the_one_system_it_names(org):
    system = add_system(org, "WKS-01", "10.9.0.5")

    record(org.lead, org.ws_id, system["id"], kind="containment")

    assert state(org.lead, org.ws_id, "WKS-01") == "contained"


def test_a_containment_event_between_two_systems_contains_neither(org):
    a, b = add_system(org, "WKS-01", "10.9.0.5"), add_system(org, "FS-01", "10.9.0.6")

    record(org.lead, org.ws_id, b["id"], kind="containment", source={"system_id": a["id"]})

    assert (state(org.lead, org.ws_id, "WKS-01"), state(org.lead, org.ws_id, "FS-01")) == ("touched", "touched")


def test_a_containment_event_between_two_names_of_one_machine_contains_it(org):
    a, b = add_system(org, "WKS-01", "10.9.0.5"), add_system(org, "WKS-01.corp", "10.9.0.6")
    board = record(org.lead, org.ws_id, b["id"], kind="containment", source={"system_id": a["id"]})["investigation_id"]

    org.lead.ok("post", f"/v1/systems/{a['id']}/merge", json={"system_ids": [b["id"]]})

    replay = org.lead.ok("get", f"/v1/investigations/{board}/replay")
    assert state(org.lead, org.ws_id, "WKS-01") == "contained"
    assert replay["steps"][-1]["node_states"][a["id"]] == "contained"


def test_a_pasted_blocked_connection_contains_neither_end(org):
    add_system(org, "WKS-01", "10.9.0.5")
    inv_id = new_investigation(org.lead, org.ws_id, "Firewall")
    line = f"2026-09-21T14:31:07Z fw01 connection src=10.9.0.5 dst={C2} dport=443 blocked by rule 4471"
    read = org.lead.ok("post", f"/v1/investigations/{inv_id}/findings/preview", json={"text": line})

    org.lead.ok(
        "post",
        f"/v1/investigations/{inv_id}/findings",
        json={"source": "Firewall", "text": line, "observables": [], "events": read["events"]},
    )

    assert read["events"][0]["kind"] == "connection"
    assert (state(org.lead, org.ws_id, "WKS-01"), state(org.lead, org.ws_id, C2)) == ("touched", "touched")
