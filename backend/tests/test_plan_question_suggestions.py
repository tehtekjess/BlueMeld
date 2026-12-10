"""Suggested questions (SPEC 2.21): anyone on the team suggests one, or a change to one, and Management or the Intel
cell approves or declines it, as they do a hypothesis. A change records the fields it sets, and approving it copies
those alone; one that moves a question sets the one thing it would sit under."""

from __future__ import annotations

from functools import partial
from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog
from bluemeld.plan import suggested
from bluemeld.plan.models import PlanHypothesis, PlanQuestion
from bluemeld.plan.suggested import ItemState
from bluemeld.requirements.models import Requirement, RequirementStatus

from conftest import UserClient
from helpers import outcomes
from plan_kit import (
    QUESTION,
    add,
    added,
    answer,
    ask,
    close_requirement,
    decide_question,
    done,
    edit,
    edit_question,
    just_before_the_lock,
    listed_question,
    move,
    person,
    plan_list,
    plan_url,
    remove_question,
    reopen,
    requirement,
    set_level,
    set_owner,
)
from small_org import SmallOrg

NOT_FOUND = (HTTPStatus.NOT_FOUND, "The question was not found")
NOT_WAITING = (HTTPStatus.CONFLICT, "That suggestion is not waiting for approval")
DECISIONS = ("approve", "decline", "withdraw")


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


@pytest.fixture
def hyp(org: SmallOrg) -> str:
    """A hypothesis on the team's plan; its id."""
    return str(added(org.mgmt, org)["id"])


@pytest.fixture
def q(org: SmallOrg, hyp: str) -> dict[str, Any]:
    """A question on the team's plan, under `hyp`, as the API returned it."""
    return done(ask(org.mgmt, org, hypothesis_id=hyp))


# ---- a new question ---------------------------------------------------------------------------------------


def test_someone_on_the_team_suggests_a_question_that_management_approves(org, hunter, hyp):
    suggestion = done(ask(hunter, org, hypothesis_id=hyp, level="high"))

    approved = done(decide_question(org.mgmt, org, suggestion["id"], "approve"))

    assert (suggestion["state"], suggestion["level"], suggestion["decided_by"]) == ("suggested", "high", None)
    assert (approved["id"], approved["state"], approved["level"]) == (suggestion["id"], "current", "high")
    assert approved["by"] == person(hunter) and approved["decided_by"] == person(org.mgmt)
    assert approved["decided_at"] is not None
    assert plan_list(hunter, org)["questions"] == [approved]


def test_a_teams_lead_suggests_as_anyone_on_it_does(org, hyp):
    assert done(ask(org.lead, org, hypothesis_id=hyp))["state"] == "suggested"


def test_a_declined_question_is_shown_nowhere(org, hunter, hyp):
    suggestion = done(ask(hunter, org, hypothesis_id=hyp))

    assert done(decide_question(org.intel_lead, org, suggestion["id"], "decline")) == {"ok": True}

    assert plan_list(org.mgmt, org)["questions"] == []
    again = [decide_question(org.mgmt, org, suggestion["id"], what) for what in DECISIONS]
    assert outcomes(again) == [NOT_FOUND] * len(again)


def test_whoever_suggested_a_question_withdraws_it_and_nobody_else(org, hunter, hyp):
    suggestion = done(ask(hunter, org, hypothesis_id=hyp))

    others = [decide_question(c, org, suggestion["id"], "withdraw") for c in (org.lead, org.mgmt)]
    assert done(decide_question(hunter, org, suggestion["id"], "withdraw")) == {"ok": True}

    message = "Only the person who suggested it withdraws it"
    assert outcomes(others) == [(HTTPStatus.FORBIDDEN, message)] * len(others)
    assert plan_list(org.mgmt, org)["questions"] == []


def test_only_management_and_the_intel_cell_approve_or_decline(org, hunter, hyp):
    suggestion = done(ask(hunter, org, hypothesis_id=hyp))

    refused = [
        decide_question(c, org, suggestion["id"], what) for c in (hunter, org.lead) for what in ("approve", "decline")
    ]

    message = "Only Management and the Intel cell approve or decline a suggested question"
    assert outcomes(refused) == [(HTTPStatus.FORBIDDEN, message)] * len(refused)


