"""What a closed board refuses (SPEC 2.1): its content is read-only, so posting, editing, uploads,
events, hypotheses, Intel enrichment, Management comments and new TTP reports are refused with the
reason, while the board's other organizing work carries on (see test_board_rules.py)."""

from __future__ import annotations

import io

import pytest

from helpers import new_board, to_management
from small_org import SmallOrg

CLOSED = "The board is closed"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _closed_board(org: SmallOrg) -> dict[str, str]:
    """A closed board with an unlocked note and a tagged address: the ids a refused call names."""
    board = new_board(org.lead, org.ws_id, complete=False)
    note = org.lead.ok("post", f"/v1/investigations/{board['id']}/cards", json={"body": "plain note"})
    org.lead.ok("delete", f"/v1/cards/{note['id']}/lock")
    tagged = org.lead.ok(
        "post", f"/v1/investigations/{board['id']}/observables", json={"type": "ip", "value": "198.51.100.5"}
    )
    org.lead.ok("post", f"/v1/investigations/{board['id']}/close")
    return {"inv": board["id"], "card": note["id"], "obs": tagged["id"]}


@pytest.mark.parametrize(
    ("who", "method", "path", "body"),
    [
        ("lead", "post", "/v1/investigations/{inv}/hypotheses", {"text": "The VPN account"}),
        ("lead", "post", "/v1/investigations/{inv}/events", {"kind": "other", "description_analyst": "x"}),
        ("lead", "post", "/v1/cards/{card}/promote-evidence", {"caption": "x"}),
        ("intel_lead", "post", "/v1/intel/investigations/{inv}/cards", {"body": "Seen elsewhere"}),
        ("lead", "patch", "/v1/cards/{card}", {"pinned": True}),
        ("lead", "delete", "/v1/cards/{card}", None),
        ("lead", "delete", "/v1/investigations/{inv}/observables/{obs}", None),
    ],
    ids=["hypothesis", "event", "promote", "intel enrichment", "pin", "delete card", "untag"],
)
def test_a_closed_board_refuses_more_content(org, who, method, path, body):
    ids = _closed_board(org)
    caller = getattr(org, who)

    r = caller.request(method.upper(), path.format(**ids), json=body)

    assert (r.status_code, r.json()["detail"]) == (409, CLOSED)


def test_a_closed_board_refuses_an_upload(org):
    inv = _closed_board(org)["inv"]

    r = org.lead.post(f"/v1/investigations/{inv}/evidence", files={"file": ("a.txt", io.BytesIO(b"x"), "text/plain")})

    assert (r.status_code, r.json()["detail"]) == (409, CLOSED)


def test_a_closed_board_refuses_a_management_comment(org):
    board = new_board(org.lead, org.ws_id)
    to_management(org.lead, org.intel_lead, board["ttp"]["id"])
    org.lead.ok("post", f"/v1/investigations/{board['id']}/close")

    r = org.mgmt.post(f"/v1/management/investigations/{board['id']}/comments", json={"body": "Which host?"})

    assert (r.status_code, r.json()["detail"]) == (409, CLOSED)


def test_a_closed_board_refuses_a_new_ttp_report_with_its_reason(org):
    inv = _closed_board(org)["inv"]

    r = org.lead.post(f"/v1/investigations/{inv}/ttp-reports", json={"attack_id": "T1071"})

    assert (r.status_code, r.json()["detail"]) == (409, "Open the investigation to report from it")
