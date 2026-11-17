"""Versions for every reader (SPEC 2, Version): the list and its filters, and a version's replay
for people and for API clients."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest

from bluemeld.db import utcnow

from helpers import new_board, prepare_version, to_management
from small_org import SmallOrg, connection


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def versions(org) -> dict[str, Any]:
    """Two versions with Management: `beacon` (the default actor), then `spray`, which the Intel
    cell attributed to VPN SPRAYER."""
    beacon = to_management(org.lead, org.intel_lead, new_board(org.lead, org.ws_id)["ttp"]["id"])
    actor = org.intel_lead.ok("post", "/v1/threat-actors", json={"name": "VPN SPRAYER", "kind": "named"})
    ttp = new_board(org.lead, org.ws_id, title="Spray", host="WKS-OPS-12", ip="198.51.100.98")["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")
    org.intel_lead.ok("patch", f"/v1/ttp-reports/{ttp}", json={"threat_actor_id": actor["id"]})
    prepare_version(org.intel_lead, ttp)
    spray = org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{ttp}/forward")["version"]
    return {"beacon": beacon, "spray": spray, "actor": actor}


def _ids(org: SmallOrg, **params: str) -> list[str]:
    return [v["id"] for v in org.intel_lead.ok("get", "/v1/versions", params=params)]


def test_versions_are_listed_newest_first(org, versions):
    assert _ids(org) == [versions["spray"]["id"], versions["beacon"]["id"]]


@pytest.mark.parametrize(
    ("state", "kept"),
    [("accepted", ["beacon"]), ("pending", ["spray"]), ("pending,accepted", ["spray", "beacon"]), ("returned", [])],
)
def test_versions_filter_by_state(org, versions, state, kept):
    org.mgmt.ok("post", f"/v1/management/versions/{versions['beacon']['id']}/accept")

    assert _ids(org, state=state) == [versions[k]["id"] for k in kept]


def test_versions_filter_by_workspace(org, versions):
    other = org.workspace("Second team")

    assert len(_ids(org, workspace_id=org.ws_id)) == 2 and _ids(org, workspace_id=other) == []


def test_versions_filter_by_actor(org, versions):
    assert _ids(org, actor_id=versions["actor"]["id"]) == [versions["spray"]["id"]]


def test_versions_filter_by_creation_time(org, versions):
    since = versions["beacon"]["created_at"]
    later = (utcnow() + timedelta(hours=1)).isoformat()

    assert len(_ids(org, since=since)) == 2 and _ids(org, since=later) == []


def test_a_team_reads_its_versions_but_another_team_does_not(org, versions):
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": org.workspace("Second team")}])

    assert len(org.lead.ok("get", "/v1/versions")) == 2
    assert lead2.ok("get", "/v1/versions") == []


def test_management_reads_only_the_evidence_marked_for_it(org, versions):
    ver = versions["beacon"]["id"]

    team = org.lead.ok("get", f"/v1/versions/{ver}")
    management = org.mgmt.ok("get", f"/v1/versions/{ver}")

    assert [e["caption"] for e in team["snapshot"]["evidence"]] == ["proxy log"]
    assert management["snapshot"]["evidence"] == []
    assert management["history"][0]["id"] == ver


# ---- a version's replay -------------------------------------------------------------------


def test_the_team_replays_a_version_and_the_replay_is_audited(org, versions):
    ver = versions["beacon"]

    doc = org.lead.ok("get", f"/v1/versions/{ver['id']}/replay")

    assert doc["version_id"] == ver["id"] and doc["steps"]
    entry = org.admin.ok("get", "/v1/admin/audit?action=version.replayed")[0]
    assert entry["target_id"] == ver["id"] and entry["actor_name"] == "Other Investigator"


@pytest.mark.parametrize("scopes", [["reports:read"], ["reports:read", "events:read"]])
def test_an_api_client_reading_reports_replays_a_version(org, versions, scopes):
    headers = org.bearer(org.api_client(scopes))

    r = org.anon.get(f"/v1/versions/{versions['beacon']['id']}/replay", headers=headers)

    assert r.status_code == 200 and r.json()["version_id"] == versions["beacon"]["id"]


def test_an_api_client_without_reports_read_finds_no_version(org, versions):
    headers = org.bearer(org.api_client(["events:read", "feed:read"]))

    r = org.anon.get(f"/v1/versions/{versions['beacon']['id']}/replay", headers=headers)

    assert r.status_code == 404


def test_another_team_finds_no_version_to_replay(org, versions):
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": org.workspace("Second team")}])

    assert lead2.get(f"/v1/versions/{versions['beacon']['id']}/replay").status_code == 404


# ---- what a version freezes, and what it grants (SPEC 4.15) ---------------------------------

SNAPSHOT_KEYS = {
    "key",
    "technique",
    "tactic",
    "title",
    "behavior",
    "management_text",
    "first_seen",
    "last_seen",
    "precision",
    "confidence",
    "threat_actor",
    "attribution_confidence",
    "attribution_rationale",
    "intel_assessment",
    "template_values",
    "systems",
    "observables",
    "evidence",
    "events",
    "investigations",
    "fields",
    "waived_gaps",
    "workspace",
    "investigation",
    "counts",
}


def _thumbnails(doc: Any) -> list[str]:
    return [t["id"] for s in doc["steps"] for t in s["card"].get("evidence_thumbs", [])]


def test_a_version_snapshot_freezes_what_management_reads(org):
    b = new_board(org.lead, org.ws_id)

    version = to_management(org.lead, org.intel_lead, b["ttp"]["id"])

    snapshot = org.lead.ok("get", f"/v1/versions/{version['id']}")["snapshot"]
    assert SNAPSHOT_KEYS <= set(snapshot)
    assert (snapshot["investigation"]["id"], snapshot["workspace"]["id"], snapshot["counts"]["events"]) == (
        b["id"],
        org.ws_id,
        1,
    )
    assert not any("text" in e for e in snapshot["evidence"])
    assert all("field_label" in o and "ioc" in o for o in snapshot["observables"])


def test_a_waived_gap_is_frozen_with_its_reason(org):
    tid = new_board(org.lead, org.ws_id)["ttp"]["id"]
    stored = org.lead.ok("post", f"/v1/ttp-reports/{tid}/check")["stored_gaps"]
    rubric = next(g for g in stored if not g["blocking"])
    org.lead.ok("post", f"/v1/ttp-reports/{tid}/gaps/{rubric['id']}/waive", json={"reason": "No capture"})

    version = to_management(org.lead, org.intel_lead, tid)

    snapshot = org.lead.ok("get", f"/v1/versions/{version['id']}")["snapshot"]
    assert {"code": rubric["code"], "text": rubric["text"], "reason": "No capture"} in snapshot["waived_gaps"]


def test_a_version_grants_management_the_board_of_a_cited_event(org):
    origin = new_board(org.lead, org.ws_id)
    other = new_board(org.lead, org.ws_id, title="Other board", complete=False)
    cited = connection(org.lead, other["id"], "2026-09-20T11:00:00Z", "WKS-OPS-11")
    org.lead.ok("post", f"/v1/ttp-reports/{origin['ttp']['id']}/events", json={"id": cited["id"]})
    before = org.mgmt.get(f"/v1/management/investigations/{other['id']}").status_code

    to_management(org.lead, org.intel_lead, origin["ttp"]["id"])

    assert (before, org.mgmt.get(f"/v1/management/investigations/{other['id']}").status_code) == (404, 200)


def test_a_version_replay_is_drawn_on_the_map_as_it_stood(org):
    version = to_management(org.lead, org.intel_lead, new_board(org.lead, org.ws_id)["ttp"]["id"])
    later = {"label": "LATER-01", "identifiers": [{"type": "host", "value": "LATER-01"}]}
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json=later)

    doc = org.lead.ok("get", f"/v1/versions/{version['id']}/replay")

    assert "LATER-01" not in {n.get("label") for n in doc["nodes"]}


def _system_in(org: SmallOrg, label: str, subnet: Any) -> Any:
    body = {"label": label, "identifiers": [{"type": "host", "value": label}], "subnet_id": subnet["id"]}
    return org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json=body)


def _map_with_bystanders(org: SmallOrg) -> tuple[Any, Any]:
    """WKS-OPS-11 in the Operations subnet, which the next board's event touches, beside two
    systems no event touches: WKS-OPS-12 in the same subnet and DC-01 in Servers. Returns the
    Operations subnet and WKS-OPS-11."""
    subnets = f"/v1/workspaces/{org.ws_id}/environment/subnets"
    ops = org.lead.ok("post", subnets, json={"cidr": "10.4.2.0/24", "name": "Operations"})
    servers = org.lead.ok("post", subnets, json={"cidr": "10.4.1.0/24", "name": "Servers"})
    touched = _system_in(org, "WKS-OPS-11", ops)
    _system_in(org, "WKS-OPS-12", ops)
    _system_in(org, "DC-01", servers)
    return ops, touched


def _labels(doc: Any) -> set[str]:
    return {n["label"] for n in doc["nodes"]}


def test_a_version_replay_carries_only_the_systems_its_events_touch_with_their_subnets(org):
    ops, touched = _map_with_bystanders(org)
    board = new_board(org.lead, org.ws_id)  # its event: WKS-OPS-11 to 198.51.100.99
    org.lead.ok("post", f"/v1/ttp-reports/{board['ttp']['id']}/submit")
    prepare_version(org.intel_lead, board["ttp"]["id"])
    preview = org.intel_lead.ok("get", f"/v1/intel/ttp-reports/{board['ttp']['id']}/replay-preview")
    version = org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{board['ttp']['id']}/forward")["version"]

    doc = org.mgmt.ok("get", f"/v1/management/versions/{version['id']}/replay")

    labels = _labels(doc)
    assert "WKS-OPS-11" in labels and not labels & {"WKS-OPS-12", "DC-01"}
    assert [s["id"] for s in doc["subnets"]] == [ops["id"]]
    assert {n["id"] for n in doc["nodes"]} >= {touched["id"]}
    assert _labels(preview) == labels  # the preview shows what the version will


def test_actor_and_brief_replays_carry_only_the_systems_their_versions_touch(org):
    ops, _ = _map_with_bystanders(org)
    actor = org.intel_lead.ok("post", "/v1/threat-actors", json={"name": "BEACON CREW", "kind": "cluster"})
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")
    zone = {"threat_actor_id": actor["id"], "attribution_confidence": "likely", "attribution_rationale": "Same C2."}
    org.intel_lead.ok("patch", f"/v1/intel/ttp-reports/{ttp}", json=zone)
    prepare_version(org.intel_lead, ttp)
    version = org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{ttp}/forward")["version"]
    org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept")
    org.intel_lead.ok("put", f"/v1/intel/threat-actors/{actor['id']}/brief", json={"brief_text": "Beacons to C2."})
    brief = org.intel_lead.ok(
        "post", f"/v1/intel/threat-actors/{actor['id']}/brief/publish", json={"change_note": "First brief."}
    )

    live = org.mgmt.ok("get", f"/v1/threat-actors/{actor['id']}/replay")
    frozen = org.mgmt.ok("get", f"/v1/actor-brief-versions/{brief['id']}/replay")

    for replay in (live, frozen):
        [enclave] = replay["enclaves"]
        assert "WKS-OPS-11" in _labels(enclave["keyframes"])
        assert not _labels(enclave["keyframes"]) & {"WKS-OPS-12", "DC-01"}
        assert [s["id"] for s in enclave["keyframes"]["subnets"]] == [ops["id"]]


def test_a_version_replay_shows_no_thumbnail_of_hidden_evidence(org):
    version = to_management(org.lead, org.intel_lead, new_board(org.lead, org.ws_id)["ttp"]["id"])

    doc = org.lead.ok("get", f"/v1/versions/{version['id']}/replay")

    assert _thumbnails(doc) == []


def test_a_version_replay_shows_thumbnails_of_management_visible_evidence(org):
    b = new_board(org.lead, org.ws_id)
    org.intel_lead.ok("patch", f"/v1/evidence/{b['evidence']['id']}", json={"management_visible": True})
    version = to_management(org.lead, org.intel_lead, b["ttp"]["id"])

    doc = org.lead.ok("get", f"/v1/versions/{version['id']}/replay")

    assert _thumbnails(doc) == [b["evidence"]["id"]]


# ---- making a version (SPEC 2.8) ----------------------------------------------------------------


@pytest.fixture
def intel_only(org: SmallOrg) -> SmallOrg:
    """The organization with the Intel cell as its only stage: the Intel forward makes the version."""
    org.admin.ok(
        "put", "/v1/admin/pipeline", json={"stages": [{"key": "intel", "kind": "internal", "owner_role": "intel"}]}
    )
    return org


def _only_version(org: SmallOrg, ttp_id: str) -> Any:
    [version] = org.lead.ok("get", f"/v1/ttp-reports/{ttp_id}/versions")
    return version


def test_a_version_made_without_the_check_is_amber_and_called_initial(intel_only):
    ttp = new_board(intel_only.lead, intel_only.ws_id)["ttp"]["id"]
    intel_only.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")

    intel_only.intel_lead.ok("post", f"/v1/intel/ttp-reports/{ttp}/forward")

    version = _only_version(intel_only, ttp)
    assert (version["tlp"], version["change_note"], version["state"]) == ("AMBER", "Initial version", "accepted")


def test_a_version_made_without_the_check_takes_the_reports_tlp(intel_only):
    ttp = new_board(intel_only.lead, intel_only.ws_id)["ttp"]["id"]
    intel_only.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")
    intel_only.intel_lead.ok("patch", f"/v1/intel/ttp-reports/{ttp}", json={"tlp": "GREEN"})

    intel_only.intel_lead.ok("post", f"/v1/intel/ttp-reports/{ttp}/forward")

    assert _only_version(intel_only, ttp)["tlp"] == "GREEN"


def test_a_version_is_titled_by_key_and_title_and_resets_the_draft(org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]
    report = org.lead.ok("get", f"/v1/ttp-reports/{ttp['id']}")

    version = to_management(org.lead, org.intel_lead, ttp["id"], tlp="GREEN")

    draft = org.intel_lead.ok("get", f"/v1/intel/ttp-reports/{ttp['id']}/version-draft")
    assert version["title"] == f"{report['key']} {report['title']}"
    assert (draft["tlp"], draft["change_note"]) == ("GREEN", "")


def test_reading_a_version_in_the_management_portal_is_audited(org):
    version = to_management(org.lead, org.intel_lead, new_board(org.lead, org.ws_id)["ttp"]["id"])

    org.mgmt.ok("get", f"/v1/management/versions/{version['id']}")

    audited = org.admin.ok("get", "/v1/admin/audit", params={"action": "version.read", "target_id": version["id"]})
    assert len(audited) == 1
