"""Suggested requirements (SPEC 2.19): anyone who reads the requirements, other than Management, suggests one;
Management approves it onto the list or declines it; whoever suggested it withdraws it while it waits. A
suggestion is off the list until it is approved: it doesn't count toward the 20, isn't ordered, edited, closed or
answered, and nothing is filed under it."""

from __future__ import annotations

from functools import partial
from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog, Organization
from bluemeld.incident.kit import build_kit
from bluemeld.requirements import suggestions

from conftest import UserClient
from helpers import at_once, held_together, outcomes, tab
from small_org import SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


def _add(c: UserClient, text: str = "Did they reach the backup server?", why: str = "") -> dict[str, Any]:
    return dict(c.ok("post", "/v1/requirements", json={"text": text, "why": why}))


def _waiting(c: UserClient) -> list[dict[str, Any]]:
    return list(c.ok("get", "/v1/requirements/suggestions"))


def test_the_intel_cell_and_a_team_member_suggest_and_management_adds(org, hunter):
    added = _add(org.mgmt, "Is data leaving the network?")
    by_intel = _add(org.intel_lead, "Is the actor still active?", "Whether to keep the network isolated")
    by_hunter = _add(hunter)

    assert added["status"] == "open"
    assert (by_intel["status"], by_hunter["status"]) == ("suggested", "suggested")
    assert [r["id"] for r in org.mgmt.ok("get", "/v1/requirements")] == [added["id"]]
    waiting = _waiting(hunter)
    assert [s["id"] for s in waiting] == [by_intel["id"], by_hunter["id"]]
    assert waiting[0]["why"] == "Whether to keep the network isolated"
    assert waiting[1]["by"]["name"] == hunter.me["user"]["name"]


def test_a_suggestion_needs_its_question(org, hunter):
    r = hunter.post("/v1/requirements", json={"text": " "})

    assert r.status_code == 422 and r.json()["detail"] == "Write what needs to be known"


def test_management_approves_a_suggestion_onto_the_end_of_the_list(org, hunter):
    a, b = (_add(org.mgmt, t)["id"] for t in ("A?", "B?"))
    suggested = _add(hunter)
    org.mgmt.ok("put", "/v1/requirements/order", json={"ids": [b, a]})

    approved = org.mgmt.ok("post", f"/v1/requirements/{suggested['id']}/approve")

    assert approved["status"] == "open"
    assert [r["id"] for r in org.mgmt.ok("get", "/v1/requirements")] == [b, a, suggested["id"]]
    assert not _waiting(org.mgmt)


def test_only_management_approves_or_declines(org, hunter):
    suggested = _add(hunter)

    for c in (org.intel_lead, hunter):
        for decision in ("approve", "decline"):
            r = c.post(f"/v1/requirements/{suggested['id']}/{decision}")
            assert r.status_code == 403
            assert r.json()["detail"] == "Only Management approves or declines a suggested requirement"


def test_a_declined_suggestion_is_shown_nowhere(org, hunter):
    suggested = _add(hunter)

    org.mgmt.ok("post", f"/v1/requirements/{suggested['id']}/decline")

    assert not _waiting(org.mgmt)
    assert org.mgmt.get(f"/v1/requirements/{suggested['id']}").status_code == 404
    assert org.mgmt.post(f"/v1/requirements/{suggested['id']}/approve").status_code == 404


def test_whoever_suggested_it_withdraws_it(org, hunter):
    suggested = _add(hunter)

    other = org.intel_lead.post(f"/v1/requirements/{suggested['id']}/withdraw")
    hunter.ok("post", f"/v1/requirements/{suggested['id']}/withdraw")

    assert other.status_code == 403
    assert other.json()["detail"] == "Only the person who suggested a requirement withdraws it"
    assert not _waiting(hunter)


def test_a_requirement_on_the_list_is_not_waiting(org, hunter):
    added = _add(org.mgmt)

    r = org.mgmt.post(f"/v1/requirements/{added['id']}/approve")

    assert r.status_code == 409 and r.json()["detail"] == "That requirement is not waiting for approval"


def test_a_suggestion_is_not_changed_answered_or_filed_under(org, hunter):
    suggested = _add(hunter)
    path = f"/v1/requirements/{suggested['id']}"
    question = {
        "anchor_kind": "workspace",
        "anchor_id": org.ws_id,
        "text": "Proxy logs?",
        "requirement_id": suggested["id"],
    }

    refused = [
        org.mgmt.patch(path, json={"text": "Changed?"}),
        org.mgmt.patch(path, json={"status": "closed"}),
        org.intel_lead.post(f"{path}/answer", json={"text": "Yes.", "confidence": "low"}),
    ]
    filed = org.lead.post(f"/v1/workspaces/{org.ws_id}/questions", json=question)

    assert outcomes(refused) == [(HTTPStatus.CONFLICT, "Approve the suggested requirement first")] * len(refused)
    assert filed.status_code == 422 and filed.json()["detail"] == "That requirement is waiting for approval"


