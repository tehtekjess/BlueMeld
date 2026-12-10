"""Two requests that change one team's plan at the same instant (SPEC 4.22): each takes the team's row first, so one
follows the other and sees what it did, and neither fails. On PostgreSQL a route that takes its rows in another order
deadlocks with one that doesn't, which the statuses here show (one of the two is refused with 409)."""

from __future__ import annotations

from collections.abc import Sequence
from functools import partial
from http import HTTPStatus
from typing import Any

import pytest

from bluemeld.plan import hypotheses, service, suggested
from bluemeld.requirements import service as requirements

from conftest import UserClient
from helpers import at_once, held_together, outcomes, tab
from plan_kit import TEXT, add, added, decide, edit, edited, plan_list, plan_url, remove, requirement, set_supporting
from small_org import SmallOrg

OK = (HTTPStatus.OK, None)
CREATED = (HTTPStatus.CREATED, None)
NOT_WAITING = (HTTPStatus.CONFLICT, "That suggestion is not waiting for approval")
SAID = "Better words"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


def _race(monkeypatch: pytest.MonkeyPatch, targets: Sequence[tuple[Any, str]], sends: Sequence[Any]) -> list[Any]:
    """The responses to `sends`, which all reach the functions in `targets` at the same instant."""
    with held_together(monkeypatch, targets, len(sends)):
        return at_once(sends)


def _one(c: UserClient, org: SmallOrg) -> dict[str, Any]:
    """The only hypothesis the plan lists."""
    (h,) = plan_list(c, org)["hypotheses"]
    return dict(h)


def test_an_approval_and_a_withdrawal_at_once_leave_one_of_them(app, org, hunter, monkeypatch):
    h = added(hunter, org)
    sends = [
        partial(decide, tab(app, org.mgmt), org, h["id"], "approve"),
        partial(decide, tab(app, hunter), org, h["id"], "withdraw"),
    ]

    responses = _race(monkeypatch, [(hypotheses, "approve"), (hypotheses, "withdraw")], sends)

    assert sorted(outcomes(responses)) == [OK, NOT_WAITING]
    on_the_plan = [found["id"] for found in plan_list(org.mgmt, org)["hypotheses"]]
    assert on_the_plan == ([h["id"]] if outcomes(responses)[0] == OK else [])


def test_an_approval_and_a_withdrawal_of_a_change_at_once_leave_one_of_them(app, org, hunter, monkeypatch):
    h = added(org.mgmt, org)
    change = edited(hunter, org, h["id"], text=SAID)["change"]
    sends = [
        partial(decide, tab(app, org.mgmt), org, change["id"], "approve"),
        partial(decide, tab(app, hunter), org, change["id"], "withdraw"),
    ]

    responses = _race(monkeypatch, [(hypotheses, "approve"), (hypotheses, "withdraw")], sends)

    assert sorted(outcomes(responses)) == [OK, NOT_WAITING]
    assert _one(org.mgmt, org)["text"] == (SAID if outcomes(responses)[0] == OK else TEXT)


def test_two_people_approving_one_suggestion_at_once_approve_it_once(app, org, hunter, monkeypatch):
    h = added(hunter, org)
    sends = [partial(decide, tab(app, c), org, h["id"], "approve") for c in (org.mgmt, org.intel_lead)]

    responses = _race(monkeypatch, [(hypotheses, "approve")], sends)

    assert sorted(outcomes(responses)) == [OK, NOT_WAITING]
    assert _one(org.mgmt, org)["state"] == "current"


def test_an_approval_never_puts_words_on_the_plan_that_were_changed_at_that_instant(app, org, hunter, monkeypatch):
    """Whoever suggested it words it again as it is approved: the words approved go on the plan, and the new ones wait;
    or the new ones came first, and there is nothing left to approve."""
    h = added(hunter, org)
    sends = [
        partial(decide, tab(app, org.mgmt), org, h["id"], "approve"),
        partial(edit, tab(app, hunter), org, h["id"], text=SAID),
    ]

    responses = _race(monkeypatch, [(hypotheses, "approve"), (hypotheses, "edit")], sends)

    approved, reworded = outcomes(responses)
    assert reworded == OK and approved in (OK, NOT_WAITING)
    now = _one(org.mgmt, org)
    if approved == OK:
        assert (now["state"], now["text"], now["change"]["text"]) == ("current", TEXT, SAID)
    else:
        assert (now["state"], now["text"], now["change"]) == ("suggested", SAID, None)


