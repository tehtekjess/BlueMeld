"""An event's fields (SPEC 4.11): its time and precision, its enumerations, its endpoints, its
descriptions and evidence, and an event made from a card."""

from __future__ import annotations

from typing import Any

import pytest

from helpers import new_board
from small_org import SmallOrg

KINDS = "delivery, connection, execution, auth, persistence, credential, movement, discovery, exfil, containment, other"
PRECISIONS = "second, minute, hour, day, unknown"


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


@pytest.fixture
def board(org) -> str:
    return new_board(org.lead, org.ws_id, complete=False)["id"]


def _event(org: SmallOrg, inv_id: str, **body: Any) -> Any:
    return org.lead.post(f"/v1/investigations/{inv_id}/events", json={"kind": "other", **body})


def test_a_naive_event_time_is_utc(org, board):
    event = _event(org, board, occurred_at="2026-09-20T10:00:00").json()

    assert event["occurred_at"] == "2026-09-20T10:00:00Z"


@pytest.mark.parametrize("when", [None, ""], ids=["null", "empty"])
def test_an_event_without_a_time_has_unknown_precision(org, board, when):
    event = _event(org, board, occurred_at=when, precision="minute").json()

    assert (event["occurred_at"], event["precision"]) == (None, "unknown")


def test_an_event_with_a_time_keeps_its_precision(org, board):
    event = _event(org, board, occurred_at="2026-09-20T10:00:00Z", precision="hour").json()

    assert event["precision"] == "hour"


@pytest.mark.parametrize(
    ("field", "value", "detail"),
    [
        ("kind", "beaconing", f"The event kind must be one of {KINDS}"),
        ("precision", "week", f"The precision must be one of {PRECISIONS}"),
    ],
    ids=["kind", "precision"],
)
def test_an_event_enumeration_outside_its_values_is_refused(org, board, field, value, detail):
    r = _event(org, board, occurred_at="2026-09-20T10:00:00Z", **{field: value})

    assert (r.status_code, r.json()["detail"]) == (422, detail)
    assert org.lead.ok("get", f"/v1/investigations/{board}/events") == []


def test_an_event_endpoint_must_be_a_system_of_the_workspace(org, board):
    ws2 = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])
    theirs = lead2.ok("post", f"/v1/workspaces/{ws2}/systems", json={"label": "THEIRS"})

    r = _event(org, board, source={"system_id": theirs["id"]})

    assert (r.status_code, r.json()["detail"]) == (422, "That system is not in this workspace")


def test_event_descriptions_are_kept_to_5000_characters(org, board):
    event = _event(org, board, description_analyst="a" * 5001, description_management="m" * 5001).json()

    assert (len(event["description_analyst"]), len(event["description_management"])) == (5000, 5000)


def test_event_evidence_must_be_on_the_board(org, board):
    elsewhere = new_board(org.lead, org.ws_id, title="Other", complete=False)["evidence"]["id"]

    r = _event(org, board, evidence_ids=[elsewhere])

    assert (r.status_code, r.json()["detail"]) == (422, f"Evidence {elsewhere} is not on this board")


def test_event_endpoints_given_as_values_are_confirmed_on_the_board(org, board):
    _event(
        org,
        board,
        source={"type": "host", "value": "WKS-NEW-01"},
        target={"type": "domain", "value": "c2.example.net"},
        principal={"type": "user", "value": "CORP\\x.user"},
        observables=[{"type": "hash", "value": "0cc175b9c0f1b6a831c399e269772661"}],
    )

    confirmed = {(o["type"], o["value"]) for o in org.lead.ok("get", f"/v1/investigations/{board}/observables")}
    assert {
        ("host", "WKS-NEW-01"),
        ("domain", "c2.example.net"),
        ("user", "CORP\\x.user"),
        ("hash", "0cc175b9c0f1b6a831c399e269772661"),
    } <= confirmed


def test_an_event_made_from_a_card_is_created_via_card(org, board):
    card = org.lead.ok("post", f"/v1/investigations/{board}/cards", json={"body": "2026-09-20T10:00:00Z beacon"})

    event = _event(org, board, card_id=card["id"]).json()

    assert event["created_via"] == "card"
    assert len(event["evidence_ids"]) == 1
