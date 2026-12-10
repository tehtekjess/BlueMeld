"""Suggested hypotheses (SPEC 2.21): anyone on the team suggests one, or a change to one, and Management or the Intel
cell approves or declines it; whoever suggested it withdraws it while it waits, or words it again. A change records the
fields it sets, and approving it copies those alone."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import delete, select

from bluemeld.boards.models import Tactic
from bluemeld.core.models import AuditLog
from bluemeld.plan import suggested
from bluemeld.plan.models import PlanHypothesis
from bluemeld.plan.suggested import ItemState

from conftest import UserClient
from helpers import outcomes
from plan_kit import (
    TEXT,
    add,
    added,
    close_requirement,
    decide,
    decided,
    edit,
    edited,
    listed,
    plan_list,
    plan_url,
    remove,
    requirement,
    set_supporting,
)
from small_org import SmallOrg

NOT_FOUND = (HTTPStatus.NOT_FOUND, "The hypothesis was not found")
NOT_WAITING = (HTTPStatus.CONFLICT, "That suggestion is not waiting for approval")
DECISIONS = ("approve", "decline", "withdraw")


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


def _person(c: UserClient) -> dict[str, Any]:
    return {"id": c.me["user"]["id"], "name": c.me["user"]["name"]}


# ---- a new hypothesis -----------------------------------------------------------------------------------


def test_someone_on_the_team_suggests_a_hypothesis_that_management_approves(org, hunter):
    req_id = requirement(org)
    h = added(hunter, org, requirement_ids=[req_id])

    approved = decided(org.mgmt, org, h["id"], "approve")

    assert (h["state"], h["requirement_ids"], h["decided_by"]) == ("suggested", [req_id], None)
    assert (approved["id"], approved["state"], approved["requirement_ids"]) == (h["id"], "current", [req_id])
    assert approved["by"] == _person(hunter) and approved["decided_by"] == _person(org.mgmt)
    assert approved["decided_at"] is not None
    assert plan_list(hunter, org)["hypotheses"] == [approved]


def test_a_teams_lead_suggests_as_anyone_on_it_does(org):
    assert added(org.lead, org)["state"] == "suggested"


def test_a_declined_hypothesis_is_shown_nowhere(org, hunter):
    h = added(hunter, org)

    assert decided(org.intel_lead, org, h["id"], "decline") == {"ok": True}

    assert plan_list(org.mgmt, org)["hypotheses"] == []
    again = [decide(org.mgmt, org, h["id"], what) for what in DECISIONS]
    assert outcomes(again) == [NOT_FOUND] * len(again)


def test_whoever_suggested_a_hypothesis_withdraws_it_and_nobody_else(org, hunter):
    h = added(hunter, org)

    others = [decide(c, org, h["id"], "withdraw") for c in (org.lead, org.mgmt)]
    decided(hunter, org, h["id"], "withdraw")

    message = "Only the person who suggested it withdraws it"
    assert outcomes(others) == [(HTTPStatus.FORBIDDEN, message)] * len(others)
    assert plan_list(org.mgmt, org)["hypotheses"] == []
    assert outcomes([decide(hunter, org, h["id"], "withdraw")]) == [NOT_FOUND]


def test_only_management_and_the_intel_cell_approve_or_decline(org, hunter):
    h = added(hunter, org)

    refused = [decide(c, org, h["id"], what) for c in (hunter, org.lead) for what in ("approve", "decline")]

    message = "Only Management and the Intel cell approve or decline a suggested hypothesis"
    assert outcomes(refused) == [(HTTPStatus.FORBIDDEN, message)] * len(refused)


def test_a_hypothesis_on_the_plan_is_not_waiting(org, hunter):
    direct, approved = added(org.mgmt, org), added(hunter, org, "Suggested")
    decided(org.mgmt, org, approved["id"], "approve")

    refused = [
        decide(org.mgmt, org, direct["id"], "approve"),
        decide(org.mgmt, org, direct["id"], "decline"),
        decide(hunter, org, approved["id"], "withdraw"),
    ]

    assert outcomes(refused) == [NOT_WAITING] * len(refused)


def test_a_suggestion_is_approved_before_anything_else_is_done_with_it(org, hunter):
    h = added(hunter, org)

    refused = [
        edit(org.mgmt, org, h["id"], text="Other words"),
        edit(org.lead, org, h["id"], text="Other words"),
        edit(org.mgmt, org, h["id"], verdict="supported"),
        remove(org.mgmt, org, h["id"]),
    ]

    assert outcomes(refused) == [(HTTPStatus.CONFLICT, "Approve the suggested hypothesis first")] * len(refused)
    assert listed(org.mgmt, org, h["id"]) == h


def test_rewording_ones_own_suggestion_makes_a_new_one_in_its_place(org, hunter):
    req_id, new_req = requirement(org, "A?"), requirement(org, "B?")
    h = added(hunter, org, why="A guess", requirement_ids=[req_id])

    reworded = edited(hunter, org, h["id"], text="Better words")
    tied = edited(hunter, org, reworded["id"], requirement_ids=[new_req])

    assert len({h["id"], reworded["id"], tied["id"]}) == 3
    assert (reworded["text"], reworded["why"], reworded["requirement_ids"]) == ("Better words", "A guess", [req_id])
    assert (tied["text"], tied["state"], tied["requirement_ids"]) == ("Better words", "suggested", [new_req])
    assert plan_list(org.mgmt, org)["hypotheses"] == [tied]
    assert outcomes([decide(org.mgmt, org, h["id"], "approve")]) == [NOT_FOUND]  # words they no longer stand by


def test_rewording_ones_own_suggestion_changes_something(org, hunter):
    h = added(hunter, org)

    r = edit(hunter, org, h["id"], text=f" {TEXT} ")

    assert outcomes([r]) == [(HTTPStatus.UNPROCESSABLE_ENTITY, "The hypothesis already says that")]
    assert plan_list(org.mgmt, org)["hypotheses"] == [h]


# ---- a change to one -------------------------------------------------------------------------------------


def test_someone_on_the_team_suggests_a_change_that_waits_beside_the_hypothesis(org, hunter):
    h = added(org.mgmt, org, why="A guess")

    after = edited(hunter, org, h["id"], text="Better words")

    change = after["change"]
    assert after == {**h, "change": change} and listed(org.mgmt, org, h["id"]) == after
    assert change == {
        "id": change["id"],
        "tactic": None,
        "text": "Better words",
        "why": None,
        "requirement_ids": None,
        "by": _person(hunter),
        "at": change["at"],
    }
    assert len(plan_list(org.mgmt, org)["hypotheses"]) == 1  # the change is not a row of the list


def test_an_approved_change_is_made_to_the_hypothesis(org, hunter):
    req_id = requirement(org)
    h = added(org.mgmt, org, why="A guess")
    sent = {"tactic": "execution", "text": "Better words", "why": "", "requirement_ids": [req_id]}
    change = edited(hunter, org, h["id"], **sent)["change"]

    approved = decided(org.intel_lead, org, change["id"], "approve")

    assert {key: change[key] for key in sent} == sent
    assert {key: approved[key] for key in sent} == sent
    assert approved["id"] == h["id"] and approved["change"] is None and approved["by"] == h["by"]
    assert approved["updated_at"] > h["updated_at"]
    assert outcomes([decide(org.mgmt, org, change["id"], "approve")]) == [NOT_WAITING]


def test_approving_a_change_never_undoes_an_edit_made_while_it_waited(org, hunter):
    """The dialog sends every field, so the ones the suggester left as they were are not the change's to set."""
    req_id = requirement(org)
    h = added(org.mgmt, org, why="A guess")
    everything = {"tactic": h["tactic"], "text": "Better words", "why": h["why"], "requirement_ids": []}
    change = edited(hunter, org, h["id"], **everything)["change"]
    meanwhile = {"tactic": "execution", "why": "WINWORD.EXE started PowerShell.", "verdict": "supported"}
    edited(org.mgmt, org, h["id"], **meanwhile, requirement_ids=[req_id])

    waiting = listed(org.mgmt, org, h["id"])["change"]
    approved = decided(org.mgmt, org, change["id"], "approve")

    assert waiting == change  # it goes on waiting
    assert approved["text"] == "Better words"
    assert {key: approved[key] for key in meanwhile} == meanwhile and approved["requirement_ids"] == [req_id]


