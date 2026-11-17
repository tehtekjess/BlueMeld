"""Version exports."""

from __future__ import annotations

import io
import json
import zipfile
from typing import TYPE_CHECKING, Any

import pytest
from fpdf import FPDF
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.core.models import AuditLog
from bluemeld.reports import exports
from bluemeld.reports.exports import TLP2_MARKINGS
from bluemeld.reports.exports import replay as replay_export
from bluemeld.reports.exports import storyboard
from bluemeld.reports.models import Version

from helpers import new_board, prepare_version, to_management
from small_org import SmallOrg

if TYPE_CHECKING:
    from conftest import Demo


def _version(db: Session, demo: Demo, attack_id: str) -> Version:
    """The latest version of the demo TTP report for this technique."""
    ver = db.scalar(
        select(Version)
        .where(Version.org_id == demo["org"].id, Version.attack_id == attack_id)
        .order_by(Version.number.desc())
    )
    assert ver is not None, f"the demo has a version for {attack_id}"
    return ver


@pytest.fixture
def player(tmp_path, monkeypatch):
    p = tmp_path / "bluemeld-replay.js"
    p.write_text("window.__player = true;", encoding="utf-8")
    monkeypatch.setattr(replay_export, "PLAYER_PATH", p)
    return p


def test_every_format(demo, db, client_for, player):
    ivy = client_for("ivy")
    v = _version(db, demo, "T1071.001")
    expect = {
        "pdf": "application/pdf",
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "stix": "application/json",
        "misp": "application/json",
        "json": "application/json",
        "html": "text/html",
        "storyboard": "application/pdf",
    }
    for fmt, mime in expect.items():
        r = ivy.get(f"/v1/versions/{v.id}/export?format={fmt}")
        assert r.status_code == 200, (fmt, r.text[:200])
        assert r.headers["content-type"].startswith(mime), fmt
        assert "TLP-AMBER" in r.headers["content-disposition"], fmt
    assert ivy.get(f"/v1/versions/{v.id}/export?format=pdf").content.startswith(b"%PDF")
    assert ivy.get(f"/v1/versions/{v.id}/export?format=docx").content[:2] == b"PK"
    html = ivy.get(f"/v1/versions/{v.id}/export?format=html").text
    assert (
        "window.__player" in html and "bluemeld-keyframes" in html and "TLP:AMBER" in html and "connect-src" not in html
    )
    assert ivy.get(f"/v1/versions/{v.id}/export?format=xls").status_code == 422
    db.expire_all()
    assert (
        len(db.scalars(select(AuditLog).where(AuditLog.action == "version.exported", AuditLog.target_id == v.id)).all())
        >= 7
    )


def test_stix_content(demo, db, client_for):
    ivy = client_for("ivy")
    v = _version(db, demo, "T1071.001")
    bundle = json.loads(ivy.get(f"/v1/versions/{v.id}/export?format=stix").content)
    types = {o["type"] for o in bundle["objects"]}
    assert {"identity", "indicator", "attack-pattern", "report", "observed-data", "ipv4-addr", "domain-name"} <= types
    marked = [o for o in bundle["objects"] if o["type"] in {"indicator", "attack-pattern", "report"}]
    assert all(o["object_marking_refs"] == [TLP2_MARKINGS["AMBER"]] for o in marked)
    patterns = {o["pattern"] for o in bundle["objects"] if o["type"] == "indicator"}
    assert (
        "[ipv4-addr:value = '203.0.113.44']" in patterns
        and "[domain-name:value = 'cdn-update-service.net']" in patterns
    )
    report = next(o for o in bundle["objects"] if o["type"] == "report")
    ids = {o["id"] for o in bundle["objects"]}
    assert set(report["object_refs"]) <= ids
    assert any(
        r["external_id"] == "T1071.001"
        for o in bundle["objects"]
        if o["type"] == "attack-pattern"
        for r in o["external_references"]
    )
    # the actor, the C2 infrastructure, and the sighting of each IOC
    iset = next(o for o in bundle["objects"] if o["type"] == "intrusion-set")
    assert iset["name"] == "INVOICE SPIDER"
    assert {o["name"] for o in bundle["objects"] if o["type"] == "infrastructure"} >= {"203.0.113.44"}
    rels = {
        (o["relationship_type"], o["source_ref"].split("--")[0], o["target_ref"].split("--")[0])
        for o in bundle["objects"]
        if o["type"] == "relationship"
    }
    assert {
        ("uses", "intrusion-set", "attack-pattern"),
        ("indicates", "indicator", "intrusion-set"),
        ("uses", "intrusion-set", "infrastructure"),
    } <= rels
    assert len([o for o in bundle["objects"] if o["type"] == "sighting"]) == len(
        [o for o in bundle["objects"] if o["type"] == "indicator"]
    )
    # stable ids: exporting twice gives the same bundle
    assert json.loads(ivy.get(f"/v1/versions/{v.id}/export?format=stix").content) == bundle