def test_a_question_on_the_plan_is_not_waiting(org, hunter, hyp, q):
    approved = done(ask(hunter, org, hypothesis_id=hyp))
    done(decide_question(org.mgmt, org, approved["id"], "approve"))

    refused = [
        decide_question(org.mgmt, org, q["id"], "approve"),
        decide_question(org.mgmt, org, q["id"], "decline"),
        decide_question(hunter, org, approved["id"], "withdraw"),
    ]

    assert outcomes(refused) == [NOT_WAITING] * len(refused)


def _everything_else(org: SmallOrg, pq_id: str) -> list[Any]:
    """The responses to everything but deciding it that can be asked of a question."""
    return [
        edit_question(org.mgmt, org, pq_id, text="Other words"),
        edit_question(org.lead, org, pq_id, text="Other words"),
        move(org.mgmt, org, pq_id, "up"),
        set_level(org.mgmt, org, pq_id, "high"),
        set_owner(org.mgmt, org, pq_id, None),
        answer(org.mgmt, org, pq_id),
        reopen(org.mgmt, org, pq_id),
        remove_question(org.mgmt, org, pq_id),
    ]


def test_a_suggestion_is_approved_before_anything_else_is_done_with_it(org, hunter, hyp):
    suggestion = done(ask(hunter, org, hypothesis_id=hyp))

    refused = _everything_else(org, suggestion["id"])

    assert outcomes(refused) == [(HTTPStatus.CONFLICT, "Approve the suggested question first")] * len(refused)
    assert listed_question(org.mgmt, org, suggestion["id"]) == suggestion


def test_rewording_ones_own_suggestion_makes_a_new_one_in_its_place(org, hunter, hyp):
    req_id = requirement(org)
    suggestion = done(ask(hunter, org, hypothesis_id=hyp, level="low"))

    reworded = done(edit_question(hunter, org, suggestion["id"], text="Better words?"))
    moved = done(edit_question(hunter, org, reworded["id"], requirement_id=req_id))

    assert len({suggestion["id"], reworded["id"], moved["id"]}) == 3
    assert (reworded["text"], reworded["hypothesis_id"], reworded["level"]) == ("Better words?", hyp, "low")
    assert (moved["text"], moved["hypothesis_id"], moved["requirement"]["id"]) == ("Better words?", None, req_id)
    assert plan_list(org.mgmt, org)["questions"] == [moved]
    again = decide_question(org.mgmt, org, suggestion["id"], "approve")
    assert outcomes([again]) == [NOT_FOUND]  # words they no longer stand by


def test_rewording_ones_own_suggestion_changes_something(org, hunter, hyp):
    suggestion = done(ask(hunter, org, hypothesis_id=hyp))

    r = edit_question(hunter, org, suggestion["id"], text=f" {QUESTION} ", hypothesis_id=hyp)

    assert outcomes([r]) == [(HTTPStatus.UNPROCESSABLE_ENTITY, "The question already says that")]
    assert plan_list(org.mgmt, org)["questions"] == [suggestion]


# ---- a change to one --------------------------------------------------------------------------------------


def test_someone_on_the_team_suggests_a_change_that_waits_beside_the_question(org, hunter, q):
    after = done(edit_question(hunter, org, q["id"], text="Better words?", hypothesis_id=q["hypothesis_id"]))

    change = after["change"]
    assert after == {**q, "change": change} and plan_list(org.mgmt, org)["questions"] == [after]
    assert change == {
        "id": change["id"],
        "text": "Better words?",
        "hypothesis_id": None,
        "requirement_id": None,
        "by": person(hunter),
        "at": change["at"],
    }


@pytest.mark.parametrize("to", ["hypothesis_id", "requirement_id"])
def test_a_change_that_moves_a_question_sets_one_thing_for_it_to_sit_under(org, hunter, q, to):
    there = added(org.mgmt, org, "Another")["id"] if to == "hypothesis_id" else requirement(org)
    stays = "requirement_id" if to == "hypothesis_id" else "hypothesis_id"

    change = done(edit_question(hunter, org, q["id"], text=QUESTION, **{to: there}))["change"]
    approved = done(decide_question(org.intel_lead, org, change["id"], "approve"))

    assert (change["text"], change[to], change[stays]) == (None, there, None)
    under = (approved["hypothesis_id"], (approved["requirement"] or {}).get("id"))
    assert under == ((there, None) if to == "hypothesis_id" else (None, there))
    assert approved["id"] == q["id"] and approved["change"] is None and approved["text"] == QUESTION
    assert approved["updated_at"] > q["updated_at"]
    assert outcomes([decide_question(org.mgmt, org, change["id"], "approve")]) == [NOT_WAITING]