def test_a_suggestion_does_not_count_toward_the_list_until_it_is_approved(org, hunter):
    for n in range(20):
        _add(org.mgmt, f"Requirement {n}?")

    suggested = _add(hunter)
    full = org.mgmt.post(f"/v1/requirements/{suggested['id']}/approve")

    assert suggested["status"] == "suggested"
    assert full.status_code == 409 and full.json()["detail"] == "Keep to 20 requirements: close one first"
    assert [s["id"] for s in _waiting(org.mgmt)] == [suggested["id"]]


def test_at_most_twenty_suggestions_wait(org, hunter):
    for n in range(suggestions.MAX_WAITING):
        _add(hunter, f"Suggestion {n}?")

    r = org.intel_lead.post("/v1/requirements", json={"text": "One more?"})

    assert r.status_code == 409
    assert r.json()["detail"] == (
        "20 suggested requirements are waiting for approval: Management approves or declines them before more "
        "are suggested"
    )


def test_suggesting_and_deciding_are_audited(org, hunter, db):
    kept, dropped, taken_back = (_add(hunter, t) for t in ("A?", "B?", "C?"))
    org.mgmt.ok("post", f"/v1/requirements/{kept['id']}/approve")
    org.mgmt.ok("post", f"/v1/requirements/{dropped['id']}/decline")
    hunter.ok("post", f"/v1/requirements/{taken_back['id']}/withdraw")

    def actions(req_id: str) -> list[str]:
        return sorted(db.scalars(select(AuditLog.action).where(AuditLog.target_id == req_id)).all())

    assert actions(kept["id"]) == ["requirement.approved", "requirement.suggested"]
    assert actions(dropped["id"]) == ["requirement.declined", "requirement.suggested"]
    assert actions(taken_back["id"]) == ["requirement.suggested", "requirement.withdrawn"]


def test_a_suggestion_reaches_management_the_intel_cell_and_every_team(org, hunter, monkeypatch):
    sent: list[str] = []
    monkeypatch.setattr("bluemeld.requirements.service.publish", lambda _db, topic, _type: sent.append(topic))

    _add(hunter)

    assert {"mgmt", "intel", f"ws:{org.ws_id}"} <= set(sent)


def test_the_kit_leaves_suggestions_out(org, hunter, db):
    _add(org.mgmt, "Is data leaving the network?")
    _add(hunter)

    kit = build_kit(db, db.get(Organization, org.org_id))

    assert [r["text"] for r in kit["requirements"]] == ["Is data leaving the network?"]


# ---- at the same instant (SPEC 4.22) ------------------------------------------------------------------------


def test_two_approvals_at_once_never_overfill_the_list(app, org, hunter, monkeypatch):
    for n in range(19):
        _add(org.mgmt, f"Requirement {n}?")
    waiting = [_add(hunter, f"Suggestion {n}?")["id"] for n in (1, 2)]
    sends = [partial(tab(app, org.mgmt).post, f"/v1/requirements/{req_id}/approve") for req_id in waiting]

    with held_together(monkeypatch, [(suggestions, "approve")], len(sends)):
        responses = at_once(sends)

    assert sorted(outcomes(responses)) == [
        (HTTPStatus.OK, None),
        (HTTPStatus.CONFLICT, "Keep to 20 requirements: close one first"),
    ]
    assert len(org.mgmt.ok("get", "/v1/requirements")) == 20


def test_an_approval_and_a_withdrawal_at_once_leave_one_of_them(app, org, hunter, monkeypatch):
    req_id = _add(hunter)["id"]
    sends = [
        partial(tab(app, org.mgmt).post, f"/v1/requirements/{req_id}/approve"),
        partial(tab(app, hunter).post, f"/v1/requirements/{req_id}/withdraw"),
    ]

    with held_together(monkeypatch, [(suggestions, "approve"), (suggestions, "withdraw")], len(sends)):
        responses = at_once(sends)

    assert sorted(r.status_code for r in responses) == [HTTPStatus.OK, HTTPStatus.CONFLICT]
    assert "That requirement is not waiting for approval" in [r.json().get("detail") for r in responses]
