"""Environment uploads (SPEC 2.16): which files a team may upload as a diagram or an asset list. A
diagram's declared type and its first bytes must both say PNG, JPEG or PDF."""

from __future__ import annotations

import io
from typing import Any

import pytest

from small_org import SmallOrg

PNG = b"\x89PNG\r\n\x1a\n-network-diagram-"
JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF-network-diagram-"
PDF = b"%PDF-1.7 network diagram"
BMP = b"BM6\x00\x00\x00network diagram"
REFUSED = "Diagrams are PNG, JPG, or PDF; asset lists are CSV"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _upload(org: SmallOrg, name: str, data: bytes, mime: str) -> Any:
    return org.lead.post(
        f"/v1/workspaces/{org.ws_id}/environment/uploads", files={"file": (name, io.BytesIO(data), mime)}
    )


def _stored(org: SmallOrg) -> list[str]:
    return [u["filename"] for u in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/environment")["uploads"]]


@pytest.mark.parametrize(
    ("name", "data", "mime"),
    [("net.png", PNG, "image/png"), ("net.jpg", JPEG, "image/jpeg"), ("net.pdf", PDF, "application/pdf")],
    ids=["png", "jpeg", "pdf"],
)
def test_a_png_jpeg_or_pdf_is_stored_as_a_diagram(org, name, data, mime):
    r = _upload(org, name, data, mime)

    assert r.status_code == 201 and r.json()["kind"] == "diagram"
    assert _stored(org) == [name]


def test_an_asset_list_is_stored_whatever_its_first_bytes(org):
    r = _upload(org, "hosts.csv", b"hostname,ip\nDC-9,10.9.0.10\n", "text/csv")

    assert r.status_code == 201 and r.json()["kind"] == "asset_list"


@pytest.mark.regression
@pytest.mark.parametrize(
    ("name", "data", "mime"),
    [
        ("net.bmp", BMP, "image/bmp"),
        ("net.gif", b"GIF89a network diagram", "image/gif"),
        ("net.svg", b"<svg xmlns='http://www.w3.org/2000/svg'/>", "image/svg+xml"),
        ("net.tiff", b"II*\x00network diagram", "image/tiff"),
        ("net.docx", b"PK\x03\x04network diagram", "application/octet-stream"),
    ],
    ids=["bmp", "gif", "svg", "tiff", "other"],
)
def test_another_type_is_refused_by_name(org, name, data, mime):
    """Regression (found while fixing KD-17): any `image/*` upload was stored as a diagram, though
    the refusal says diagrams are PNG, JPG, or PDF."""
    r = _upload(org, name, data, mime)

    assert (r.status_code, r.json()["detail"]) == (422, REFUSED)
    assert _stored(org) == []


@pytest.mark.parametrize(
    ("name", "data", "mime"),
    [
        ("net.png", BMP, "image/png"),
        ("net.jpg", PNG, "image/jpeg"),
        ("net.pdf", b"not a pdf at all", "application/pdf"),
        ("net.png", b"", "image/png"),
    ],
    ids=["bmp-as-png", "png-as-jpeg", "text-as-pdf", "empty"],
)
def test_a_diagram_whose_contents_are_not_its_type_is_refused(org, name, data, mime):
    r = _upload(org, name, data, mime)

    assert (r.status_code, r.json()["detail"]) == (422, REFUSED)
    assert _stored(org) == []


# ---- building the map, accepting and discarding (SPEC 2.16) ------------------------------------

ASSET_LIST = b"hostname,ip\nUP-SRV-01,10.9.1.10\n"
NO_MODEL = "The organization's model policy is off, so diagrams cannot be read. Upload a CSV asset list instead."


def _asset_list(org: SmallOrg, data: bytes = ASSET_LIST) -> str:
    r = _upload(org, "cmdb.csv", data, "text/csv")
    assert r.status_code == 201, r.text
    return str(r.json()["id"])


def _ready(org: SmallOrg) -> str:
    """An asset list whose proposal is ready to accept."""
    upload = _asset_list(org)
    org.lead.ok("post", f"/v1/environment/uploads/{upload}/build-map")
    return upload


def test_a_diagram_without_a_model_says_why_it_failed(org):
    upload = _upload(org, "net.png", PNG, "image/png").json()["id"]

    built = org.lead.ok("post", f"/v1/environment/uploads/{upload}/build-map")

    assert (built["status"], built["error"]) == ("failed", NO_MODEL)


def test_only_a_ready_proposal_is_accepted(org):
    upload = _asset_list(org)

    r = org.lead.post(f"/v1/environment/uploads/{upload}/proposal/accept", json={})

    assert (r.status_code, r.json()["detail"]) == (409, "This upload has no proposal to accept")


def test_accepting_a_proposal_is_audited(org):
    upload = _ready(org)

    org.lead.ok("post", f"/v1/environment/uploads/{upload}/proposal/accept", json={})

    assert [e["target_id"] for e in org.admin.ok("get", "/v1/admin/audit?action=environment.map_accepted")] == [upload]


def test_an_accepted_upload_can_still_be_discarded(org):
    upload = _ready(org)
    org.lead.ok("post", f"/v1/environment/uploads/{upload}/proposal/accept", json={})

    discarded = org.lead.ok("post", f"/v1/environment/uploads/{upload}/proposal/discard")

    assert discarded["status"] == "discarded"


def test_an_organization_map_makes_every_system_blue(org):
    upload = org.lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/environment/import-organization-map",
        files={"file": ("org.csv", io.BytesIO(b"hostname,ip\nORG-EXT-01,203.0.113.200\n"), "text/csv")},
    )

    org.lead.ok("post", f"/v1/environment/uploads/{upload['id']}/proposal/accept", json={})

    nodes = {n["label"]: n for n in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["nodes"]}
    assert nodes["ORG-EXT-01"]["band"] == "blue"


