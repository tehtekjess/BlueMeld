"""Evidence from arrival to tombstone (SPEC 2.3): promoting a card, the guessed evidence type, the
Intel lead's management-visible mark, tombstoning, and legal hold, with who may do each."""

from __future__ import annotations

import io
from typing import Any

import pytest

from conftest import UserClient
from helpers import new_board
from small_org import SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _board(org: SmallOrg) -> str:
    return str(
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})["investigation"][
            "id"
        ]
    )


def _note(org: SmallOrg, inv: str, body: str, kind: str = "note") -> Any:
    return org.lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": body, "kind": kind})


def _audited(org: SmallOrg, action: str, target_id: str) -> list[Any]:
    return list(org.admin.ok("get", "/v1/admin/audit", params={"action": action, "target_id": target_id}))


def _card(org: SmallOrg, inv: str, card_id: str) -> Any:
    return next(c for c in org.lead.ok("get", f"/v1/investigations/{inv}/cards") if c["id"] == card_id)


# ---- arrival ----------------------------------------------------------------------------------


def test_promoting_a_note_makes_it_an_excerpt_and_audits_hash_and_size(org):
    inv = _board(org)
    note = _note(org, inv, "one line")

    ev = org.lead.ok("post", f"/v1/cards/{note['id']}/promote-evidence", json={})

    [entry] = _audited(org, "evidence.created", ev["id"])
    assert _card(org, inv, note["id"])["kind"] == "excerpt"
    assert (entry["detail"]["sha256"], entry["detail"]["size"]) == (ev["sha256"], len(b"one line"))


def test_a_system_card_is_never_evidence(org):
    inv = _board(org)
    org.lead.ok("post", f"/v1/investigations/{inv}/close")
    org.lead.ok("post", f"/v1/investigations/{inv}/reopen")
    system = [c for c in org.lead.ok("get", f"/v1/investigations/{inv}/cards") if c["kind"] == "system"][-1]

    r = org.lead.post(f"/v1/cards/{system['id']}/promote-evidence", json={})

    assert (r.status_code, r.json()["detail"]) == (409, "Coach and system cards are never evidence")


def test_an_empty_card_is_not_evidence(org):
    note = _note(org, _board(org), "   ")

    r = org.lead.post(f"/v1/cards/{note['id']}/promote-evidence", json={})

    assert (r.status_code, r.json()["detail"]) == (422, "The card is empty, so there is nothing to keep as evidence")


@pytest.mark.parametrize(
    ("name", "mime", "data", "kind"),
    [
        ("shot.png", "image/png", b"\x89PNG\r\n\x1a\nx", "screenshot"),
        ("trace.pcap", "application/octet-stream", b"\xd4\xc3\xb2\xa1", "pcap"),
        ("lure.eml", "message/rfc822", b"From: a\nTo: b\nSubject: c\n", "email"),
        ("tools.zip", "application/zip", b"PK", "file"),
    ],
    ids=["screenshot", "pcap", "email", "file"],
)
def test_the_evidence_type_is_guessed(org, name, mime, data, kind):
    inv = _board(org)

    out = org.lead.ok("post", f"/v1/investigations/{inv}/evidence", files={"file": (name, io.BytesIO(data), mime)})

    assert out["evidence"]["evidence_type"] == kind


def test_a_query_card_is_siem_query_evidence(org):
    query = _note(org, _board(org), "just some words", kind="query")

    ev = org.lead.ok("post", f"/v1/cards/{query['id']}/promote-evidence", json={})

    assert ev["evidence_type"] == "siem_query"


# ---- the management-visible mark ------------------------------------------------------------


def test_marking_evidence_management_visible_is_audited(org):
    ev = new_board(org.lead, org.ws_id, complete=False)["evidence"]

    org.intel_lead.ok("patch", f"/v1/evidence/{ev['id']}", json={"management_visible": True})

    assert [e["detail"]["value"] for e in _audited(org, "evidence.management_visible", ev["id"])] == [True]


def test_only_the_intel_lead_marks_evidence_management_visible(org):
    analyst = org.person("analyst@other.test", [{"role": "intel"}])
    ev = new_board(org.lead, org.ws_id, complete=False)["evidence"]

    r = analyst.patch(f"/v1/evidence/{ev['id']}", json={"management_visible": True})

    assert (r.status_code, r.json()["detail"]) == (403, "Only the Intel lead marks evidence management-visible")


def test_tombstoned_evidence_cannot_be_shown(org):
    ev = new_board(org.lead, org.ws_id, complete=False)["evidence"]
    org.lead.ok("post", f"/v1/evidence/{ev['id']}/tombstone", json={"reason": "wrong host"})

    r = org.intel_lead.patch(f"/v1/evidence/{ev['id']}", json={"management_visible": True})

    assert (r.status_code, r.json()["detail"]) == (409, "Tombstoned evidence cannot be shown")


# ---- tombstoning ----------------------------------------------------------------------------


def test_only_a_lead_tombstones_evidence(org):
    investigator: UserClient = org.person("ann@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])
    ev = new_board(org.lead, org.ws_id, complete=False)["evidence"]

    r = investigator.post(f"/v1/evidence/{ev['id']}/tombstone", json={"reason": "wrong file"})

    assert (r.status_code, r.json()["detail"]) == (403, "Only a lead can tombstone evidence")


def test_tombstoning_blanks_the_card_drops_its_chips_and_the_mark(org):
    board = new_board(org.lead, org.ws_id, complete=False)
    org.intel_lead.ok("patch", f"/v1/evidence/{board['evidence']['id']}", json={"management_visible": True})

    out = org.lead.ok("post", f"/v1/evidence/{board['evidence']['id']}/tombstone", json={"reason": "wrong host"})

    card = _card(org, board["id"], board["card"]["id"])
    assert (card["body"], card["meta"].get("tombstoned"), card["chips"]) == ("", True, [])
    assert out["management_visible"] is False


def test_tombstoning_twice_does_nothing(org):
    ev = new_board(org.lead, org.ws_id, complete=False)["evidence"]
    org.lead.ok("post", f"/v1/evidence/{ev['id']}/tombstone", json={"reason": "wrong host"})

    org.lead.ok("post", f"/v1/evidence/{ev['id']}/tombstone", json={"reason": "again"})

    assert [e["detail"]["reason"] for e in _audited(org, "evidence.tombstoned", ev["id"])] == ["wrong host"]


def test_legal_hold_says_why_it_refuses(org):
    ev = new_board(org.lead, org.ws_id, complete=False)["evidence"]
    org.admin.ok("put", "/v1/admin/organization", json={"legal_hold": True})

    r = org.lead.post(f"/v1/evidence/{ev['id']}/tombstone", json={"reason": "x"})

    assert (r.status_code, r.json()["detail"]) == (409, "Legal hold is in effect; evidence cannot be tombstoned")