def test_misp_content(demo, db, client_for):
    ivy = client_for("ivy")
    v = _version(db, demo, "T1071.001")
    misp = json.loads(ivy.get(f"/v1/versions/{v.id}/export?format=misp").content)["Event"]
    tags = {t["name"] for t in misp["Tag"]}
    assert (
        "tlp:amber" in tags
        and any("T1071.001" in t for t in tags)
        and 'misp-galaxy:threat-actor="INVOICE SPIDER"' in tags
    )
    attrs = {(a["type"], a["value"]) for a in misp["Attribute"]}
    assert (
        ("ip-dst", "203.0.113.44") in attrs
        and ("domain", "cdn-update-service.net") in attrs
        and ("ja3-fingerprint-md5", "a0e9f5d64349fb13191bc781f81f42e1") in attrs
    )
    assert not any(a["type"] in {"hostname"} for a in misp["Attribute"])  # internal hosts are not indicators


def test_html_player_missing_is_503(demo, db, client_for, monkeypatch, tmp_path):
    monkeypatch.setattr(replay_export, "PLAYER_PATH", tmp_path / "missing.js")
    v = _version(db, demo, "T1071.001")
    assert client_for("ivy").get(f"/v1/versions/{v.id}/export?format=html").status_code == 503


def test_restricted_tlp_html_needs_admin_opt_in(demo, db, client_for, player):
    ivy, admin = client_for("ivy"), client_for("admin")
    v4 = _version(db, demo, "T1558.003")
    assert v4.tlp == "RED"
    assert ivy.get(f"/v1/versions/{v4.id}/export?format=html").status_code == 403
    assert ivy.get(f"/v1/versions/{v4.id}/export?format=pdf").status_code == 200  # other formats stamp the marking
    admin.ok("put", "/v1/admin/organization", json={"allow_restricted_html_export": True})
    assert ivy.get(f"/v1/versions/{v4.id}/export?format=html").status_code == 200


def test_management_exports(demo, db, client_for):
    mara, casey = client_for("mara"), client_for("casey")
    v = _version(db, demo, "T1071.001")
    assert mara.get(f"/v1/versions/{v.id}/export?format=pdf").status_code == 200
    assert mara.get(f"/v1/versions/{v.id}/export?format=storyboard").status_code == 200
    assert mara.get(f"/v1/versions/{v.id}/export?format=stix").status_code == 403
    v4 = _version(db, demo, "T1558.003")
    assert mara.get(f"/v1/versions/{v4.id}/export?format=pdf").status_code == 404
    assert casey.get(f"/v1/versions/{v4.id}/export?format=pdf").status_code == 200
    assert client_for("bob").get(f"/v1/versions/{v.id}/export?format=pdf").status_code == 404


def test_org_export_zip(demo, client_for):
    r = client_for("admin").get(f"/v1/organizations/{demo['org'].id}/export")
    assert r.status_code == 200
    with zipfile.ZipFile(io.BytesIO(r.content)) as z:
        names = set(z.namelist())
        assert "tables/investigations.json" in names and any(n.startswith("files/") for n in names)
        # tables keyed by a TTP report, system, version, or COP row are not silently skipped
        for t in (
            "ttp_reports",
            "ttp_report_systems",
            "ttp_report_observables",
            "versions",
            "version_refs",
            "systems",
            "system_identifiers",
            "observables",
            "threat_actors",
            "actor_brief_versions",
        ):
            assert f"tables/{t}.json" in names, t
        assert json.loads(z.read("tables/ttp_report_systems.json"))
        users = json.loads(z.read("tables/users.json"))
    assert users and all("password_hash" not in u for u in users)


def test_document_exports_use_the_orgs_intel_cell_label(demo, db, client_for):
    """Defect 60: the assessment heading follows the organization's label, not "Fusion cell"."""
    client_for("admin").ok("put", "/v1/admin/organization", json={"labels": {"intel_cell": "Threat desk"}})
    v = _version(db, demo, "T1071.001")
    docx = client_for("ivy").get(f"/v1/versions/{v.id}/export?format=docx").content
    with zipfile.ZipFile(io.BytesIO(docx)) as z:
        doc = z.read("word/document.xml").decode()
    assert "Threat desk assessment" in doc and "Fusion cell" not in doc
    db.expire_all()
    assert "Threat desk assessment" in [h for h, _ in exports.report_sections(v)]  # the PDF renders the same sections


def test_storyboard_has_one_page_per_step(demo, db, client_for):
    v = _version(db, demo, "T1071.001")
    data = client_for("ivy").get(f"/v1/versions/{v.id}/export?format=storyboard").content
    pages = data.count(b"/Type /Page") - data.count(b"/Type /Pages")
    assert pages == len(v.keyframes_json["steps"])