def test_approving_a_change_of_requirements_leaves_the_words_as_they_are(org, hunter):
    first, second = requirement(org, "A?"), requirement(org, "B?")
    h = added(org.mgmt, org, requirement_ids=[first])
    change = edited(hunter, org, h["id"], requirement_ids=[second])["change"]
    edited(org.mgmt, org, h["id"], text="Other words")

    approved = decided(org.mgmt, org, change["id"], "approve")

    assert change["text"] is None and change["requirement_ids"] == [second]
    assert (approved["text"], approved["requirement_ids"]) == ("Other words", [second])


def test_a_change_that_asks_for_no_requirements_leaves_the_hypothesis_with_none(org, hunter):
    h = added(org.mgmt, org, requirement_ids=[requirement(org)])
    change = edited(hunter, org, h["id"], requirement_ids=[])["change"]
    assert change["requirement_ids"] == [] and listed(org.lead, org, h["id"])["requirement_ids"] != []

    decided(org.mgmt, org, change["id"], "approve")

    assert listed(org.lead, org, h["id"])["requirement_ids"] == []


def test_an_approved_change_drops_a_requirement_for_good_even_one_closed_while_it_waited(org, hunter):
    kept, dropped = requirement(org, "A?"), requirement(org, "B?")
    h = added(org.mgmt, org, requirement_ids=[dropped])
    change = edited(hunter, org, h["id"], requirement_ids=[kept])["change"]
    close_requirement(org, dropped)

    decided(org.mgmt, org, change["id"], "approve")
    org.mgmt.ok("patch", f"/v1/requirements/{dropped}", json={"status": "open"})

    assert listed(org.lead, org, h["id"])["requirement_ids"] == [kept]