def test_a_change_approved_as_the_hypothesis_is_edited_keeps_both(app, org, hunter, monkeypatch):
    h = added(org.mgmt, org)
    change = edited(hunter, org, h["id"], text=SAID)["change"]
    sends = [
        partial(decide, tab(app, org.mgmt), org, change["id"], "approve"),
        partial(edit, tab(app, org.intel_lead), org, h["id"], why="A reason", verdict="supported"),
    ]

    responses = _race(monkeypatch, [(hypotheses, "approve"), (hypotheses, "edit")], sends)

    assert outcomes(responses) == [OK, OK]
    now = _one(org.mgmt, org)
    assert (now["text"], now["why"], now["verdict"]) == (SAID, "A reason", "supported")


def test_two_suggestions_at_once_never_pass_the_twenty(app, org, hunter, monkeypatch):
    h = added(org.mgmt, org)
    for n in range(suggested.MAX_WAITING - 1):
        added(hunter, org, f"Suggestion {n}")
    sends = [
        partial(add, tab(app, hunter), org, "One more"),
        partial(edit, tab(app, org.lead), org, h["id"], text=SAID),
    ]

    responses = _race(monkeypatch, [(hypotheses, "add"), (hypotheses, "edit")], sends)

    (refusal,) = [r for r in outcomes(responses) if r not in (OK, CREATED)]
    assert refusal[0] == HTTPStatus.CONFLICT and refusal[1].startswith("20 suggestions are waiting for approval")
    lists = plan_list(org.mgmt, org)["hypotheses"]
    assert sum((r["state"] == "suggested") + (r["change"] is not None) for r in lists) == suggested.MAX_WAITING


def test_two_people_suggesting_changes_to_one_hypothesis_at_once_leave_one_waiting(app, org, hunter, monkeypatch):
    h = added(org.mgmt, org)
    people = {c.me["user"]["id"]: c for c in (hunter, org.lead)}
    sends = [partial(edit, tab(app, c), org, h["id"], text=f"{SAID} {i}") for i, c in people.items()]

    responses = _race(monkeypatch, [(hypotheses, "edit")], sends)

    assert sorted(r.status_code for r in responses) == [HTTPStatus.OK, HTTPStatus.CONFLICT]
    change = _one(org.mgmt, org)["change"]
    assert change["text"] == f"{SAID} {change['by']['id']}"


def test_adding_and_approving_at_once_never_overfill_the_plan(app, org, hunter, monkeypatch):
    monkeypatch.setattr(hypotheses, "MAX_CURRENT", 1)
    h = added(hunter, org)
    sends = [
        partial(add, tab(app, org.mgmt), org, "Another"),
        partial(decide, tab(app, org.intel_lead), org, h["id"], "approve"),
    ]

    responses = _race(monkeypatch, [(hypotheses, "add"), (hypotheses, "approve")], sends)

    (refusal,) = [r for r in outcomes(responses) if r not in (OK, CREATED)]
    assert refusal == (HTTPStatus.CONFLICT, "Keep to 1 hypotheses: remove one first")
    assert [found["state"] for found in plan_list(org.mgmt, org)["hypotheses"]].count("current") == 1


def test_an_edit_and_a_choice_from_the_requirements_side_at_once_both_hold(app, org, monkeypatch):
    first, second = requirement(org, "A?"), requirement(org, "B?")
    h, other = added(org.mgmt, org), added(org.mgmt, org, "Another", requirement_ids=[second])
    sends = [
        partial(edit, tab(app, org.mgmt), org, h["id"], text=SAID),
        partial(edit, tab(app, org.mgmt), org, other["id"], requirement_ids=[first]),
        partial(set_supporting, tab(app, org.intel_lead), org, second, [h["id"]]),
    ]

    responses = _race(monkeypatch, [(hypotheses, "edit"), (hypotheses, "set_supporting")], sends)

    assert outcomes(responses) == [OK] * len(sends)
    now = {found["id"]: (found["text"], found["requirement_ids"]) for found in plan_list(org.mgmt, org)["hypotheses"]}
    assert now == {h["id"]: (SAID, [second]), other["id"]: ("Another", [first])}


def test_two_choices_for_one_requirement_at_once_leave_one_of_them_whole(app, org, monkeypatch):
    req_id = requirement(org)
    ids = [added(org.mgmt, org, f"Hypothesis {n}")["id"] for n in range(4)]
    chosen = [ids[:2], ids[2:]]
    sends = [partial(set_supporting, tab(app, org.mgmt), org, req_id, half) for half in chosen]

    responses = _race(monkeypatch, [(hypotheses, "set_supporting")], sends)

    assert outcomes(responses) == [OK, OK]
    assert [h["id"] for h in plan_list(org.mgmt, org)["hypotheses"] if h["requirement_ids"]] in chosen


