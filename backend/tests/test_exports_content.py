"""What each version export holds (SPEC 4.17): its file name, the PDF and DOCX page furniture, the
STIX markings and actor, the MISP event's state, the JSON record, the standalone HTML's TLP rule,
what Management may export, and that every export renders the frozen version."""

from __future__ import annotations

import io
import json
import re
import zipfile
import zlib
from typing import TYPE_CHECKING, Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.environment.mapping import served_map_document
from bluemeld.reports.exports import TLP2_MARKINGS
from bluemeld.reports.exports import replay as replay_export
from bluemeld.reports.exports.marking import latin1
from bluemeld.reports.models import Version

from conftest import UserClient
from helpers import Board, new_board, to_management

if TYPE_CHECKING:
    from conftest import Demo

# The STIX objects that carry the TLP marking (SPEC 4.17); the identity and the SCOs don't.
MARKED_TYPES = frozenset(
    {
        "attack-pattern",
        "intrusion-set",
        "infrastructure",
        "indicator",
        "observed-data",
        "sighting",
        "report",
        "relationship",
    }
)
A4_MEDIA_BOX = b"/MediaBox [0 0 595.28 841.89]"


@pytest.fixture
def player(tmp_path, monkeypatch):
    p = tmp_path / "bluemeld-replay.js"
    p.write_text("window.__player = true;", encoding="utf-8")
    monkeypatch.setattr(replay_export, "PLAYER_PATH", p)
    return p


def _pdf_text(data: bytes) -> str:
    """Every content stream of a PDF, inflated where it is compressed, as Latin-1 text."""
    streams = re.findall(rb"stream\r?\n(.*?)\r?\nendstream", data, re.S)
    out = []
    for raw in streams:
        try:
            out.append(zlib.decompress(raw).decode("latin-1"))
        except zlib.error:
            out.append(raw.decode("latin-1"))
    return "\n".join(out).replace("\\(", "(").replace("\\)", ")")


def _docx_part(data: bytes, prefix: str) -> str:
    """The XML of every part of a DOCX whose name starts with `prefix` (word/header, word/footer)."""
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        return "".join(z.read(n).decode() for n in z.namelist() if n.startswith(prefix))


def _new_version(demo: Demo, client_for: Any, tlp: str = "AMBER") -> tuple[Board, Any]:
    """A fresh board whose report the Intel lead forwarded to Management at `tlp`."""
    lee, ian = client_for("lee"), client_for("ian")
    board = new_board(lee, demo["ws"]["blue-1"].id)
    return board, to_management(lee, ian, board["ttp"]["id"], tlp=tlp)


def _demo_version(db: Session, demo: Demo) -> Version:
    """The demo's latest version of its T1071.001 report."""
    ver = db.scalar(
        select(Version)
        .where(Version.org_id == demo["org"].id, Version.attack_id == "T1071.001")
        .order_by(Version.number.desc())
    )
    assert ver is not None
    return ver


def _export(c: UserClient, version_id: str, fmt: str) -> Any:
    return c.get(f"/v1/versions/{version_id}/export?format={fmt}")


# ---- file names and page furniture -----------------------------------------------------------


def test_an_export_is_named_after_the_title_version_and_tlp(demo, client_for):
    lee, ian = client_for("lee"), client_for("ian")
    board = new_board(lee, demo["ws"]["blue-1"].id)
    lee.ok("patch", f"/v1/ttp-reports/{board['ttp']['id']}", json={"title": "Beacon to C2"})
    version = to_management(lee, ian, board["ttp"]["id"])

    r = _export(ian, version["id"], "pdf")

    expected = f"{board['ttp']['key']}-Beacon-to-C2-v1-TLP-AMBER.pdf"
    assert r.headers["content-disposition"].startswith(f'attachment; filename="{expected}"')


def test_a_pdf_export_is_a4_with_the_marking_and_the_footer(demo, client_for):
    _, version = _new_version(demo, client_for)

    data = _export(client_for("ian"), version["id"], "pdf").content

    text = _pdf_text(data)
    assert A4_MEDIA_BOX in data and "TLP:AMBER" in text
    assert f"{demo['org'].name} - {version['title']} v1 - TLP:AMBER - page 1" in text


def test_a_docx_export_marks_clear_in_black_and_carries_the_footer(demo, client_for):
    _, version = _new_version(demo, client_for, tlp="CLEAR")

    data = _export(client_for("ian"), version["id"], "docx").content

    header = _docx_part(data, "word/header")
    assert "TLP:CLEAR" in header and 'w:color w:val="000000"' in header
    assert f"{demo['org'].name} - {version['title']} v1 - TLP:CLEAR" in _docx_part(data, "word/footer")


@pytest.mark.unit
def test_pdf_text_outside_latin_1_is_replaced():
    assert latin1("Beacon — “C2” → Мир") == 'Beacon - "C2" -> ???'


# ---- STIX, MISP and JSON ---------------------------------------------------------------------


def _stix(c: UserClient, version_id: str) -> Any:
    return json.loads(_export(c, version_id, "stix").content)


