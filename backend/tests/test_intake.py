"""JSON intake (SPEC 2.1, "(new) to draft", and 4.20): a payload becomes a draft board, with the
payload kept as evidence and its observables confirmed."""

from __future__ import annotations

from typing import Any

import pytest

from helpers import outbox
from small_org import SmallOrg

PAYLOAD_LIMIT = 100_000
OBSERVABLE_LIMIT = 200


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _intake(org: SmallOrg, payload: dict[str, Any]) -> str:
    """Send `payload` to the team's intake as its lead; returns the new board's id."""
    return str(org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/intake", json={"payload": payload})["id"])


def test_intake_without_a_title_is_called_intake(org):
    inv = _intake(org, {"alert": "Rare domain"})

    assert org.lead.ok("get", f"/v1/investigations/{inv}")["investigation"]["title"] == "Intake"


def test_intake_keeps_the_payload_as_evidence_called_intake_payload(org):
    inv = _intake(org, {"alert": "Beacon"})

    cards = org.lead.ok("get", f"/v1/investigations/{inv}/cards")
    evidence = org.lead.ok("get", f"/v1/investigations/{inv}/evidence")
    assert cards[0]["kind"] == "excerpt" and '"alert": "Beacon"' in cards[0]["body"]
    assert [e["caption"] for e in evidence] == ["Intake payload"]


def test_an_intake_board_is_announced(db, org):
    inv = _intake(org, {"title": "Rare domain"})

    assert [o.payload["investigation"]["id"] for o in outbox(db, "investigation.created")] == [inv]


def test_intake_keeps_100000_characters_of_the_payload(org):
    inv = _intake(org, {"blob": "x" * (PAYLOAD_LIMIT + 50_000)})

    cards = org.lead.ok("get", f"/v1/investigations/{inv}/cards")
    assert len(cards[0]["body"]) == PAYLOAD_LIMIT


def test_intake_confirms_at_most_200_observables(org):
    observables = [{"type": "domain", "value": f"d{i}.example"} for i in range(OBSERVABLE_LIMIT + 5)]

    inv = _intake(org, {"title": "Many domains", "observables": observables})

    assert len(org.lead.ok("get", f"/v1/investigations/{inv}/observables")) == OBSERVABLE_LIMIT


def test_intake_reads_the_title_summary_and_observables_from_their_default_paths(org):
    payload = {
        "title": "Rare domain",
        "summary": "Seen once",
        "observables": [{"type": "domain", "value": "rare.example"}],
    }

    inv = _intake(org, payload)

    board = org.lead.ok("get", f"/v1/investigations/{inv}")["investigation"]
    assert (board["title"], board["summary"]) == ("Rare domain", "Seen once")
    assert [o["value"] for o in org.lead.ok("get", f"/v1/investigations/{inv}/observables")] == ["rare.example"]
