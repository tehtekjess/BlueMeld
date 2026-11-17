"""Shared-network propagation: when a team's system and its COP system are one
machine, containment, new identifiers and merges on one team's system reach the COP and every
other team's linked system. In separate enclaves nothing propagates."""

from __future__ import annotations

import io
import re
from dataclasses import dataclass
from typing import Any

import pytest

from bluemeld import realtime
from bluemeld.environment.models import COP_CONTAINED_AT, System

from conftest import UserClient
from helpers import new_board, to_management
from small_org import SmallOrg

CMDB = b"hostname,ip\nFS-01,10.4.1.10\nWKS-02,10.4.2.20\n"


@dataclass
class Lan:
    """Two teams that imported one COP release naming FS-01 and WKS-02."""

    org: SmallOrg
    ws1: str
    ws2: str
    lead2: UserClient

    def system(self, ws: str, label: str) -> Any:
        c = self.org.lead if ws == self.ws1 else self.lead2
        return next(s for s in c.ok("get", f"/v1/workspaces/{ws}/systems") if s["label"] == label)

    def values(self, ws: str, label: str) -> set[str]:
        return {i["value"] for i in self.system(ws, label)["identifiers"]}

    def cop(self) -> dict[str, Any]:
        return {s["label"]: s for s in self.org.intel_lead.ok("get", "/v1/cop/systems")}

    def cop_values(self, label: str) -> set[str]:
        return {i["value"] for i in self.cop()[label]["identifiers"]}


def _network(org: SmallOrg, model: str) -> None:
    org.admin.ok("put", "/v1/admin/organization", json={"settings": {"network_model": model}})


def _lan(org: SmallOrg, model: str) -> Lan:
    ws2 = org.workspace("Blue team 2")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])
    _network(org, model)
    org.admin.post("/v1/cop/build", files={"file": ("cmdb.csv", io.BytesIO(CMDB), "text/csv")})
    release = org.intel_lead.ok(
        "post",
        "/v1/intel/cop/releases",
        json={"title": "COP v1", "layers": ["baseline"], "workspace_ids": [org.ws_id, ws2]},
    )
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/cop/releases/{release['id']}/import", json={"all": True})
    lead2.ok("post", f"/v1/workspaces/{ws2}/cop/releases/{release['id']}/import", json={"all": True})
    return Lan(org, org.ws_id, ws2, lead2)


@pytest.fixture
def lan(app, db) -> Lan:
    return _lan(SmallOrg(app, db), "shared_network")


@pytest.fixture
def enclaves(app, db) -> Lan:
    return _lan(SmallOrg(app, db), "separate_enclaves")


def _identify(lan: Lan, label: str, type_: str, value: str) -> Any:
    s = lan.system(lan.ws1, label)
    return lan.org.lead.post(f"/v1/systems/{s['id']}/identifiers", json={"type": type_, "value": value})


def _contain(lan: Lan, host: str) -> None:
    """Team 1's lead asks to isolate the host; Intel endorses, Management approves, Gold contains it."""
    org = lan.org
    board = org.lead.ok("post", f"/v1/workspaces/{lan.ws1}/investigations", json={"title": f"Contain {host}"})
    ar = org.lead.ok(
        "post",
        f"/v1/investigations/{board['investigation']['id']}/action-requests",
        json={"action_key": "isolate_host_edr", "target": host, "urgency": "urgent"},
    )
    org.intel_lead.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={})
    org.mgmt.ok("post", f"/v1/action-requests/{ar['id']}/approve", json={})
    org.mgmt.ok("post", f"/v1/gold/tasks/{ar['id']}/executed", json={"outcome": "contained"})


def _state(c: UserClient, ws: str, label: str) -> Any:
    return {n["label"]: n["state"] for n in c.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}[label]


# ---- containment --------------------------------------------------------------------------


def test_containing_a_linked_system_marks_the_other_teams_copy_contained(lan):
    _contain(lan, "FS-01")

    assert _state(lan.lead2, lan.ws2, "FS-01") == "contained"
    assert _state(lan.lead2, lan.ws2, "WKS-02") == "untouched"
    entry = lan.org.admin.ok("get", "/v1/admin/audit?action=cop.containment_propagated")[0]
    assert entry["target_id"] == lan.cop()["FS-01"]["id"]


