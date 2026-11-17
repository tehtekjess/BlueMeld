"""Importing indicators (SPEC 4.20): a CSV, STIX or MISP file of IOCs into a workspace, or as a new
bulletin draft."""

from __future__ import annotations

import io
import json
from typing import Any

import pytest

from conftest import UserClient
from small_org import SmallOrg

UNREADABLE_JSON = "The file is not valid JSON (line 1, column 12)"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _file(name: str, data: str, mime: str = "text/csv") -> dict[str, Any]:
    return {"file": (name, io.BytesIO(data.encode()), mime)}


def _import(c: UserClient, ws_id: str, name: str, data: str, mime: str = "text/csv") -> Any:
    return c.ok("post", f"/v1/workspaces/{ws_id}/observables/import", files=_file(name, data, mime))


def _values(c: UserClient, ws_id: str) -> dict[tuple[str, str], Any]:
    return {(o["type"], o["value"]): o for o in c.ok("get", f"/v1/workspaces/{ws_id}/observables")}


# ---- IOCs into a workspace -----------------------------------------------------------------


def test_a_type_header_is_skipped_and_one_column_rows_are_searched(org):
    csv_text = "type,value\nip,198.51.100.70\nBeacon to evil-c2.example from 198.51.100.71\n"

    out = _import(org.lead, org.ws_id, "iocs.csv", csv_text)

    values = _values(org.lead, org.ws_id)
    assert out == {"parsed": 3, "created": 3}
    assert {("ip", "198.51.100.70"), ("domain", "evil-c2.example"), ("ip", "198.51.100.71")} <= set(values)
    assert ("type", "value") not in values


def test_rows_bluemeld_cannot_store_are_skipped_and_the_rest_imported(org):
    out = _import(org.lead, org.ws_id, "iocs.csv", "ip,10.4.2.300\nwizard,abc\nip,198.51.100.72\n")

    assert out == {"parsed": 3, "created": 1}
    assert set(_values(org.lead, org.ws_id)) == {("ip", "198.51.100.72")}


def test_a_value_twice_in_one_file_is_created_once(org):
    out = _import(org.lead, org.ws_id, "iocs.csv", "domain,evil.example\ndomain,EVIL.example\n")

    assert out == {"parsed": 2, "created": 1}


def test_stix_url_email_and_file_hash_observables_are_imported(org):
    sha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    bundle = {
        "type": "bundle",
        "objects": [
            {"type": "url", "value": "https://evil.example/a"},
            {"type": "email-addr", "value": "billing@evil.example"},
            {"type": "file", "name": "inv.exe", "hashes": {"SHA-256": sha256}},
            {"type": "ipv6-addr", "value": "2001:db8::1"},
            {"type": "malware", "name": "ignored"},
        ],
    }

    out = _import(org.lead, org.ws_id, "bundle.json", json.dumps(bundle), "application/json")

    assert out == {"parsed": 4, "created": 4}
    assert {t for t, _ in _values(org.lead, org.ws_id)} == {"url", "email", "hash", "ip"}


def test_imported_values_land_on_no_board(org):
    _import(org.lead, org.ws_id, "iocs.csv", "ip,198.51.100.73\n")

    assert [o["investigations"] for o in _values(org.lead, org.ws_id).values()] == [0]


def test_an_ioc_import_is_audited(org):
    _import(org.lead, org.ws_id, "iocs.csv", "ip,198.51.100.74\nip,10.4.2.300\n")

    entries = org.admin.ok("get", "/v1/admin/audit?action=observables.imported")
    assert [(e["target_id"], e["detail"]) for e in entries] == [(org.ws_id, {"count": 2, "created": 1})]


# ---- IOCs as a bulletin --------------------------------------------------------------------


def test_a_bulletin_import_reads_misp_and_titles_the_draft_after_the_file(org):
    event = {
        "Event": {
            "Attribute": [
                {"type": "ip-dst", "value": "203.0.113.45", "comment": "C2"},
                {"type": "x-unknown", "value": "q"},
            ]
        }
    }

    made = org.intel_lead.ok(
        "post", "/v1/bulletins/import", files=_file("feed.json", json.dumps(event), "application/json")
    )

    draft = org.intel_lead.ok("get", f"/v1/intel/bulletins/{made['id']}")
    assert made["indicators"] == 1
    assert (draft["title"], draft["status"]) == ("Imported indicators (feed.json)", "draft")
    assert [(i["type"], i["value"], i["note"]) for i in draft["indicators"]] == [("ip", "203.0.113.45", "C2")]


def test_a_bulletin_import_that_is_not_json_says_where_it_breaks(org):
    r = org.intel_lead.post("/v1/bulletins/import", files=_file("feed.json", '{"Event": [', "application/json"))

    assert r.status_code == 422 and r.json()["detail"] == UNREADABLE_JSON