def test_stix_marks_domain_and_relationship_objects_but_not_the_identity_or_scos(demo, db, client_for):
    version = _demo_version(db, demo)

    objects = _stix(client_for("ivy"), version.id)["objects"]

    present = {o["type"] for o in objects}
    marked = {o["type"] for o in objects if o.get("object_marking_refs") == [TLP2_MARKINGS[version.tlp]]}
    unmarked = {o["type"] for o in objects if "object_marking_refs" not in o}
    assert (marked, unmarked) == (present & MARKED_TYPES, present - MARKED_TYPES)


@pytest.mark.parametrize(
    ("confidence", "score"), [("confirmed", 90), ("likely", 70), ("suspected", 40), ("unknown", 15)]
)
def test_stix_intrusion_set_confidence_follows_the_attribution(demo, client_for, confidence, score):
    lee, ian = client_for("lee"), client_for("ian")
    board = new_board(lee, demo["ws"]["blue-1"].id)
    actor = next(a for a in ian.ok("get", "/v1/threat-actors") if a["name"] == "INVOICE SPIDER")
    lee.ok(
        "patch",
        f"/v1/ttp-reports/{board['ttp']['id']}",
        json={
            "threat_actor_id": actor["id"],
            "attribution_confidence": confidence,
            "attribution_rationale": "Same C2.",
        },
    )
    version = to_management(lee, ian, board["ttp"]["id"])

    objects = _stix(ian, version["id"])["objects"]

    assert [o["confidence"] for o in objects if o["type"] == "intrusion-set"] == [score]


def test_stix_names_no_intrusion_set_for_the_unknown_actor(demo, client_for):
    _, version = _new_version(demo, client_for)

    objects = _stix(client_for("ian"), version["id"])["objects"]

    assert "intrusion-set" not in {o["type"] for o in objects}


def test_misp_event_is_unpublished_for_the_organization_and_ongoing_until_accepted(demo, client_for):
    ian, mara = client_for("ian"), client_for("mara")
    _, version = _new_version(demo, client_for)
    pending = json.loads(_export(ian, version["id"], "misp").content)["Event"]

    mara.ok("post", f"/v1/management/versions/{version['id']}/accept")

    accepted = json.loads(_export(ian, version["id"], "misp").content)["Event"]
    assert (pending["published"], pending["distribution"], pending["analysis"]) == (False, "0", "1")
    assert (accepted["published"], accepted["distribution"], accepted["analysis"]) == (False, "0", "2")
    assert not [t for t in accepted["Tag"] if t["name"].startswith("misp-galaxy:threat-actor")]


def test_json_export_is_the_full_version_with_keyframes_and_marking(demo, db, client_for):
    version = _demo_version(db, demo)

    record = json.loads(_export(client_for("ivy"), version.id, "json").content)

    assert (record["id"], record["number"], record["tlp_marking"]) == (version.id, version.number, f"TLP:{version.tlp}")
    # the replay as the API serves it: a version stored before subnets had a band gets one (0012)
    assert record["snapshot"]["key"] and record["keyframes"] == served_map_document(version.keyframes_json)


def test_an_export_renders_the_frozen_snapshot_not_the_live_report(demo, client_for):
    lee, mara, ian = client_for("lee"), client_for("mara"), client_for("ian")
    board, version = _new_version(demo, client_for)
    mara.ok("post", f"/v1/management/versions/{version['id']}/accept")
    before = json.loads(_export(ian, version["id"], "json").content)["snapshot"]
    lee.ok("post", f"/v1/ttp-reports/{board['ttp']['id']}/reopen")

    lee.ok("patch", f"/v1/ttp-reports/{board['ttp']['id']}", json={"behavior": "Rewritten after the version."})

    assert json.loads(_export(ian, version["id"], "json").content)["snapshot"] == before


# ---- standalone HTML and what Management may export -------------------------------------------


@pytest.mark.parametrize("tlp", ["AMBER+STRICT", "RED"])
def test_restricted_tlp_html_export_is_refused_with_its_marking(demo, client_for, player, tlp):
    _, version = _new_version(demo, client_for, tlp=tlp)

    r = _export(client_for("ian"), version["id"], "html")

    assert (r.status_code, r.json()["detail"]) == (
        403,
        f"TLP:{tlp} versions export as standalone HTML only when an admin enables it",
    )


@pytest.mark.parametrize("tlp", ["CLEAR", "GREEN", "AMBER"])
def test_lower_tlp_html_export_needs_no_opt_in(demo, client_for, player, tlp):
    _, version = _new_version(demo, client_for, tlp=tlp)

    r = _export(client_for("ian"), version["id"], "html")

    assert r.status_code == 200 and r.headers["content-type"].startswith("text/html")


@pytest.mark.parametrize("fmt", ["stix", "misp", "json"])
def test_management_may_not_export_indicator_formats(demo, db, client_for, fmt):
    version = _demo_version(db, demo)

    r = _export(client_for("mara"), version.id, fmt)

    assert (r.status_code, r.json()["detail"]) == (403, "Indicator exports are for the Intel cell")