def test_a_change_that_sets_no_requirements_leaves_them_as_they_are(org, hunter):
    req_id = requirement(org)
    h = added(org.mgmt, org, requirement_ids=[req_id])
    change = edited(hunter, org, h["id"], why="A reason")["change"]

    assert decided(org.mgmt, org, change["id"], "approve")["requirement_ids"] == [req_id]


def test_a_requirement_closed_while_a_change_waits_does_not_stop_its_approval(org, hunter):
    kept, closed, new = (requirement(org, t) for t in ("A?", "B?", "C?"))
    h = added(org.mgmt, org, requirement_ids=[kept])
    change = edited(hunter, org, h["id"], requirement_ids=[closed, new])["change"]
    close_requirement(org, closed)

    shown = listed(org.mgmt, org, h["id"])["change"]
    approved = decided(org.mgmt, org, change["id"], "approve")

    assert shown["requirement_ids"] == approved["requirement_ids"] == [new]
    org.mgmt.ok("patch", f"/v1/requirements/{closed}", json={"status": "open"})
    assert listed(org.mgmt, org, h["id"])["requirement_ids"] == [new, closed]


def test_a_requirement_closed_while_a_hypothesis_waits_does_not_stop_its_approval(org, hunter):
    kept, closed = requirement(org, "A?"), requirement(org, "B?")
    h = added(hunter, org, requirement_ids=[kept, closed])
    close_requirement(org, closed)

    approved = decided(org.mgmt, org, h["id"], "approve")

    assert (approved["state"], approved["requirement_ids"]) == ("current", [kept])


def test_a_requirements_hypotheses_chosen_while_a_change_waits_give_way_to_the_change_approved(org, hunter):
    first, second = requirement(org, "A?"), requirement(org, "B?")
    h = added(org.mgmt, org)
    change = edited(hunter, org, h["id"], requirement_ids=[first])["change"]
    set_supporting(org.mgmt, org, second, [h["id"]])

    approved = decided(org.mgmt, org, change["id"], "approve")

    assert approved["requirement_ids"] == [first]  # the change says which it supports, whole


def test_a_suggestion_whose_tactic_left_the_catalog_is_still_approved(org, hunter, db):
    h = added(hunter, org, tactic="impact")
    db.execute(delete(Tactic).where(Tactic.shortname == "impact"))
    db.commit()

    assert decided(org.mgmt, org, h["id"], "approve")["tactic"] == "impact"


def test_a_tactic_only_a_waiting_change_names_is_listed_too(org, hunter, db):
    h = added(org.mgmt, org)
    edited(hunter, org, h["id"], tactic="impact")
    db.execute(delete(Tactic).where(Tactic.shortname == "impact"))
    db.commit()

    assert plan_list(org.mgmt, org)["tactics"][-1]["id"] == "impact"


