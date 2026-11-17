"""The Intel cell on the teams' boards (SPEC 3, Intel console): merging a duplicate board into
another, and posting enrichment, optionally a reply or anchored to one of the team's reports."""

from __future__ import annotations

from typing import Any

import pytest

from conftest import UserClient
from helpers import new_board
from small_org import SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def boards(org) -> tuple[Any, Any]:
    """Two boards of the team about one beacon; the first has a T1071.001 report."""
    return new_board(org.lead, org.ws_id), new_board(org.lead, org.ws_id, title="Same beacon", complete=False)


@pytest.fixture
def other_team(org) -> tuple[str, UserClient]:
    ws2 = org.workspace("Second team")
    return ws2, org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])


def _merge(c: UserClient, dup: str, into: str, note: str = "") -> Any:
    return c.post(f"/v1/intel/investigations/{dup}/merge", json={"into_id": into, "note": note})


def _enrich(c: UserClient, inv: str, **body: Any) -> Any:
    return c.post(f"/v1/intel/investigations/{inv}/cards", json={"body": "Seen at two other teams", **body})


# ---- merging ------------------------------------------------------------------------------


def test_intel_merges_a_duplicate_board_into_another(org, boards):
    survivor, dup = boards

    r = _merge(org.intel_lead, dup["id"], survivor["id"], note="Same beacon")

    assert r.status_code == 200 and r.json()["ok"] is True
    assert org.lead.ok("get", f"/v1/investigations/{dup['id']}")["investigation"]["raw_status"] == "merged"
    survivor_cards = {c["id"] for c in org.lead.ok("get", f"/v1/investigations/{survivor['id']}/cards")}
    assert dup["card"]["id"] in survivor_cards


def test_a_board_cannot_be_merged_into_itself(org, boards):
    survivor, _ = boards

    r = _merge(org.intel_lead, survivor["id"], survivor["id"])

    assert r.status_code == 422 and r.json()["detail"] == "Boards must be different and in the same workspace"


def test_boards_of_two_teams_cannot_be_merged(org, boards, other_team):
    ws2, lead2 = other_team
    theirs = new_board(lead2, ws2, complete=False)

    r = _merge(org.intel_lead, theirs["id"], boards[0]["id"])

    assert r.status_code == 422
    assert lead2.ok("get", f"/v1/investigations/{theirs['id']}")["investigation"]["raw_status"] == "open"


def test_a_merged_board_cannot_be_merged_again(org, boards):
    survivor, dup = boards
    _merge(org.intel_lead, dup["id"], survivor["id"])

    r = _merge(org.intel_lead, dup["id"], survivor["id"])

    assert r.status_code == 409 and r.json()["detail"] == "This board is already merged"


@pytest.mark.parametrize(("who", "status"), [("lead", 403), ("mgmt", 404)], ids=["team lead", "management"])
def test_only_intel_merges_through_the_console(org, boards, who, status):
    survivor, dup = boards

    r = _merge(getattr(org, who), dup["id"], survivor["id"])

    assert r.status_code == status
    assert org.lead.ok("get", f"/v1/investigations/{dup['id']}")["investigation"]["raw_status"] == "open"


# ---- enrichment ---------------------------------------------------------------------------


def test_intel_posts_enrichment_on_a_teams_board(org, boards):
    board, _ = boards

    r = _enrich(org.intel_lead, board["id"])

    assert r.status_code == 201
    card = r.json()
    assert card["kind"] == "intel" and card["author_role"] == "intel" and card["ttp_report_id"] is None
    assert card["id"] in {c["id"] for c in org.lead.ok("get", f"/v1/investigations/{board['id']}/cards")}
    entry = org.admin.ok("get", "/v1/admin/audit?action=intel.enriched")[0]
    assert entry["target_id"] == board["id"] and entry["detail"] == {"card_id": card["id"]}


def test_enrichment_may_reply_to_a_card_and_anchor_to_the_teams_report(org, boards):
    board, _ = boards

    card = _enrich(
        org.intel_lead, board["id"], reply_to_id=board["card"]["id"], ttp_report_id=board["ttp"]["id"]
    ).json()

    assert card["reply_to_id"] == board["card"]["id"] and card["ttp_report_id"] == board["ttp"]["id"]


@pytest.mark.parametrize("text", ["", "  \n "], ids=["empty", "blank"])
def test_enrichment_needs_text(org, boards, text):
    board, _ = boards

    r = _enrich(org.intel_lead, board["id"], body=text)

    assert r.status_code == 422 and r.json()["detail"] == "Write the enrichment"


def test_enrichment_cannot_anchor_to_another_teams_report(org, boards, other_team):
    board, _ = boards
    ws2, lead2 = other_team
    theirs = new_board(lead2, ws2)

    r = _enrich(org.intel_lead, board["id"], ttp_report_id=theirs["ttp"]["id"])

    assert r.status_code == 422 and r.json()["detail"] == "That TTP report is not in this workspace"
    assert not any(c["kind"] == "intel" for c in org.lead.ok("get", f"/v1/investigations/{board['id']}/cards"))


def test_a_team_lead_cannot_post_intel_enrichment(org, boards):
    board, _ = boards

    r = _enrich(org.lead, board["id"])

    assert r.status_code == 403 and r.json()["detail"] == "Only the Intel cell can do this"
