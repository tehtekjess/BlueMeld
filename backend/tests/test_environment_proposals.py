"""Reviewing and accepting an asset list's map proposal (SPEC Part 8, Environment and the Map proposal
review): a proposal is accepted once; a CSV with no header row is refused and its upload kept; rows
with neither a host name nor an address are skipped; an accepted row updates the system it names
instead of adding one; and an identifier that already names another system stays where it is."""

from __future__ import annotations

import io
from typing import Any

import pytest

from small_org import SmallOrg

DC = "hostname,ip,role\nDC-9,10.9.0.10,Domain controller\n"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _upload(org: SmallOrg, text: str) -> Any:
    files = {"file": ("cmdb.csv", io.BytesIO(text.encode()), "text/csv")}
    return org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/environment/uploads", files=files)


def _built(org: SmallOrg, text: str) -> Any:
    """Upload `text` as an asset list and build its proposal; returns the upload with its proposal."""
    return org.lead.ok("post", f"/v1/environment/uploads/{_upload(org, text)['id']}/build-map")


def _accept(org: SmallOrg, upload_id: str) -> Any:
    return org.lead.post(f"/v1/environment/uploads/{upload_id}/proposal/accept", json={})


def _systems(org: SmallOrg) -> list[Any]:
    return list(org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/systems"))


def _add_system(org: SmallOrg, label: str, kind: str, value: str) -> Any:
    body = {"label": label, "identifiers": [{"type": kind, "value": value}]}
    return org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json=body)


def _identifiers(system: Any) -> set[str]:
    return {i["value"] for i in system["identifiers"]}


def test_a_proposal_accepted_twice_is_refused_the_second_time(org):
    up = _built(org, DC)
    assert _accept(org, up["id"]).status_code == 200

    r = _accept(org, up["id"])

    assert (r.status_code, r.json()["detail"]) == (409, "This upload has no proposal to accept")
    assert [s["label"] for s in _systems(org)] == ["DC-9"]


def test_a_csv_without_a_header_row_is_refused_and_the_upload_kept(org):
    up = _upload(org, "")

    r = org.lead.post(f"/v1/environment/uploads/{up['id']}/build-map")

    assert (r.status_code, r.json()["detail"]) == (422, "The CSV has no header row")
    uploads = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/environment")["uploads"]
    assert [(u["id"], u["status"]) for u in uploads] == [(up["id"], "uploaded")]


def test_proposal_rows_with_neither_a_host_name_nor_an_address_are_skipped(org):
    up = _built(org, "hostname,ip,role\n,,Printer\nDC-9,10.9.0.10,Domain controller\n")

    result = _accept(org, up["id"]).json()

    assert [h["hostname"] for h in up["proposal"]["hosts"]] == ["DC-9"]
    assert result["systems_created"] == 1 and [s["label"] for s in _systems(org)] == ["DC-9"]


def test_an_accepted_row_updates_the_system_its_host_name_names(org):
    known = _add_system(org, "DC-9", "host", "DC-9")
    up = _built(org, DC)

    result = _accept(org, up["id"]).json()

    [system] = _systems(org)
    assert result["systems_created"] == 0 and system["id"] == known["id"]
    assert system["role"] == "Domain controller" and _identifiers(system) == {"DC-9", "10.9.0.10"}


def test_an_accepted_row_updates_the_system_its_address_names_and_names_it(org):
    known = _add_system(org, "", "ip", "10.9.0.10")
    up = _built(org, DC)

    result = _accept(org, up["id"]).json()

    [system] = _systems(org)
    assert result["systems_created"] == 0 and system["id"] == known["id"]
    assert (system["label"], system["role"]) == ("DC-9", "Domain controller")
    assert _identifiers(system) == {"DC-9", "10.9.0.10"}


def test_an_accepted_row_whose_address_names_another_system_leaves_it_there(org):
    by_name = _add_system(org, "DC-9", "host", "DC-9")
    by_address = _add_system(org, "Old DC", "ip", "10.9.0.10")
    up = _built(org, DC)

    result = _accept(org, up["id"]).json()

    systems = {s["id"]: s for s in _systems(org)}
    assert result["systems_created"] == 0 and set(systems) == {by_name["id"], by_address["id"]}
    assert _identifiers(systems[by_name["id"]]) == {"DC-9"}
    assert _identifiers(systems[by_address["id"]]) == {"10.9.0.10"}