def test_a_change_approved_as_its_hypothesis_is_removed_never_brings_it_back(app, org, hunter, monkeypatch):
    h = added(org.mgmt, org)
    change = edited(hunter, org, h["id"], text=SAID)["change"]
    sends = [
        partial(decide, tab(app, org.mgmt), org, change["id"], "approve"),
        partial(remove, tab(app, org.intel_lead), org, h["id"]),
    ]

    responses = _race(monkeypatch, [(hypotheses, "approve"), (hypotheses, "remove")], sends)

    approved, removed = outcomes(responses)
    assert removed == OK and approved in (OK, NOT_WAITING)
    assert plan_list(org.mgmt, org)["hypotheses"] == []


def test_a_change_suggested_as_its_hypothesis_is_removed_never_waits_for_nothing(app, org, hunter, monkeypatch):
    h = added(org.mgmt, org)
    sends = [
        partial(edit, tab(app, hunter), org, h["id"], text=SAID),
        partial(remove, tab(app, org.mgmt), org, h["id"]),
    ]

    responses = _race(monkeypatch, [(hypotheses, "edit"), (hypotheses, "remove")], sends)

    suggestion, removed = outcomes(responses)
    assert removed == OK and suggestion in (OK, (HTTPStatus.NOT_FOUND, "The hypothesis was not found"))
    assert plan_list(org.mgmt, org)["hypotheses"] == []
    assert org.mgmt.ok("get", "/v1/plans/waiting")["hypotheses"] == []


def test_an_approval_and_a_refusal_at_once_leave_one_of_them(app, org, hunter, monkeypatch):
    h = added(hunter, org)
    sends = [
        partial(decide, tab(app, org.mgmt), org, h["id"], "approve"),
        partial(decide, tab(app, org.intel_lead), org, h["id"], "decline"),
    ]

    responses = _race(monkeypatch, [(hypotheses, "approve"), (hypotheses, "decline")], sends)

    assert sorted(outcomes(responses)) == [OK, NOT_WAITING]
    assert len(plan_list(org.mgmt, org)["hypotheses"]) == (outcomes(responses)[0] == OK)


def test_the_working_theory_and_a_hypothesis_are_changed_at_once(app, org, hunter, monkeypatch):
    h = added(hunter, org)
    theory = partial(tab(app, org.mgmt).put, plan_url(org, "/theory"), json={"text": "What is happening"})
    sends = [theory, partial(decide, tab(app, org.intel_lead), org, h["id"], "approve")]

    responses = _race(monkeypatch, [(service, "write_theory"), (hypotheses, "approve")], sends)

    assert outcomes(responses) == [OK, OK]


def test_a_requirements_hypotheses_chosen_as_one_is_removed_ends_with_it_off_the_plan(app, org, monkeypatch):
    req_id, h = requirement(org), added(org.mgmt, org)
    sends = [
        partial(set_supporting, tab(app, org.mgmt), org, req_id, [h["id"]]),
        partial(remove, tab(app, org.intel_lead), org, h["id"]),
    ]

    responses = _race(monkeypatch, [(hypotheses, "set_supporting"), (hypotheses, "remove")], sends)

    chosen, removed = outcomes(responses)
    assert removed == OK and chosen in (OK, (HTTPStatus.NOT_FOUND, "The hypothesis was not found"))
    assert plan_list(org.mgmt, org)["hypotheses"] == []


@pytest.mark.parametrize("status", ["closed", "open"])
def test_tying_a_requirement_as_its_status_changes_neither_waits_for_the_other(app, org, monkeypatch, status):
    """The plan's routes hold the team's row and the requirement's own routes the requirement's and the
    organization's, so neither waits for what the other holds."""
    req_id = requirement(org)
    h = added(org.mgmt, org)
    if status == "open":
        org.mgmt.ok("patch", f"/v1/requirements/{req_id}", json={"status": "closed"})
    sends = [
        partial(set_supporting, tab(app, org.mgmt), org, req_id, [h["id"]]),
        partial(tab(app, org.intel_lead).patch, f"/v1/requirements/{req_id}", json={"status": status}),
    ]

    responses = _race(monkeypatch, [(hypotheses, "set_supporting"), (requirements, "set_status")], sends)

    tied, changed = outcomes(responses)
    assert changed == OK and tied in (OK, (HTTPStatus.UNPROCESSABLE_ENTITY, "That requirement is closed"))