@pytest.mark.regression
def test_containment_that_reaches_another_team_records_its_time_in_z(lan, db):
    """Regression: the time kept on each linked system ended in "+00:00", unlike every other time."""
    _contain(lan, "FS-01")

    other = db.get(System, lan.system(lan.ws2, "FS-01")["id"])

    assert other is not None and re.fullmatch(r"\d{4}-\d{2}-\d{2}T[\d:.]+Z", other.cop_synced[COP_CONTAINED_AT])


def test_containing_a_system_outside_the_cop_reaches_no_other_team(lan):
    lan.org.lead.ok("post", f"/v1/workspaces/{lan.ws1}/systems", json={"label": "LAB-PC"})

    _contain(lan, "LAB-PC")

    assert _state(lan.org.lead, lan.ws1, "LAB-PC") == "contained"
    assert lan.org.admin.ok("get", "/v1/admin/audit?action=cop.containment_propagated") == []


def test_containment_reaching_another_team_says_so_on_its_map_and_refreshes_it(lan, monkeypatch):
    sent: list[tuple[str, Any]] = []
    monkeypatch.setattr(realtime.bus, "broadcast", lambda topic, payload: sent.append((topic, payload)))

    _contain(lan, "FS-01")

    node = next(n for n in lan.lead2.ok("get", f"/v1/workspaces/{lan.ws2}/map")["nodes"] if n["label"] == "FS-01")
    assert node["contained_via_cop"] is True
    assert (f"ws:{lan.ws2}", {"type": "map"}) in sent


def test_in_separate_enclaves_containment_stays_with_the_team(enclaves):
    _contain(enclaves, "FS-01")

    assert _state(enclaves.lead2, enclaves.ws2, "FS-01") == "untouched"
    assert enclaves.org.admin.ok("get", "/v1/admin/audit?action=cop.containment_propagated") == []


@pytest.mark.parametrize("model", ["separate_enclaves", "shared_network"])
def test_containing_a_linked_system_marks_the_cop_machine_contained(app, db, model):
    lan = _lan(SmallOrg(app, db), model)

    _contain(lan, "FS-01")

    nodes = {n["label"]: n["state"] for n in lan.org.intel_lead.ok("get", "/v1/cop/map")["nodes"]}
    assert (nodes["FS-01"], nodes["WKS-02"]) == ("contained", "untouched")


def test_a_shared_network_without_cop_systems_replays_an_actor_per_enclave(app, db):
    org = SmallOrg(app, db)
    _network(org, "shared_network")
    version = to_management(org.lead, org.intel_lead, new_board(org.lead, org.ws_id)["ttp"]["id"])
    org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept", json={})
    actor = org.intel_lead.ok("get", "/v1/threat-actors")[0]

    replay = org.intel_lead.ok("get", f"/v1/threat-actors/{actor['id']}/replay")

    assert (replay["mode"], len(replay["enclaves"])) == ("per_enclave", 1)


# ---- identifiers --------------------------------------------------------------------------


def test_a_new_identifier_names_the_cop_machine_and_the_other_teams_copy(lan):
    r = _identify(lan, "FS-01", "mac", "00:1a:2b:3c:4d:5e")

    assert r.status_code == 200
    assert "00:1a:2b:3c:4d:5e" in lan.cop_values("FS-01")
    assert "00:1a:2b:3c:4d:5e" in lan.values(lan.ws2, "FS-01")


def test_an_identifier_of_another_cop_machine_goes_no_further(lan):
    wks = lan.cop()["WKS-02"]
    lan.org.intel_lead.ok(
        "patch", f"/v1/cop/systems/{wks['id']}", json={"identifiers": [{"type": "ip", "value": "10.4.2.21"}]}
    )

    r = _identify(lan, "FS-01", "ip", "10.4.2.21")

    assert r.status_code == 200 and "10.4.2.21" in lan.values(lan.ws1, "FS-01")  # the team keeps it
    assert "10.4.2.21" not in lan.cop_values("FS-01") and "10.4.2.21" in lan.cop_values("WKS-02")
    assert "10.4.2.21" not in lan.values(lan.ws2, "FS-01")