def test_one_change_waits_for_a_hypothesis_at_a_time(org, hunter):
    h, other = added(org.mgmt, org), added(org.mgmt, org, "Another")
    edited(hunter, org, h["id"], text="Better words")

    r = edit(org.lead, org, h["id"], text="Other words")

    name = hunter.me["user"]["name"]
    message = f"{name}'s change to this hypothesis is waiting for approval. It has to be approved or declined first."
    assert outcomes([r]) == [(HTTPStatus.CONFLICT, message)]
    assert edited(org.lead, org, other["id"], text="Another, reworded")["change"] is not None


def test_suggesting_again_replaces_ones_own_waiting_change(org, hunter):
    h = added(org.mgmt, org, why="A guess")
    first = edited(hunter, org, h["id"], text="Better words")["change"]

    second = edited(hunter, org, h["id"], why="A reason")["change"]

    assert second["id"] != first["id"] and (second["text"], second["why"]) == (None, "A reason")
    assert outcomes([decide(org.mgmt, org, first["id"], "approve")]) == [NOT_FOUND]
    assert listed(org.mgmt, org, h["id"])["change"] == second


def test_a_declined_or_withdrawn_change_leaves_the_hypothesis_as_it_was(org, hunter):
    h = added(org.mgmt, org)
    declined = edited(hunter, org, h["id"], text="Better words")["change"]
    decided(org.mgmt, org, declined["id"], "decline")
    withdrawn = edited(hunter, org, h["id"], text="Other words")["change"]

    others = decide(org.lead, org, withdrawn["id"], "withdraw")
    decided(hunter, org, withdrawn["id"], "withdraw")

    assert others.status_code == HTTPStatus.FORBIDDEN
    assert plan_list(org.mgmt, org)["hypotheses"] == [h]
    gone = [decide(org.mgmt, org, change["id"], "approve") for change in (declined, withdrawn)]
    assert outcomes(gone) == [NOT_FOUND] * len(gone)


def test_a_change_is_approved_declined_or_withdrawn_and_nothing_else(org, hunter):
    h = added(org.mgmt, org)
    waiting = edited(hunter, org, h["id"], text="Better words")["change"]["id"]
    refused = [edit(c, org, waiting, text="x") for c in (hunter, org.mgmt)] + [remove(org.mgmt, org, waiting)]
    decided(org.mgmt, org, waiting, "approve")

    refused += [edit(org.mgmt, org, waiting, text="x"), remove(org.mgmt, org, waiting)]

    assert outcomes(refused) == [NOT_FOUND] * len(refused)


def test_removing_a_hypothesis_declines_the_change_waiting_on_it(org, hunter, db):
    h = added(org.mgmt, org)
    change = edited(hunter, org, h["id"], text="Better words")["change"]

    remove(org.mgmt, org, h["id"])

    assert outcomes([decide(org.mgmt, org, change["id"], "approve")]) == [NOT_FOUND]
    states = dict(db.execute(select(PlanHypothesis.id, PlanHypothesis.state)).tuples().all())
    assert states == {h["id"]: ItemState.REMOVED, change["id"]: ItemState.DECLINED}
    assert org.mgmt.ok("get", "/v1/plans/waiting")["hypotheses"] == []


# ---- how many wait --------------------------------------------------------------------------------------


def test_at_most_twenty_suggestions_wait_on_a_plan_changes_included(org, hunter):
    h, other = added(org.mgmt, org), added(org.mgmt, org, "Another")
    change = edited(hunter, org, h["id"], text="Better words")["change"]
    for n in range(suggested.MAX_WAITING - 1):
        added(hunter, org, f"Suggestion {n}")

    refused = [add(org.lead, org, "One more"), edit(org.lead, org, other["id"], text="One more")]

    message = (
        "20 suggestions are waiting for approval on this plan: Management or the Intel cell approves or declines them "
        "before more are suggested"
    )
    assert outcomes(refused) == [(HTTPStatus.CONFLICT, message)] * len(refused)
    # one's own is replaced, and takes no more room
    change = edited(hunter, org, h["id"], text="Even better words")["change"]
    assert added(org.mgmt, org, "Management adds all the same")["state"] == "current"
    decided(org.mgmt, org, change["id"], "decline")
    assert added(org.lead, org, "Room again")["state"] == "suggested"