def test_approving_a_change_never_undoes_what_was_done_while_it_waited(org, hunter, q):
    """Its dialog sends every field, so the ones the suggester left as they were are not the change's to set."""
    everything = {"text": "Better words?", "hypothesis_id": q["hypothesis_id"], "requirement_id": None}
    change = done(edit_question(hunter, org, q["id"], **everything))["change"]
    req_id, owner = requirement(org), org.lead.me["user"]["id"]
    done(edit_question(org.mgmt, org, q["id"], text="Other words?", requirement_id=req_id))
    for r in (set_level(org.mgmt, org, q["id"], "low"), set_owner(org.mgmt, org, q["id"], owner)):
        done(r)
    done(answer(org.mgmt, org, q["id"], "No."))

    waiting = listed_question(org.mgmt, org, q["id"])["change"]
    approved = done(decide_question(org.mgmt, org, change["id"], "approve"))

    assert waiting == change  # it goes on waiting
    assert approved["text"] == "Better words?"
    assert (approved["hypothesis_id"], approved["requirement"]["id"]) == (None, req_id)
    assert (approved["level"], approved["owner"]["id"], approved["status"]) == ("low", owner, "answered")


def test_approving_a_move_leaves_the_words_as_they_are(org, hunter, q):
    req_id = requirement(org)
    change = done(edit_question(hunter, org, q["id"], requirement_id=req_id))["change"]
    done(edit_question(org.mgmt, org, q["id"], text="Other words?"))

    approved = done(decide_question(org.mgmt, org, change["id"], "approve"))

    assert (approved["text"], approved["requirement"]["id"], approved["hypothesis_id"]) == (
        "Other words?",
        req_id,
        None,
    )


def test_one_change_waits_for_a_question_at_a_time(org, hunter, q):
    first = done(edit_question(hunter, org, q["id"], text="Better words?"))["change"]

    r = edit_question(org.lead, org, q["id"], text="Other words?")

    name = hunter.me["user"]["name"]
    message = f"{name}'s change to this question is waiting for approval. It has to be approved or declined first."
    assert outcomes([r]) == [(HTTPStatus.CONFLICT, message)]
    second = done(edit_question(hunter, org, q["id"], text="Even better words?"))["change"]
    assert outcomes([decide_question(org.mgmt, org, first["id"], "approve")]) == [NOT_FOUND]
    assert listed_question(org.mgmt, org, q["id"])["change"] == second


def test_a_declined_or_withdrawn_change_leaves_the_question_as_it_was(org, hunter, q):
    declined = done(edit_question(hunter, org, q["id"], text="Better words?"))["change"]
    done(decide_question(org.mgmt, org, declined["id"], "decline"))
    withdrawn = done(edit_question(hunter, org, q["id"], text="Other words?"))["change"]
    done(decide_question(hunter, org, withdrawn["id"], "withdraw"))

    assert plan_list(org.mgmt, org)["questions"] == [q]
    gone = [decide_question(org.mgmt, org, change["id"], "approve") for change in (declined, withdrawn)]
    assert outcomes(gone) == [NOT_FOUND] * len(gone)


def test_a_change_is_approved_declined_or_withdrawn_and_nothing_else(org, hunter, q):
    waiting = done(edit_question(hunter, org, q["id"], text="Better words?"))["change"]["id"]

    refused = [*_everything_else(org, waiting), edit_question(hunter, org, waiting, text="x")]
    done(decide_question(org.mgmt, org, waiting, "approve"))
    refused += _everything_else(org, waiting)

    assert outcomes(refused) == [NOT_FOUND] * len(refused)


def test_removing_a_question_declines_the_change_waiting_on_it(org, hunter, q, db):
    change = done(edit_question(hunter, org, q["id"], text="Better words?"))["change"]

    remove_question(org.mgmt, org, q["id"])

    assert outcomes([decide_question(org.mgmt, org, change["id"], "approve")]) == [NOT_FOUND]
    states = dict(db.execute(select(PlanQuestion.id, PlanQuestion.state)).tuples().all())
    assert states == {q["id"]: ItemState.REMOVED, change["id"]: ItemState.DECLINED}
    (removal,) = db.scalars(select(AuditLog).where(AuditLog.action == "plan.question_removed")).all()
    assert removal.detail["declined"] == [change["id"]]
    assert org.mgmt.ok("get", "/v1/plans/waiting")["questions"] == []