def test_an_identifier_another_system_of_the_other_team_holds_stays_there(lan):
    old = lan.lead2.ok(
        "post",
        f"/v1/workspaces/{lan.ws2}/systems",
        json={"label": "OLD-PC", "identifiers": [{"type": "mac", "value": "00:1a:2b:3c:4d:5f"}]},
    )

    r = _identify(lan, "FS-01", "mac", "00:1a:2b:3c:4d:5f")

    assert r.status_code == 200 and "00:1a:2b:3c:4d:5f" in lan.cop_values("FS-01")
    assert "00:1a:2b:3c:4d:5f" not in lan.values(lan.ws2, "FS-01")
    assert "00:1a:2b:3c:4d:5f" in lan.values(lan.ws2, old["label"])


def test_in_separate_enclaves_a_new_identifier_stays_with_the_team(enclaves):
    _identify(enclaves, "FS-01", "mac", "00:1a:2b:3c:4d:60")

    assert "00:1a:2b:3c:4d:60" not in enclaves.cop_values("FS-01")
    assert "00:1a:2b:3c:4d:60" not in enclaves.values(enclaves.ws2, "FS-01")


# ---- merges -------------------------------------------------------------------------------


def _merge(lan: Lan, survivor: str, other: str) -> Any:
    s, o = lan.system(lan.ws1, survivor), lan.system(lan.ws1, other)
    return lan.org.lead.ok("post", f"/v1/systems/{s['id']}/merge", json={"system_ids": [o["id"]]})


def test_merging_two_linked_systems_merges_their_cop_machines(lan):
    wks2 = lan.system(lan.ws2, "WKS-02")

    _merge(lan, "FS-01", "WKS-02")

    cop = lan.cop()
    assert set(cop) == {"FS-01"}  # WKS-02 is retired into FS-01
    assert {"10.4.1.10", "10.4.2.20", "WKS-02"} <= lan.cop_values("FS-01")
    assert wks2["id"] in {s["system_id"] for s in cop["FS-01"]["linked"]}  # team 2's copy follows
    entry = lan.org.admin.ok("get", "/v1/admin/audit?action=cop.merged")[0]
    assert entry["detail"] == {"into": cop["FS-01"]["id"]}


def test_a_survivor_outside_the_cop_takes_the_merged_systems_link(lan):
    new_pc = lan.org.lead.ok("post", f"/v1/workspaces/{lan.ws1}/systems", json={"label": "NEW-PC"})

    _merge(lan, "NEW-PC", "WKS-02")

    linked = {s["system_id"] for s in lan.cop()["WKS-02"]["linked"]}
    assert new_pc["id"] in linked and set(lan.cop()) == {"FS-01", "WKS-02"}


def test_merging_in_a_system_outside_the_cop_retires_nothing(lan):
    lan.org.lead.ok("post", f"/v1/workspaces/{lan.ws1}/systems", json={"label": "SPARE-PC"})

    _merge(lan, "FS-01", "SPARE-PC")

    assert set(lan.cop()) == {"FS-01", "WKS-02"}
    assert lan.org.admin.ok("get", "/v1/admin/audit?action=cop.merged") == []


def test_merging_two_systems_of_one_cop_machine_retires_nothing(lan):
    alias = lan.org.lead.ok("post", f"/v1/workspaces/{lan.ws1}/systems", json={"label": "FS-01-ALIAS"})
    lan.org.intel_lead.ok(
        "post", "/v1/cop/links", json={"system_id": alias["id"], "cop_system_id": lan.cop()["FS-01"]["id"]}
    )

    _merge(lan, "FS-01", "FS-01-ALIAS")

    assert set(lan.cop()) == {"FS-01", "WKS-02"}
    assert lan.org.admin.ok("get", "/v1/admin/audit?action=cop.merged") == []


def test_in_separate_enclaves_a_merge_leaves_the_cop_alone(enclaves):
    _merge(enclaves, "FS-01", "WKS-02")

    assert set(enclaves.cop()) == {"FS-01", "WKS-02"}
    assert "WKS-02" not in enclaves.cop_values("FS-01")