def test_each_teams_suggestions_are_counted_apart(org, hunter, db):
    other_ws = org.workspace("Second team")
    db.add_all(
        PlanHypothesis(org_id=org.org_id, workspace_id=other_ws, state=ItemState.SUGGESTED, text=f"Suggestion {n}")
        for n in range(suggested.MAX_WAITING)
    )
    db.commit()

    assert added(hunter, org)["state"] == "suggested"


# ---- what waits, audit ------------------------------------------------------------------------------------


def test_the_teams_with_a_hypothesis_waiting_are_listed_for_those_who_decide(org, hunter):
    other_ws = org.workspace("Second team")
    h = org.mgmt.ok("post", f"/v1/workspaces/{other_ws}/plan/hypotheses", json={"tactic": "impact", "text": TEXT})
    other = org.person("other-team@other.test", [{"role": "lead", "workspace_id": other_ws}])
    nothing = org.mgmt.ok("get", "/v1/plans/waiting")
    mine = [added(hunter, org, f"Suggestion {n}") for n in range(2)]
    changed = other.ok("patch", f"/v1/workspaces/{other_ws}/plan/hypotheses/{h['id']}", json={"why": "Because"})

    both = [c.ok("get", "/v1/plans/waiting") for c in (org.mgmt, org.intel_lead)]

    assert nothing == {"theory": [], "hypotheses": [], "questions": []}
    assert both == [{**nothing, "hypotheses": sorted([org.ws_id, other_ws])}] * len(both)
    for suggestion in mine:
        decided(org.mgmt, org, suggestion["id"], "approve")
    org.mgmt.ok("post", f"/v1/workspaces/{other_ws}/plan/hypotheses/{changed['change']['id']}/decline")
    assert org.mgmt.ok("get", "/v1/plans/waiting") == nothing


def test_suggesting_and_deciding_are_audited(org, hunter, db):
    kept = added(hunter, org, "Kept")["id"]
    decided(org.mgmt, org, kept, "approve")
    change = edited(hunter, org, kept, why="A reason")["change"]["id"]
    decided(org.mgmt, org, change, "decline")
    again = edited(hunter, org, kept, why="A better reason")["change"]["id"]
    decided(org.mgmt, org, again, "approve")
    old = added(hunter, org, "Reworded")["id"]
    new = edited(hunter, org, old, text="In other words")["id"]
    decided(hunter, org, new, "withdraw")

    rows = db.scalars(select(AuditLog).where(AuditLog.action.like("plan.%")).order_by(AuditLog.id)).all()

    of_change = {"workspace_id": org.ws_id, "fields": ["why"]}
    assert [(a.action, a.target_id, a.detail) for a in rows] == [
        ("plan.hypothesis_suggested", kept, {"workspace_id": org.ws_id}),
        ("plan.hypothesis_approved", kept, {"workspace_id": org.ws_id}),
        ("plan.hypothesis_change_suggested", kept, {**of_change, "change": change}),
        ("plan.hypothesis_declined", kept, {**of_change, "change": change}),
        ("plan.hypothesis_change_suggested", kept, {**of_change, "change": again}),
        ("plan.hypothesis_approved", kept, {**of_change, "change": again}),
        ("plan.hypothesis_suggested", old, {"workspace_id": org.ws_id}),
        ("plan.hypothesis_suggested", new, {"workspace_id": org.ws_id, "replaces": old}),
        ("plan.hypothesis_withdrawn", new, {"workspace_id": org.ws_id}),
    ]


@pytest.mark.parametrize("what", DECISIONS)
def test_a_decision_reaches_the_team_the_intel_cell_and_management(org, hunter, monkeypatch, what):
    h = added(hunter, org)
    sent: list[str] = []
    monkeypatch.setattr("bluemeld.plan.service.publish", lambda _db, topic, _kind, **_data: sent.append(topic))

    decided(hunter if what == "withdraw" else org.mgmt, org, h["id"], what)

    assert sent == [f"ws:{org.ws_id}", "intel", "mgmt"]


def test_another_organization_neither_sees_nor_decides_a_suggestion(demo, client_for, org, hunter):
    h = added(hunter, org)
    mara = client_for("mara")

    refused = [mara.get(plan_url(org, "/list")), decide(mara, org, h["id"], "approve")]

    assert outcomes(refused) == [(HTTPStatus.NOT_FOUND, "The workspace was not found")] * len(refused)
    assert org.ws_id not in mara.ok("get", "/v1/plans/waiting")["hypotheses"]