# ---- approving checks again what it would sit under --------------------------------------------------------


def test_a_question_whose_requirement_closed_while_it_waited_is_not_approved(org, hunter, q):
    closed = requirement(org)
    new = done(ask(hunter, org, requirement_id=closed))
    move_there = done(edit_question(hunter, org, q["id"], requirement_id=closed))["change"]
    close_requirement(org, closed)

    refused = [decide_question(org.mgmt, org, i, "approve") for i in (new["id"], move_there["id"])]

    message = "The requirement it would sit under is no longer on the list"
    assert outcomes(refused) == [(HTTPStatus.CONFLICT, message)] * len(refused)
    assert listed_question(org.mgmt, org, new["id"])["requirement"]["on_list"] is False
    org.mgmt.ok("patch", f"/v1/requirements/{closed}", json={"status": "open"})
    assert done(decide_question(org.mgmt, org, new["id"], "approve"))["state"] == "current"


def test_other_words_for_a_question_whose_requirement_closed_are_approved(org, hunter):
    req_id = requirement(org)
    q = done(ask(org.mgmt, org, requirement_id=req_id))
    change = done(edit_question(hunter, org, q["id"], text="Better words?"))["change"]
    close_requirement(org, req_id)

    assert done(decide_question(org.mgmt, org, change["id"], "approve"))["text"] == "Better words?"


def _approved_once_it_has_gone(org: SmallOrg, suggestions: list[str], q: dict[str, Any]) -> list[tuple[int, Any]]:
    """The outcomes of approving suggestions that would put a question under something that has just gone: a new
    question, and a change that would move `q`, which both stay as they are."""
    refused = outcomes([decide_question(org.mgmt, org, i, "approve") for i in suggestions])

    listed = [(each["id"], each["state"]) for each in plan_list(org.mgmt, org)["questions"]]
    assert listed == [(q["id"], "current"), (suggestions[0], "suggested")]
    assert listed_question(org.mgmt, org, q["id"])["hypothesis_id"] == q["hypothesis_id"]
    return refused


def test_the_hypothesis_a_question_would_sit_under_is_read_again_as_it_is_approved(org, hunter, q, monkeypatch):
    there = added(org.mgmt, org, "Another")["id"]
    new = done(ask(hunter, org, hypothesis_id=there))
    change = done(edit_question(hunter, org, q["id"], hypothesis_id=there))["change"]
    just_before_the_lock(monkeypatch, PlanHypothesis, there, state=ItemState.REMOVED)

    refused = _approved_once_it_has_gone(org, [new["id"], change["id"]], q)

    message = "The hypothesis it would sit under is no longer on the plan"
    assert refused == [(HTTPStatus.CONFLICT, message)] * len(refused)


def test_the_requirement_a_question_would_sit_under_is_read_again_as_it_is_approved(org, hunter, q, monkeypatch):
    there = requirement(org)
    new = done(ask(hunter, org, requirement_id=there))
    change = done(edit_question(hunter, org, q["id"], requirement_id=there))["change"]
    just_before_the_lock(monkeypatch, Requirement, there, status=RequirementStatus.CLOSED)

    refused = _approved_once_it_has_gone(org, [new["id"], change["id"]], q)

    message = "The requirement it would sit under is no longer on the list"
    assert refused == [(HTTPStatus.CONFLICT, message)] * len(refused)


# ---- how many wait ----------------------------------------------------------------------------------------


def test_at_most_twenty_suggestions_wait_on_a_plan_whatever_they_are(org, hunter, hyp, q):
    change = done(edit_question(hunter, org, q["id"], text="Better words?"))["change"]
    edit(hunter, org, hyp, text="Better words")
    added(hunter, org, "Another")
    for n in range(suggested.MAX_WAITING - 3):
        done(ask(hunter, org, f"Question {n}?", hypothesis_id=hyp))
    other = done(ask(org.mgmt, org, "Another?", hypothesis_id=hyp))

    refused = [
        ask(org.lead, org, "One more?", hypothesis_id=hyp),
        edit_question(org.lead, org, other["id"], text="One more?"),
        add(org.lead, org, "One more"),
    ]

    message = (
        "20 suggestions are waiting for approval on this plan: Management or the Intel cell approves or declines them "
        "before more are suggested"
    )
    assert outcomes(refused) == [(HTTPStatus.CONFLICT, message)] * len(refused)
    # one's own is replaced, and takes no more room
    change = done(edit_question(hunter, org, q["id"], text="Even better words?"))["change"]
    done(decide_question(org.mgmt, org, change["id"], "decline"))
    assert done(ask(org.lead, org, "Room again?", hypothesis_id=hyp))["state"] == "suggested"


