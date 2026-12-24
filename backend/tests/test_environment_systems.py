"""A workspace's systems (SPEC 4.5, 2.17): how a value finds its system, discovery, bands, identifier
conflicts, merge, split, runs-on, merge suggestions, and the map states events give a system."""

from __future__ import annotations

from typing import Any

import pytest

from helpers import new_board
from small_org import SmallOrg

RUNS_ON_ITSELF = "That would make a system run on itself"


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


def _system(org: SmallOrg, label: str, *identifiers: tuple[str, str], **fields: Any) -> Any:
    body = {"label": label, "identifiers": [{"type": t, "value": v} for t, v in identifiers], **fields}
    return org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json=body)


def _hub(org: SmallOrg, system_id: str) -> Any:
    return org.lead.ok("get", f"/v1/systems/{system_id}")


def _board(org: SmallOrg) -> str:
    return str(
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})["investigation"][
            "id"
        ]
    )


def _event_to(org: SmallOrg, inv_id: str, target: dict[str, str], kind: str = "connection") -> Any:
    body = {"kind": kind, "target": target, "description_analyst": "Seen in the proxy log"}
    return org.lead.ok("post", f"/v1/investigations/{inv_id}/events", json=body)


def _systems(org: SmallOrg) -> dict[str, Any]:
    return {s["label"]: s for s in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/systems")}


@pytest.mark.parametrize(
    "target", [{"type": "host", "value": "web01.corp.local"}, {"type": "domain", "value": "WEB01"}]
)
def test_a_host_name_finds_its_system_by_fqdn_or_as_a_domain(org, target):
    web = _system(org, "WEB01", ("host", "WEB01"))

    event = _event_to(org, _board(org), target)

    assert event["target"]["system_id"] == web["id"]


def test_events_reports_and_action_targets_discover_systems(org):
    b = new_board(org.lead, org.ws_id)  # its event names WKS-OPS-11
    report_systems = {"systems": [{"type": "host", "value": "WKS-NEW-1", "role": "affected"}]}
    org.lead.ok("put", f"/v1/ttp-reports/{b['ttp']['id']}/systems", json=report_systems)

    org.lead.ok(
        "post",
        f"/v1/investigations/{b['id']}/action-requests",
        json={"action_key": "block_ip_firewall", "target": "203.0.113.9", "urgency": "routine"},
    )

    systems = _systems(org)
    assert [systems[label]["source"] for label in ("WKS-OPS-11", "WKS-NEW-1", "203.0.113.9")] == ["discovery"] * 3


@pytest.mark.parametrize(
    ("target", "band"),
    [
        ({"type": "ip", "value": "10.1.2.3"}, "blue"),
        ({"type": "ip", "value": "172.20.0.1"}, "blue"),
        ({"type": "ip", "value": "100.64.1.1"}, "blue"),
        ({"type": "ip", "value": "fd00::1"}, "blue"),
        ({"type": "ip", "value": "192.0.2.10"}, "grey"),
        ({"type": "ip", "value": "8.8.8.8"}, "grey"),
        ({"type": "host", "value": "WKS-9"}, "blue"),
        ({"type": "domain", "value": "evil.example"}, "grey"),
    ],
    ids=["private", "private-172", "shared", "unique-local", "documentation", "public", "machine-name", "domain"],
)
def test_a_discovered_system_is_banded_by_its_address_or_name(org, target, band):
    event = _event_to(org, _board(org), target)

    assert _hub(org, event["target"]["system_id"])["band"] == band


def test_an_inventory_system_is_blue_whatever_its_address(org):
    csv = b"hostname,ip\nEDGE-1,203.0.113.5\n"

    org.lead.ok(
        "post", f"/v1/workspaces/{org.ws_id}/environment/systems/import", files={"file": ("a.csv", csv, "text/csv")}
    )

    edge = _systems(org)["EDGE-1"]
    assert (edge["band"], edge["source"]) == ("blue", "cmdb")


def test_a_band_set_by_hand_is_audited_and_kept_when_subnets_change(org):
    marked = _system(org, "EXT", ("ip", "198.18.5.5"))
    left = _system(org, "EXT2", ("ip", "198.18.5.6"))
    org.lead.ok("patch", f"/v1/systems/{marked['id']}", json={"band": "red"})

    subnet = {"cidr": "198.18.0.0/15", "name": "Lab", "band": "blue"}
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/environment/subnets", json=subnet)

    assert (_hub(org, marked["id"])["band"], _hub(org, left["id"])["band"]) == ("red", "blue")
    audited = org.admin.ok("get", "/v1/admin/audit", params={"action": "system.reclassified"})
    assert [e["target_id"] for e in audited] == [marked["id"]]


def test_an_identifier_of_another_system_offers_the_merge(org):
    dc = _system(org, "DC-1", ("ip", "10.1.1.1"))
    fs = _system(org, "FS-1")

    r = org.lead.post(f"/v1/systems/{fs['id']}/identifiers", json={"type": "ip", "value": "10.1.1.1"})

    detail = r.json()["detail"]
    assert (r.status_code, detail["message"], detail["offer"], detail["system"]["id"]) == (
        409,
        "10.1.1.1 already identifies DC-1",
        "merge",
        dc["id"],
    )


@pytest.mark.parametrize(
    ("pick", "detail"),
    [("none", "Pick at least one identifier to move"), ("another-systems", "Pick identifiers of this system")],
)
def test_a_split_needs_identifiers_of_this_system(org, pick, detail):
    s = _system(org, "WKS-1", ("host", "WKS-1"), ("ip", "10.1.1.1"))
    other = _system(org, "WKS-2", ("host", "WKS-2"))
    picks = {"none": [], "another-systems": [_hub(org, other["id"])["identifiers"][0]["observable_id"]]}

    r = org.lead.post(f"/v1/systems/{s['id']}/split", json={"observable_ids": picks[pick]})

    assert (r.status_code, r.json()["detail"]) == (422, detail)


def test_a_split_makes_a_manual_system_of_the_same_kind(org):
    s = _system(org, "WKS-1", ("host", "WKS-1"), ("ip", "10.1.1.1"), kind="vm")
    ip = next(i["observable_id"] for i in _hub(org, s["id"])["identifiers"] if i["value"] == "10.1.1.1")

    org.lead.ok("post", f"/v1/systems/{s['id']}/split", json={"observable_ids": [ip]})

    new = _systems(org)["10.1.1.1"]
    assert (new["source"], new["kind"]) == ("manual", "vm")


def test_a_host_given_a_host_becomes_a_vm(org):
    esx = _system(org, "ESX-1", ("host", "ESX-1"))
    web = _system(org, "WEB-1", ("host", "WEB-1"))

    out = org.lead.ok("patch", f"/v1/systems/{web['id']}", json={"runs_on_id": esx["id"]})

    assert (web["kind"], out["kind"]) == ("host", "vm")


@pytest.mark.parametrize("through", ["itself", "its-guest"])
def test_a_system_cannot_run_on_itself(org, through):
    esx = _system(org, "ESX-1", ("host", "ESX-1"))
    web = _system(org, "WEB-1", ("host", "WEB-1"))
    org.lead.ok("patch", f"/v1/systems/{web['id']}", json={"runs_on_id": esx["id"]})
    host = {"itself": esx["id"], "its-guest": web["id"]}[through]

    r = org.lead.patch(f"/v1/systems/{esx['id']}", json={"runs_on_id": host})

    assert (r.status_code, r.json()["detail"]) == (422, RUNS_ON_ITSELF)


def test_merge_suggestions_name_short_names_and_resolutions(org):
    fqdn = _system(org, "web01.corp.local", ("host", "web01.corp.local"))
    short = _system(org, "WEB01", ("host", "WEB01"))
    named = _system(org, "evil", ("domain", "evil.example"))
    addressed = _system(org, "ip", ("ip", "203.0.113.7"))
    inv = _board(org)
    dom = org.lead.ok("post", f"/v1/investigations/{inv}/observables", json={"type": "domain", "value": "evil.example"})
    ip = org.lead.ok("post", f"/v1/investigations/{inv}/observables", json={"type": "ip", "value": "203.0.113.7"})
    org.lead.ok("post", f"/v1/observables/{dom['id']}/relations", json={"to_id": ip["id"], "verb": "resolves_to"})

    suggestions = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/systems/merge-suggestions")

    pairs = {frozenset(s["id"] for s in x["systems"]): x["reasons"] for x in suggestions}
    assert pairs == {
        frozenset({short["id"], fqdn["id"]}): ["WEB01 is the short name of web01.corp.local"],
        frozenset({named["id"], addressed["id"]}): ["evil.example resolves to 203.0.113.7"],
    }
    assert len(_systems(org)) == 4  # suggested, never applied


@pytest.mark.parametrize(
    ("kind", "state"), [("auth", "touched"), ("execution", "compromised"), ("connection", "touched")]
)
def test_map_states_follow_the_events(org, kind, state):
    body = {"kind": kind, "source": {"type": "host", "value": "WKS-1"}, "target": {"type": "host", "value": "SRV-1"}}

    org.lead.ok("post", f"/v1/investigations/{_board(org)}/events", json={**body, "description_analyst": "x"})

    nodes = {n["label"]: n["state"] for n in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["nodes"]}
    assert (nodes["SRV-1"], nodes["WKS-1"]) == (state, "touched")


def _states(org: SmallOrg, event: dict[str, Any]) -> dict[str, str]:
    """The map's node states, by name, after this one event."""
    org.lead.ok("post", f"/v1/investigations/{_board(org)}/events", json={**event, "description_analyst": "x"})
    return {n["label"]: n["state"] for n in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["nodes"]}


@pytest.mark.parametrize("end", ["source", "target"])
def test_a_credential_theft_on_a_machine_compromises_it(org, end):
    assert _states(org, {"kind": "credential", end: {"type": "host", "value": "WKS-1"}}) == {"WKS-1": "compromised"}


def test_a_credential_theft_between_two_machines_compromises_neither(org):
    """A Kerberoasted domain controller answered a request: nothing of the actor's runs on it."""
    ends = {"source": {"type": "host", "value": "WKS-1"}, "target": {"type": "host", "value": "DC-1"}}

    assert _states(org, {"kind": "credential", **ends}) == {"WKS-1": "touched", "DC-1": "touched"}