class _CellText(FPDF):
    """A PDF that notes where each line of text `cell` writes starts and ends across the page, in mm."""

    def __init__(self) -> None:
        super().__init__()
        self.lines: list[tuple[str, float, float]] = []

    def cell(self, *args: Any, **kwargs: Any) -> bool:
        text = str(kwargs.get("text", args[2] if len(args) > 2 else ""))
        self.lines.append((text, self.get_x(), self.get_x() + self.get_string_width(text)))
        return super().cell(*args, **kwargs)


def _page_x(world_x: float, world_width: float) -> float:
    return storyboard.MAP_LEFT_MM + world_x / world_width * storyboard.MAP_WIDTH_MM


@pytest.mark.regression
def test_the_storyboards_band_titles_stay_in_their_columns_in_a_large_map():
    """Regression: in the world of a large network, red and grey space are narrow on the page, and
    their titles ran into each other ("RED SPACE" over "GREY SPACE")."""
    bands = [("red", 0, 496), ("grey", 496, 1040), ("blue", 1040, 8100)]
    world = {"width": 8100, "height": 5100, "bands": [{"band": b, "x0": x0, "x1": x1} for b, x0, x1 in bands]}
    pdf = _CellText()

    storyboard.storyboard_pdf({"nodes": [], "steps": [], "world": world}, pdf)

    titles = {text.split()[0].lower(): (x0, x1) for text, x0, x1 in pdf.lines}
    columns = {b: (_page_x(x0, 8100), _page_x(x1, 8100)) for b, x0, x1 in bands}
    assert titles.keys() == columns.keys()
    assert all(columns[b][0] < x0 and x1 <= columns[b][1] for b, (x0, x1) in titles.items()), (titles, columns)


def test_a_custom_type_ioc_is_a_misp_other_attribute_and_no_stix_object(app, db):
    org = SmallOrg(app, db)
    org.lead.ok("post", "/v1/observable-types", json={"label": "Mutex"})
    b = new_board(org.lead, org.ws_id)
    o = org.lead.ok(
        "post", f"/v1/investigations/{b['id']}/observables", json={"type": "x_mutex", "value": "Global\\evil"}
    )
    org.intel_lead.ok("post", f"/v1/observables/{o['id']}/ioc", json={"action": "yes"})
    org.lead.ok("post", f"/v1/ttp-reports/{b['ttp']['id']}/observables", json={"observable_id": o["id"]})
    version = to_management(org.lead, org.intel_lead, b["ttp"]["id"])

    misp = org.intel_lead.ok("get", f"/v1/versions/{version['id']}/export?format=misp")["Event"]
    stix = org.intel_lead.ok("get", f"/v1/versions/{version['id']}/export?format=stix")

    assert [(a["type"], a["to_ids"]) for a in misp["Attribute"] if a["value"] == "Global\\evil"] == [("other", False)]
    assert "Global\\evil" not in json.dumps(stix)


def test_document_exports_list_only_the_evidence_management_received(app, db):
    """PDF and DOCX list the evidence released to Management (management-visible, not tombstoned),
    as the version page does, not every item in the snapshot."""
    org = SmallOrg(app, db)
    b = new_board(org.lead, org.ws_id)
    files = {"file": ("netflow.txt", io.BytesIO(b"10.0.0.5 -> 198.51.100.99:443"), "text/plain")}
    withheld = org.lead.ok("post", f"/v1/investigations/{b['id']}/evidence", files=files)["evidence"]
    org.lead.ok("post", f"/v1/ttp-reports/{b['ttp']['id']}/evidence", json={"id": withheld["id"]})
    org.lead.ok("post", f"/v1/ttp-reports/{b['ttp']['id']}/submit")
    prepare_version(org.intel_lead, b["ttp"]["id"])
    released = [{"id": b["evidence"]["id"], "management_visible": True}]
    org.intel_lead.ok("put", f"/v1/intel/ttp-reports/{b['ttp']['id']}/version-draft", json={"evidence": released})
    version = org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{b['ttp']['id']}/forward")["version"]

    docx = org.mgmt.get(f"/v1/versions/{version['id']}/export?format=docx")

    with zipfile.ZipFile(io.BytesIO(docx.content)) as z:
        doc = z.read("word/document.xml").decode()
    assert b["evidence"]["sha256"] in doc and withheld["sha256"] not in doc
    ver = db.get(Version, version["id"])
    assert ver is not None
    [(_, lines)] = [s for s in exports.report_sections(ver) if s[0] == "Evidence"]  # the PDF's sections too
    assert [line.endswith(b["evidence"]["sha256"]) for line in lines] == [True]