# ---- what waits, audit ------------------------------------------------------------------------------------


def test_the_teams_with_a_question_waiting_are_listed_for_those_who_decide(org, hunter, q):
    nothing = org.mgmt.ok("get", "/v1/plans/waiting")
    new = done(ask(hunter, org, hypothesis_id=q["hypothesis_id"]))
    with_new = [c.ok("get", "/v1/plans/waiting") for c in (org.mgmt, org.intel_lead)]
    done(decide_question(org.mgmt, org, new["id"], "approve"))
    change = done(edit_question(hunter, org, q["id"], text="Better words?"))["change"]
    with_change = org.mgmt.ok("get", "/v1/plans/waiting")
    done(decide_question(org.mgmt, org, change["id"], "approve"))

    assert nothing == {"theory": [], "hypotheses": [], "questions": []}
    assert [*with_new, with_change] == [{**nothing, "questions": [org.ws_id]}] * 3
    assert org.mgmt.ok("get", "/v1/plans/waiting") == nothing


def test_suggesting_and_deciding_are_audited(org, hunter, hyp, db):
    kept = done(ask(hunter, org, "Kept?", hypothesis_id=hyp))["id"]
    done(decide_question(org.mgmt, org, kept, "approve"))
    change = done(edit_question(hunter, org, kept, text="Kept, then?"))["change"]["id"]
    done(decide_question(org.mgmt, org, change, "decline"))
    req_id = requirement(org)
    again = done(edit_question(hunter, org, kept, requirement_id=req_id))["change"]["id"]
    done(decide_question(org.mgmt, org, again, "approve"))
    old = done(ask(hunter, org, "Reworded?", hypothesis_id=hyp))["id"]
    new = done(edit_question(hunter, org, old, text="In other words?"))["id"]
    done(decide_question(hunter, org, new, "withdraw"))

    rows = db.scalars(select(AuditLog).where(AuditLog.action.like("plan.question%")).order_by(AuditLog.id)).all()

    detail = {"workspace_id": org.ws_id}
    words, moves = {**detail, "change": change, "fields": ["text"]}, {**detail, "change": again}
    moves["fields"] = ["requirement_id"]
    assert [(a.action, a.target_id, a.detail) for a in rows] == [
        ("plan.question_suggested", kept, detail),
        ("plan.question_approved", kept, detail),
        ("plan.question_change_suggested", kept, words),
        ("plan.question_declined", kept, words),
        ("plan.question_change_suggested", kept, moves),
        ("plan.question_approved", kept, moves),
        ("plan.question_suggested", old, detail),
        ("plan.question_suggested", new, {**detail, "replaces": old}),
        ("plan.question_withdrawn", new, detail),
    ]


def test_withdrawing_reaches_the_team_the_intel_cell_and_management(org, hunter, hyp, monkeypatch):
    suggestion = done(ask(hunter, org, hypothesis_id=hyp))
    sent: list[str] = []
    monkeypatch.setattr("bluemeld.plan.service.publish", lambda _db, topic, _kind, **_data: sent.append(topic))

    done(decide_question(hunter, org, suggestion["id"], "withdraw"))

    assert sent == [f"ws:{org.ws_id}", "intel", "mgmt"]


def test_another_organization_neither_sees_nor_decides_a_suggestion(demo, client_for, org, hunter, hyp):
    suggestion = done(ask(hunter, org, hypothesis_id=hyp))
    mara = client_for("mara")
    asks = [partial(mara.get, plan_url(org, path)) for path in ("/list", "/people")]

    refused = [*(send() for send in asks), decide_question(mara, org, suggestion["id"], "approve")]

    assert outcomes(refused) == [(HTTPStatus.NOT_FOUND, "The workspace was not found")] * len(refused)
    assert org.ws_id not in mara.ok("get", "/v1/plans/waiting")["questions"]
