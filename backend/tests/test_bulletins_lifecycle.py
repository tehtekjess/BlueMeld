"""Bulletins (SPEC 2, Bulletin): drafting by hand, by a fusion app, or from TTP reports; editing
a draft and its indicators; releasing it now or on a schedule to chosen workspaces. Starting a hunt
from one is in test_bulletins_hunts.py."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest

from bluemeld.db import utcnow

from conftest import UserClient
from helpers import new_board, outbox
from small_org import SmallOrg

NOT_FOUND = "The bulletin was not found"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def ivy(org: SmallOrg) -> UserClient:
    """An Intel analyst (not the lead)."""
    return org.person("ivy@other.test", [{"role": "intel"}])


def _draft(c: UserClient, **body: Any) -> Any:
    return c.post("/v1/intel/bulletins", json={"title": "Invoice lure", **body})


def _detail(org: SmallOrg, bul_id: str) -> Any:
    return org.intel_lead.ok("get", f"/v1/intel/bulletins/{bul_id}")


def _publish(c: UserClient, bul_id: str, **body: Any) -> Any:
    return c.post(f"/v1/intel/bulletins/{bul_id}/publish", json=body)


def _delivered(c: UserClient, ws_id: str) -> list[str]:
    return [b["id"] for b in c.ok("get", f"/v1/workspaces/{ws_id}/bulletins")]


# ---- drafting -----------------------------------------------------------------------------


def test_the_intel_cell_drafts_a_bulletin_with_techniques_and_indicators(org, ivy):
    r = _draft(
        ivy,
        body="Office documents spawning PowerShell",
        technique_ids=["t1566.001", "T1059.001"],
        indicators=[
            {"type": "domain", "value": "invoice-portal.example", "note": "landing page"},
            {"kind": "ip", "value": "203.0.113.44"},
            {"type": "ip", "value": ""},
        ],
        tlp="GREEN",
    )

    assert r.status_code == 201
    b = r.json()
    assert b["status"] == "draft" and b["tlp"] == "GREEN" and b["created_by_kind"] == "user"
    assert b["technique_ids"] == ["T1566.001", "T1059.001"]
    assert b["indicators"] == [
        {"type": "domain", "subtype": None, "value": "invoice-portal.example", "note": "landing page"},
        {"type": "ip", "subtype": None, "value": "203.0.113.44", "note": ""},
    ]


@pytest.mark.parametrize("title", ["", "   "], ids=["empty", "blank"])
def test_a_bulletin_needs_a_title(org, title):
    r = _draft(org.intel_lead, title=title)

    assert r.status_code == 422 and r.json()["detail"] == "A title is required"
    assert org.intel_lead.ok("get", "/v1/intel/bulletins") == []


@pytest.mark.parametrize("tlp", ["CLEAR", "AMBER+STRICT", "RED"])
def test_a_bulletin_takes_any_tlp_level(org, tlp):
    assert _draft(org.intel_lead, tlp=tlp).json()["tlp"] == tlp


@pytest.mark.parametrize("tlp", ["WHITE?", "amber", "PURPLE"])
def test_an_unknown_tlp_is_refused(org, tlp):
    r = _draft(org.intel_lead, tlp=tlp)

    assert (
        r.status_code == 422 and r.json()["detail"] == "The TLP must be one of CLEAR, GREEN, AMBER, AMBER+STRICT, RED"
    )


def test_workspaces_outside_the_organization_are_dropped(org):
    b = _draft(org.intel_lead, all_workspaces=False, workspace_ids=[org.ws_id, "ws_elsewhere"]).json()

    assert b["workspace_ids"] == [org.ws_id] and b["all_workspaces"] is False


@pytest.mark.parametrize("who", ["lead", "mgmt"], ids=["team lead", "management"])
def test_only_the_intel_cell_drafts(org, who):
    r = _draft(getattr(org, who))

    assert r.status_code == 403 and r.json()["detail"] == "Only the Intel cell can do this"


def test_only_the_intel_lead_names_the_source(org, ivy):
    created = _draft(ivy, source_note="A partner CERT").json()

    by_analyst = ivy.patch(f"/v1/intel/bulletins/{created['id']}", json={"name_source": True})
    by_lead = org.intel_lead.ok("patch", f"/v1/intel/bulletins/{created['id']}", json={"name_source": True})

    assert by_analyst.status_code == 403 and by_analyst.json()["detail"] == "Only the Intel lead can name the source"
    assert by_lead["name_source"] is True and by_lead["source_note"] == "A partner CERT"


def test_the_source_reports_are_replaced_by_an_edit(org):
    first, second = (
        new_board(org.lead, org.ws_id, title=t, host=h)["ttp"]["id"] for t, h in (("A", "WKS-1"), ("B", "WKS-2"))
    )
    created = _draft(org.intel_lead, source_ttp_report_ids=[first]).json()

    org.intel_lead.ok("patch", f"/v1/intel/bulletins/{created['id']}", json={"source_ttp_report_ids": [second]})

    assert [s["id"] for s in _detail(org, created["id"])["sources"]] == [second]


def test_an_edit_changes_only_what_it_sends(org):
    created = _draft(org.intel_lead, body="Body", technique_ids=["T1566"]).json()

    edited = org.intel_lead.ok("patch", f"/v1/intel/bulletins/{created['id']}", json={"what_to_look_for": "Macro docs"})

    assert edited["what_to_look_for"] == "Macro docs"
    assert (edited["title"], edited["body"], edited["technique_ids"]) == ("Invoice lure", "Body", ["T1566"])


# ---- a fusion app's drafts ----------------------------------------------------------------


@pytest.fixture
def fusion(org: SmallOrg) -> dict[str, str]:
    return org.bearer(org.api_client(["bulletins:draft"], name="Fusion app"))


def test_a_fusion_app_drafts_and_edits_its_own_bulletin(org, fusion):
    created = org.anon.post("/v1/intel/bulletins", headers=fusion, json={"title": "From the fusion app"})

    edited = org.anon.patch(f"/v1/intel/bulletins/{created.json()['id']}", headers=fusion, json={"body": "Details"})

    assert created.status_code == 201 and created.json()["created_by_kind"] == "client"
    assert edited.status_code == 200 and edited.json()["body"] == "Details"


def test_a_fusion_app_does_not_edit_the_intel_cells_drafts(org, fusion):
    theirs = _draft(org.intel_lead).json()

    r = org.anon.patch(f"/v1/intel/bulletins/{theirs['id']}", headers=fusion, json={"body": "Overwritten"})

    assert r.status_code == 403 and r.json()["detail"] == "Service accounts edit only their own drafts"


def test_a_fusion_app_does_not_set_source_reports(org, fusion):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]

    r = org.anon.post("/v1/intel/bulletins", headers=fusion, json={"title": "X", "source_ttp_report_ids": [ttp]})

    assert r.status_code == 403 and r.json()["detail"] == "Only the Intel cell can do this"


def test_a_service_account_without_bulletins_draft_may_not_draft(org):
    headers = org.bearer(org.api_client(["reports:read"]))

    r = org.anon.post("/v1/intel/bulletins", headers=headers, json={"title": "X"})

    assert r.status_code == 403 and r.json()["detail"] == "Only the Intel cell can do this"


# ---- drafting from TTP reports ------------------------------------------------------------


def _vet(org: SmallOrg, board: Any, value: str) -> None:
    obs = next(o for o in org.lead.ok("get", f"/v1/investigations/{board['id']}/observables") if o["value"] == value)
    org.intel_lead.ok("post", f"/v1/observables/{obs['id']}/ioc", json={"action": "yes", "note": "C2"})


def test_a_draft_from_one_report_takes_its_title_and_only_its_vetted_iocs(org):
    board = new_board(org.lead, org.ws_id)
    _vet(org, board, "198.51.100.99")

    b = org.intel_lead.ok("post", "/v1/intel/bulletins/from-ttp-reports", json={"ttp_report_ids": [board["ttp"]["id"]]})

    assert b["title"] == org.lead.ok("get", f"/v1/ttp-reports/{board['ttp']['id']}")["title"]
    assert b["technique_ids"] == ["T1071.001"] and b["tlp"] == "AMBER"
    assert [(i["value"], i["note"]) for i in b["indicators"]] == [("198.51.100.99", "C2")]


def test_a_draft_from_several_reports_lists_each_ioc_and_technique_once(org):
    one = new_board(org.lead, org.ws_id)
    two = new_board(org.lead, org.ws_id, title="Again", host="WKS-OPS-12")
    _vet(org, one, "198.51.100.99")

    b = org.intel_lead.ok(
        "post", "/v1/intel/bulletins/from-ttp-reports", json={"ttp_report_ids": [one["ttp"]["id"], two["ttp"]["id"]]}
    )

    assert b["title"] == "Activity across 2 reports" and b["technique_ids"] == ["T1071.001"]
    assert [i["value"] for i in b["indicators"]] == ["198.51.100.99"]


@pytest.mark.regression
def test_a_draft_from_the_same_report_named_twice_is_a_draft_from_that_report(org):
    """Regression: a report named twice in `ttp_report_ids` answered 500 (its source row was
    written twice)."""
    board = new_board(org.lead, org.ws_id)
    ttp_id = board["ttp"]["id"]

    r = org.intel_lead.post("/v1/intel/bulletins/from-ttp-reports", json={"ttp_report_ids": [ttp_id, ttp_id]})

    assert r.status_code == 201 and r.json()["title"] == org.lead.ok("get", f"/v1/ttp-reports/{ttp_id}")["title"]


def test_a_draft_from_reports_needs_at_least_one(org):
    r = org.intel_lead.post("/v1/intel/bulletins/from-ttp-reports", json={"ttp_report_ids": []})

    assert r.status_code == 422 and r.json()["detail"] == "Pick at least one TTP report"


# ---- drafting from an indicator file ------------------------------------------------------


@pytest.mark.regression
def test_importing_an_indicator_file_is_audited_against_the_new_bulletin(org):
    """Regression for KD-3: the audit row was written before the bulletin had an id, so it had no target."""
    iocs = b"type,value,note\nip,203.0.113.44,C2\ndomain,invoice-portal.example,landing page\n"

    b = org.intel_lead.ok("post", "/v1/bulletins/import", files={"file": ("iocs.csv", iocs, "text/csv")})

    entry = org.admin.ok("get", "/v1/admin/audit?action=bulletin.imported")[0]
    assert b["indicators"] == 2
    assert entry["target_type"] == "bulletin" and entry["target_id"] == b["id"] and entry["detail"] == {"count": 2}


def test_importing_an_indicator_file_skips_ips_that_are_not_addresses(org):
    iocs = b"type,value\nip,10.4.2.300\nip,10.4.2.0/33\nip,203.0.113.44\n"

    b = org.intel_lead.ok("post", "/v1/bulletins/import", files={"file": ("iocs.csv", iocs, "text/csv")})

    assert b["indicators"] == 1
    assert [i["value"] for i in _detail(org, b["id"])["indicators"]] == ["203.0.113.44"]


@pytest.mark.regression
def test_an_indicator_file_with_a_prefix_too_long_to_read_skips_that_ip(org):
    """Regression: an IP whose prefix had more than 4,300 digits (Python's limit for reading a
    number) made `validation.is_ip` raise, so the whole import failed instead of skipping that IP."""
    iocs = f"type,value\nip,10.4.2.5/{'1' * 5000}\nip,203.0.113.44\n".encode()

    b = org.intel_lead.ok("post", "/v1/bulletins/import", files={"file": ("iocs.csv", iocs, "text/csv")})

    assert b["indicators"] == 1


# ---- indicators -----------------------------------------------------------------------------

BAD_IP_DETAIL = "10.4.2.300 is not an IPv4 or IPv6 address, or a CIDR range"


@pytest.mark.regression
@pytest.mark.parametrize("key", ["type", "kind"])
def test_a_draft_refuses_an_ip_indicator_that_is_not_an_address(org, key):
    """Regression (found while fixing the observables' IP validation): bulletin indicators took
    "ip" values that are not addresses, such as 10.4.2.300."""
    r = _draft(org.intel_lead, indicators=[{key: "ip", "value": "10.4.2.300"}])

    assert (r.status_code, r.json()["detail"]) == (422, BAD_IP_DETAIL)
    assert org.intel_lead.ok("get", "/v1/intel/bulletins") == []


def test_an_edit_refuses_an_ip_indicator_that_is_not_an_address_and_changes_nothing(org):
    created = _draft(org.intel_lead, indicators=[{"type": "ip", "value": "203.0.113.44"}]).json()

    r = org.intel_lead.patch(
        f"/v1/intel/bulletins/{created['id']}",
        json={"title": "Renamed", "indicators": [{"type": "ip", "value": "10.4.2.300"}]},
    )

    assert (r.status_code, r.json()["detail"]) == (422, BAD_IP_DETAIL)
    kept = _detail(org, created["id"])
    assert (kept["title"], [i["value"] for i in kept["indicators"]]) == ("Invoice lure", ["203.0.113.44"])


@pytest.mark.parametrize(
    "indicator",
    [
        {"type": "ip", "value": "2001:db8::1"},
        {"type": "ip", "value": "10.4.2.0/24"},
        {"type": "ip", "value": "203.0.113[.]44"},
        {"type": "domain", "value": "10.4.2.300"},
    ],
    ids=["ipv6", "cidr", "defanged", "another-type"],
)
def test_a_draft_takes_valid_ip_indicators_and_other_types_as_written(org, indicator):
    r = _draft(org.intel_lead, indicators=[indicator])

    assert r.status_code == 201 and [i["value"] for i in r.json()["indicators"]] == [indicator["value"]]


# ---- deleting a draft ---------------------------------------------------------------------


def test_the_intel_cell_deletes_a_draft(org, ivy):
    created = _draft(org.intel_lead).json()

    r = ivy.delete(f"/v1/intel/bulletins/{created['id']}")

    assert r.status_code == 200 and org.intel_lead.get(f"/v1/intel/bulletins/{created['id']}").status_code == 404
    assert org.admin.ok("get", "/v1/admin/audit?action=bulletin.deleted")[0]["target_id"] == created["id"]


def test_a_published_bulletin_cannot_be_deleted(org):
    created = _draft(org.intel_lead, all_workspaces=True).json()
    _publish(org.intel_lead, created["id"])

    r = org.intel_lead.delete(f"/v1/intel/bulletins/{created['id']}")

    assert r.status_code == 409 and r.json()["detail"] == "Published bulletins cannot be deleted"


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", "/v1/intel/bulletins/bul_unknown"),
        ("patch", "/v1/intel/bulletins/bul_unknown"),
        ("delete", "/v1/intel/bulletins/bul_unknown"),
        ("post", "/v1/intel/bulletins/bul_unknown/publish"),
    ],
)
def test_an_unknown_bulletin_is_not_found(org, method, path):
    r = org.intel_lead.request(method.upper(), path, json={})

    assert r.status_code == 404 and r.json()["detail"] == NOT_FOUND


# ---- releasing ----------------------------------------------------------------------------


def test_publishing_delivers_to_the_chosen_workspaces_only(db, org):
    second = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": second}])
    created = _draft(org.intel_lead, all_workspaces=False, workspace_ids=[second]).json()

    out = _publish(org.intel_lead, created["id"]).json()

    assert out["status"] == "published" and out["published_at"]
    assert _delivered(lead2, second) == [created["id"]] and _delivered(org.lead, org.ws_id) == []
    sent = outbox(db, "bulletin.published")
    assert [o.payload["bulletin"]["workspaces"] for o in sent] == [1]


def test_publishing_to_every_workspace_reaches_each_team(org):
    second = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": second}])
    created = _draft(org.intel_lead, all_workspaces=True).json()

    _publish(org.intel_lead, created["id"])

    assert _delivered(lead2, second) == [created["id"]] and _delivered(org.lead, org.ws_id) == [created["id"]]
    assert {d["workspace_id"] for d in _detail(org, created["id"])["delivered_to"]} == {org.ws_id, second}


def test_a_bulletin_for_no_workspace_is_not_published(org):
    created = _draft(org.intel_lead, all_workspaces=False, workspace_ids=[]).json()

    r = _publish(org.intel_lead, created["id"])

    assert r.status_code == 422 and r.json()["detail"] == "Pick the workspaces to release to"
    assert _detail(org, created["id"])["status"] == "draft"


def test_a_published_bulletin_is_published_once_and_is_immutable(org):
    created = _draft(org.intel_lead, all_workspaces=True).json()
    _publish(org.intel_lead, created["id"])

    again = _publish(org.intel_lead, created["id"])
    edit = org.intel_lead.patch(f"/v1/intel/bulletins/{created['id']}", json={"title": "Changed"})

    assert again.status_code == 409 and again.json()["detail"] == "This bulletin is already published"
    assert edit.status_code == 409 and edit.json()["detail"] == "Published bulletins are immutable; compose a new one"


def test_a_time_already_past_publishes_now(org):
    created = _draft(org.intel_lead, all_workspaces=True).json()

    out = _publish(org.intel_lead, created["id"], scheduled_for=(utcnow() - timedelta(minutes=1)).isoformat()).json()

    assert out["status"] == "published" and _delivered(org.lead, org.ws_id) == [created["id"]]


def test_a_scheduled_bulletin_stays_editable_and_undelivered(org):
    created = _draft(org.intel_lead, all_workspaces=True).json()
    _publish(org.intel_lead, created["id"], scheduled_for=(utcnow() + timedelta(hours=1)).isoformat())

    edited = org.intel_lead.ok("patch", f"/v1/intel/bulletins/{created['id']}", json={"body": "Updated"})

    assert edited["status"] == "scheduled" and edited["body"] == "Updated"
    assert _delivered(org.lead, org.ws_id) == []


def test_only_the_intel_lead_publishes(org, ivy):
    created = _draft(ivy, all_workspaces=True).json()

    r = _publish(ivy, created["id"])

    assert r.status_code == 403 and r.json()["detail"] == "Only the Intel lead publishes bulletins"


# ---- naming the source and acknowledging (SPEC 2.11, 2.12) --------------------------------------


def test_a_named_source_is_shown_to_the_teams(org):
    bulletin = _draft(org.intel_lead, workspace_ids=[org.ws_id], source_note="Blue team 1").json()
    org.intel_lead.ok("patch", f"/v1/intel/bulletins/{bulletin['id']}", json={"name_source": True})

    _publish(org.intel_lead, bulletin["id"])

    delivered = next(
        b for b in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/bulletins") if b["id"] == bulletin["id"]
    )
    assert delivered["source_note"] == "Blue team 1"


def test_acknowledging_a_bulletin_is_audited_once(org):
    bulletin = _draft(org.intel_lead, all_workspaces=True).json()
    _publish(org.intel_lead, bulletin["id"])
    org.mgmt.ok("post", f"/v1/management/bulletins/{bulletin['id']}/acknowledge", json={"note": "Seen"})

    org.mgmt.ok("post", f"/v1/management/bulletins/{bulletin['id']}/acknowledge", json={})

    audited = org.admin.ok(
        "get", "/v1/admin/audit", params={"action": "bulletin.acknowledged", "target_id": bulletin["id"]}
    )
    assert len(audited) == 1
