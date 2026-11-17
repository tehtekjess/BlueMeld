"""Questions and campaigns on the mind map (SPEC 2.14, 2.15): how much of a question, an answer, a
campaign's name and theory is kept, what an answer may cite, the rules for naming a campaign, and
the audit trail of each step."""

from __future__ import annotations

from typing import Any

import pytest

from helpers import new_board
from small_org import SmallOrg

QUESTION_LIMIT, ANSWER_LIMIT = 4000, 8000
NAME_LIMIT, THEORY_LIMIT = 200, 20_000


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def two_boards(org: SmallOrg) -> list[str]:
    return [
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": t})["investigation"]["id"]
        for t in ("Beacon", "Phish")
    ]


def _ask(org: SmallOrg, anchor_kind: str, anchor_id: str, **body: Any) -> Any:
    question = {"anchor_kind": anchor_kind, "anchor_id": anchor_id, "text": "Which host?", "for_kind": "team", **body}
    return org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/questions", json=question)


def _campaign(org: SmallOrg, boards: list[str], **body: Any) -> Any:
    fields = {"name": "Invoice lures", "board_ids": boards, **body}
    return org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/campaigns", json=fields)


def _actions(org: SmallOrg, prefix: str, target_id: str) -> set[str]:
    entries = org.admin.ok("get", "/v1/admin/audit", params={"action": prefix, "target_id": target_id})
    return {e["action"] for e in entries}


# ---- questions (SPEC 2.14) ----------------------------------------------------------------------


def test_a_question_and_its_answer_are_kept_to_their_limits(org, two_boards):
    question = _ask(org, "investigation", two_boards[0], text="q" * (QUESTION_LIMIT + 1))

    answer = org.lead.ok("post", f"/v1/questions/{question['id']}/answer", json={"answer": "a" * (ANSWER_LIMIT + 1)})

    assert (len(question["text"]), len(answer["answer"])) == (QUESTION_LIMIT, ANSWER_LIMIT)


def test_an_answer_cites_no_tombstoned_evidence(org):
    board = new_board(org.lead, org.ws_id, complete=False)
    org.lead.ok("post", f"/v1/evidence/{board['evidence']['id']}/tombstone", json={"reason": "wrong file"})
    question = _ask(org, "investigation", board["id"])

    r = org.lead.post(
        f"/v1/questions/{question['id']}/answer",
        json={"status": "answered", "answer": "See the log", "evidence_ids": [board["evidence"]["id"]]},
    )

    assert (r.status_code, r.json()["detail"]) == (422, "Evidence must come from this team's boards")


def test_asking_answering_reopening_and_removing_are_audited(org, two_boards):
    question = _ask(org, "investigation", two_boards[0], for_kind="intel")
    url = f"/v1/questions/{question['id']}"
    org.intel_lead.ok("post", f"{url}/answer", json={"status": "answered", "answer": "WKS-OPS-11"})
    org.lead.ok("post", f"{url}/reopen")
    org.intel_lead.ok("post", f"{url}/answer", json={"status": "cant", "answer": "No telemetry"})

    org.lead.ok("delete", url)

    assert _actions(org, "question.", question["id"]) == {
        "question.asked",
        "question.answered",
        "question.reopened",
        "question.cant_answer",
        "question.removed",
    }


# ---- campaigns (SPEC 2.15) ----------------------------------------------------------------------


def test_a_campaigns_name_and_theory_are_kept_to_their_limits(org, two_boards):
    campaign = _campaign(org, two_boards, name="c" * (NAME_LIMIT + 1))

    edited = org.lead.ok("patch", f"/v1/campaigns/{campaign['id']}", json={"theory_text": "t" * (THEORY_LIMIT + 1)})

    assert (len(campaign["name"]), len(edited["theory_text"])) == (NAME_LIMIT, THEORY_LIMIT)


def test_a_campaign_needs_two_of_the_teams_boards(org, two_boards):
    r = org.lead.post(
        f"/v1/workspaces/{org.ws_id}/campaigns", json={"name": "Lures", "board_ids": [two_boards[0], two_boards[0]]}
    )

    assert (r.status_code, r.json()["detail"]) == (422, "A campaign needs at least two boards from this team")


def test_a_campaign_needs_a_name(org, two_boards):
    r = org.lead.post(f"/v1/workspaces/{org.ws_id}/campaigns", json={"name": " ", "board_ids": two_boards})

    assert (r.status_code, r.json()["detail"]) == (422, "Name the campaign")


def test_writing_the_theory_makes_it_the_teams_own(org, two_boards):
    campaign = _campaign(org, two_boards)

    edited = org.lead.ok("patch", f"/v1/campaigns/{campaign['id']}", json={"theory_text": "Ours."})

    assert edited["theory_mode"] == "own"


def test_deleting_a_campaign_deletes_its_questions(org, two_boards):
    campaign = _campaign(org, two_boards)
    question = _ask(org, "campaign", campaign["id"])

    org.lead.ok("delete", f"/v1/campaigns/{campaign['id']}")

    assert question["id"] not in {q["id"] for q in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/questions")}


def test_every_campaign_change_is_audited(org, two_boards):
    campaign = _campaign(org, two_boards)
    url = f"/v1/campaigns/{campaign['id']}"
    org.lead.ok("patch", url, json={"confidence": "likely"})
    org.lead.ok("patch", url, json={"status": "closed"})
    org.lead.ok("patch", url, json={"status": "open"})
    org.lead.ok("post", f"{url}/draft")

    org.lead.ok("delete", url)

    assert _actions(org, "campaign.", campaign["id"]) == {
        "campaign.created",
        "campaign.updated",
        "campaign.closed",
        "campaign.reopened",
        "campaign.draft_requested",
        "campaign.deleted",
    }