def test_a_cop_csv_build_is_applied_and_saved_accepted(org):
    csv_file = {"file": ("cmdb.csv", io.BytesIO(b"hostname,ip\nCOP-NEW-01,10.77.0.1\n"), "text/csv")}

    built = org.intel_lead.ok("post", "/v1/cop/build", files=csv_file)

    assert built["upload"]["status"] == "accepted"
    assert "COP-NEW-01" in [s["label"] for s in org.intel_lead.ok("get", "/v1/cop/systems")]


# ---- the asset CSV import (SPEC 4.20) -----------------------------------------------------------


def _systems(org: SmallOrg) -> dict[str, Any]:
    return {s["label"]: s for s in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/environment")["systems"]}


def _import(org: SmallOrg, data: str) -> Any:
    return org.lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/environment/systems/import",
        files={"file": ("cmdb.csv", io.BytesIO(data.encode()), "text/csv")},
    )


def test_an_asset_csv_makes_cmdb_systems_from_flexible_columns_and_skips_rows_without_host_or_ip(org):
    out = _import(org, "Name,Address,Function\nSRV-A,10.60.0.1,File server\n,,Orphan row\n,10.60.0.2,Printer\n")

    systems = _systems(org)
    assert out["systems_created"] == 2
    assert (systems["SRV-A"]["source"], systems["SRV-A"]["role"]) == ("cmdb", "File server")
    assert "10.60.0.2" in systems


def test_an_asset_csv_updates_the_system_it_names(org):
    _import(org, "hostname,ip,owner\nSRV-B,10.60.0.3,IT\n")

    out = _import(org, "hostname,ip,owner\nsrv-b,10.60.0.3,Facilities\n")

    assert out["systems_created"] == 0 and _systems(org)["SRV-B"]["owner"] == "Facilities"


def test_an_asset_import_is_audited(org):
    _import(org, "hostname,ip\nSRV-E,10.60.0.6\n")

    entries = org.admin.ok("get", "/v1/admin/audit?action=environment.systems.imported")
    assert [(e["target_id"], e["detail"]["systems_created"]) for e in entries] == [(org.ws_id, 1)]
