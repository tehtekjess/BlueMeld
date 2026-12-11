"""A team's questions (SPEC 2.21): Management and the Intel cell add, change, move and remove them, each under one of
the team's hypotheses or straight under a requirement; `GET /plan/list` shows them in the order they are worked. What
anyone else suggests is in test_plan_question_suggestions.py, their order and owners in test_plan_question_order.py,
their answers in test_plan_question_answers.py, and what happens at the same instant in
test_races_plan_questions.py."""

from __future__ import annotations

from collections.abc import Callable
from functools import partial
from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog
from bluemeld.plan import questions
from bluemeld.plan.models import PlanHypothesis, PlanQuestion, PlanQuestionAnswer
from bluemeld.plan.suggested import ItemState
from bluemeld.requirements.models import Requirement, RequirementStatus

from conftest import UserClient
from helpers import outcomes
from plan_kit import (
    QUESTION,
    TACTIC,
    added,
    another_organizations_requirement,
    answer,
    ask,
    close_requirement,
    decide_question,
    done,
    edit_question,
    edited,
    just_before_the_lock,
    listed_question,
    live_updates,
    move,
    order_of_work,
    person,
    plan_list,
    plan_url,
    remove,
    remove_question,
    reopen,
    requirement,
    set_level,
    set_owner,
    told,
)
from small_org import SmallOrg

HYPOTHESIS_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The hypothesis was not found")
NOT_FOUND = (HTTPStatus.NOT_FOUND, "The question was not found")
UNDER_ONE = (HTTPStatus.UNPROCESSABLE_ENTITY, "Put the question under one hypothesis or one requirement")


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


# ---- the list --------------------------------------------------------------------------------------------


def test_a_new_plan_lists_no_questions(org):
    assert plan_list(org.lead, org)["questions"] == []


def test_management_and_the_intel_cell_add_a_question_to_the_plan(org, hyp):
    by_mgmt = done(ask(org.mgmt, org, hypothesis_id=hyp))
    by_intel = done(ask(org.intel_lead, org, "Who else was written to?", hypothesis_id=hyp, level="low"))

    assert plan_list(org.lead, org)["questions"] == [by_mgmt, by_intel]
    assert by_mgmt | {"id": "", "at": "", "updated_at": ""} == {
        "id": "",
        "text": QUESTION,
        "hypothesis_id": hyp,
        "requirement": None,
        "level": "medium",
        "state": "current",
        "status": "open",
        "owner": None,
        "answer": None,
        "reopened": None,
        "rows": 0,
        "rows_answered": 0,
        "rows_started": 0,
        "change": None,
        "investigations": [],
        "by": person(org.mgmt),
        "at": "",
        "updated_at": "",
        "decided_by": None,
        "decided_at": None,
    }
    assert (by_intel["level"], by_intel["state"]) == ("low", "current")


def test_a_question_sits_straight_under_a_requirement(org):
    req_id = requirement(org, "How did they get in?")

    q = done(ask(org.mgmt, org, requirement_id=req_id))

    assert q["hypothesis_id"] is None
    assert q["requirement"] == {"id": req_id, "text": "How did they get in?", "on_list": True}
    assert plan_list(org.lead, org)["questions"] == [q]


@pytest.mark.parametrize(
    ("fields", "message"),
    [
        ({"text": "  "}, "Write the question"),
        (
            {"text": "x" * (questions.MAX_TEXT_CHARS + 1)},
            f"Keep the question to {questions.MAX_TEXT_CHARS} characters",
        ),
        ({"hypothesis_id": "phy_a", "requirement_id": "req_b"}, UNDER_ONE[1]),
    ],
    ids=["no-words", "long-words", "under-two-things"],
)
def test_a_question_is_checked_as_it_is_added_and_as_it_is_changed(org, hyp, fields, message):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp))

    refused = [ask(org.mgmt, org, **{"hypothesis_id": hyp, **fields}), edit_question(org.mgmt, org, q["id"], **fields)]

    assert outcomes(refused) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)] * len(refused)
    assert plan_list(org.mgmt, org)["questions"] == [q]


def test_a_question_sits_under_something(org):
    refused = [ask(org.mgmt, org), ask(org.mgmt, org, hypothesis_id=None, requirement_id=None)]

    assert outcomes(refused) == [UNDER_ONE] * len(refused)
    blank = [ask(org.mgmt, org, hypothesis_id=""), ask(org.mgmt, org, requirement_id="")]
    assert [r.status_code for r in blank] == [HTTPStatus.UNPROCESSABLE_ENTITY] * len(blank)


def test_a_questions_priority_is_one_of_three(org, hyp):
    r = ask(org.mgmt, org, hypothesis_id=hyp, level="urgent")

    message = "Choose whether the question's priority is high, medium or low"
    assert outcomes([r]) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)]


def test_a_question_takes_as_many_characters_as_its_limit(org, hyp):
    words = "x" * questions.MAX_TEXT_CHARS

    assert done(ask(org.mgmt, org, f"  {words} ", hypothesis_id=hyp))["text"] == words


# ---- what it sits under -----------------------------------------------------------------------------------


def test_a_question_sits_only_under_a_hypothesis_on_the_teams_plan(org, hunter, hyp):
    q = done(ask(org.mgmt, org, requirement_id=requirement(org)))
    suggested = added(hunter, org, "Suggested")["id"]
    change = edited(hunter, org, hyp, text="Other words")["change"]["id"]
    removed = added(org.mgmt, org, "Removed")["id"]
    remove(org.mgmt, org, removed)
    other_team = f"/v1/workspaces/{org.workspace('Second team')}/plan/hypotheses"
    elsewhere = org.mgmt.ok("post", other_team, json={"tactic": TACTIC, "text": "Elsewhere"})["id"]

    for hyp_id in (change, removed, elsewhere, "phy_none"):
        refused = [c(hypothesis_id=hyp_id) for c in (partial(ask, org.mgmt, org), partial(ask, hunter, org))]
        refused += [edit_question(c, org, q["id"], hypothesis_id=hyp_id) for c in (org.mgmt, hunter)]
        assert outcomes(refused) == [HYPOTHESIS_NOT_FOUND] * len(refused)
    waiting = [
        ask(org.mgmt, org, hypothesis_id=suggested),
        edit_question(hunter, org, q["id"], hypothesis_id=suggested),
    ]
    message = "Approve the suggested hypothesis first"
    assert outcomes(waiting) == [(HTTPStatus.CONFLICT, message)] * len(waiting)


def test_a_question_sits_only_under_a_requirement_on_the_list(org, hunter, hyp, db):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp))
    closed = requirement(org, "Closed?")
    close_requirement(org, closed)
    suggested = hunter.ok("post", "/v1/requirements", json={"text": "Suggested?"})["id"]
    refusals = {
        "req_none": "That requirement was not found",
        closed: "That requirement is closed",
        suggested: "That requirement is waiting for approval",
        another_organizations_requirement(db): "That requirement was not found",
    }

    for req_id, message in refusals.items():
        refused = [ask(c, org, requirement_id=req_id) for c in (org.mgmt, hunter)]
        refused += [edit_question(c, org, q["id"], requirement_id=req_id) for c in (org.mgmt, hunter)]
        assert outcomes(refused) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)] * len(refused)


def test_a_hypothesis_removed_as_a_question_is_put_under_it_is_refused(org, hyp, monkeypatch):
    q = done(ask(org.mgmt, org, requirement_id=requirement(org)))
    just_before_the_lock(monkeypatch, PlanHypothesis, hyp, state=ItemState.REMOVED)

    refused = [ask(org.mgmt, org, hypothesis_id=hyp), edit_question(org.mgmt, org, q["id"], hypothesis_id=hyp)]

    assert outcomes(refused) == [HYPOTHESIS_NOT_FOUND] * len(refused)


def test_a_requirement_closed_as_a_question_is_put_under_it_is_refused(org, hyp, monkeypatch):
    q, req_id = done(ask(org.mgmt, org, hypothesis_id=hyp)), requirement(org)
    just_before_the_lock(monkeypatch, Requirement, req_id, status=RequirementStatus.CLOSED)

    refused = [ask(org.mgmt, org, requirement_id=req_id), edit_question(org.mgmt, org, q["id"], requirement_id=req_id)]

    message = "That requirement is closed"
    assert outcomes(refused) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)] * len(refused)


def test_a_question_removed_as_it_is_changed_stays_removed(org, hyp, monkeypatch):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp))
    just_before_the_lock(monkeypatch, PlanQuestion, q["id"], state=ItemState.REMOVED)

    refused = [
        edit_question(org.mgmt, org, q["id"], text="Other words"),
        move(org.mgmt, org, q["id"], "up"),
        set_level(org.mgmt, org, q["id"], "high"),
        set_owner(org.mgmt, org, q["id"], None),
        reopen(org.mgmt, org, q["id"]),
        remove_question(org.mgmt, org, q["id"]),
    ]

    assert outcomes(refused) == [NOT_FOUND] * len(refused)


def test_a_question_whose_requirement_closes_stays_on_the_plan(org):
    req_id, other = requirement(org, "A?"), requirement(org, "B?")
    q = done(ask(org.mgmt, org, requirement_id=req_id))
    close_requirement(org, req_id)

    assert listed_question(org.lead, org, q["id"])["requirement"] == {"id": req_id, "text": "A?", "on_list": False}
    # its words still change, sent with the requirement it already sits under, and it moves to one on the list
    reworded = done(edit_question(org.mgmt, org, q["id"], text="Other words", requirement_id=req_id))
    assert (reworded["text"], reworded["requirement"]["on_list"]) == ("Other words", False)
    moved = done(edit_question(org.mgmt, org, q["id"], requirement_id=other))
    assert moved["requirement"] == {"id": other, "text": "B?", "on_list": True}


# ---- changing and removing one ----------------------------------------------------------------------------


def test_management_and_the_intel_cell_change_a_questions_words(org, hyp):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp, level="high"))

    after = done(edit_question(org.intel_lead, org, q["id"], text=" Who else opened it? "))

    assert after == {**q, "text": "Who else opened it?", "updated_at": after["updated_at"]}
    assert after["updated_at"] > q["updated_at"] and listed_question(org.lead, org, q["id"]) == after


def test_a_question_moves_between_a_hypothesis_and_a_requirement(org, hyp):
    req_id, other = requirement(org), added(org.mgmt, org, "Another")["id"]
    q = done(ask(org.mgmt, org, hypothesis_id=hyp, level="high"))

    under_requirement = done(edit_question(org.mgmt, org, q["id"], requirement_id=req_id))
    under_other = done(edit_question(org.mgmt, org, q["id"], hypothesis_id=other, text="In other words"))

    assert (under_requirement["hypothesis_id"], under_requirement["requirement"]["id"]) == (None, req_id)
    assert (under_other["hypothesis_id"], under_other["requirement"]) == (other, None)
    assert (under_other["text"], under_other["level"]) == ("In other words", "high")


def test_a_change_that_changes_nothing_is_refused(org, hyp):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp))

    refused = [
        edit_question(org.mgmt, org, q["id"], **sent)
        for sent in ({}, {"text": f" {QUESTION} "}, {"text": QUESTION, "hypothesis_id": hyp, "requirement_id": None})
    ]

    message = "The question already says that"
    assert outcomes(refused) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)] * len(refused)


def test_a_removed_question_leaves_the_plan_and_its_answers_are_kept(org, hyp, db):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp))
    answer(org.mgmt, org, q["id"], "No.")

    r = remove_question(org.intel_lead, org, q["id"])

    assert r.json() == {"ok": True} and plan_list(org.lead, org)["questions"] == []
    again = [remove_question(org.mgmt, org, q["id"]), edit_question(org.mgmt, org, q["id"], text="Back again")]
    assert outcomes(again) == [NOT_FOUND] * len(again)
    assert db.scalars(select(PlanQuestionAnswer.text)).all() == ["No."]


def test_only_management_and_the_intel_cell_remove_a_question(org, hunter, hyp):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp))

    refused = [remove_question(c, org, q["id"]) for c in (hunter, org.lead)]

    message = "Only Management and the Intel cell take a question off the plan"
    assert outcomes(refused) == [(HTTPStatus.FORBIDDEN, message)] * len(refused)


def test_a_plan_holds_at_most_three_hundred_questions(org, hunter, hyp, db):
    waiting = done(ask(hunter, org, "One more?", hypothesis_id=hyp))
    db.add_all(
        PlanQuestion(
            org_id=org.org_id, workspace_id=org.ws_id, hypothesis_id=hyp, level="low", position=n, text=f"Question {n}?"
        )
        for n in range(questions.MAX_CURRENT - 1)
    )
    db.commit()
    last = done(ask(org.mgmt, org, "The last?", hypothesis_id=hyp))

    refused = [ask(org.mgmt, org, hypothesis_id=hyp), decide_question(org.mgmt, org, waiting["id"], "approve")]

    assert outcomes(refused) == [(HTTPStatus.CONFLICT, "Keep to 300 questions: remove one first")] * len(refused)
    done(edit_question(hunter, org, last["id"], text="A change is not one more"))
    remove_question(org.mgmt, org, last["id"])
    assert done(ask(org.mgmt, org, "Room again?", hypothesis_id=hyp))["state"] == "current"


# ---- a hypothesis with questions --------------------------------------------------------------------------


def test_a_hypothesis_with_questions_is_not_removed(org, hyp):
    first, second = (done(ask(org.mgmt, org, f"Question {n}?", hypothesis_id=hyp)) for n in range(2))

    refused = remove(org.mgmt, org, hyp)

    assert outcomes([refused]) == [(HTTPStatus.CONFLICT, "Move or remove its questions first")]
    edit_question(org.mgmt, org, first["id"], requirement_id=requirement(org))
    remove_question(org.mgmt, org, second["id"])
    assert remove(org.mgmt, org, hyp).json() == {"ok": True}


def test_removing_a_hypothesis_declines_what_would_put_a_question_under_it(org, hunter, hyp, db):
    other = added(org.mgmt, org, "Another")["id"]
    moved, stays = (done(ask(org.mgmt, org, text, hypothesis_id=other)) for text in ("Moved?", "Stays?"))
    suggested = done(ask(hunter, org, "Suggested?", hypothesis_id=hyp))
    to_hyp = done(edit_question(hunter, org, moved["id"], hypothesis_id=hyp))["change"]
    kept = done(ask(hunter, org, "Kept?", hypothesis_id=other))
    reworded = done(edit_question(hunter, org, stays["id"], text="In other words?"))["change"]

    remove(org.mgmt, org, hyp)

    gone = [decide_question(org.mgmt, org, i, "approve") for i in (suggested["id"], to_hyp["id"])]
    assert outcomes(gone) == [NOT_FOUND] * len(gone)
    states = dict(db.execute(select(PlanQuestion.id, PlanQuestion.state)).tuples().all())
    declined = {i for i, state in states.items() if state == ItemState.DECLINED}
    assert declined == {suggested["id"], to_hyp["id"]}
    (removal,) = db.scalars(select(AuditLog).where(AuditLog.action == "plan.hypothesis_removed")).all()
    assert set(removal.detail["declined"]) == declined
    # what doesn't lead to it goes on waiting
    assert [q["id"] for q in plan_list(org.mgmt, org)["questions"]] == [moved["id"], stays["id"], kept["id"]]
    assert listed_question(org.mgmt, org, stays["id"])["change"] == reworded


def test_a_question_removed_or_moved_earlier_does_not_keep_its_hypothesis_on_the_plan(org, hunter, hyp):
    """Neither does a change that was approved or declined, which still names it."""
    other = added(org.mgmt, org, "Another")["id"]
    q = done(ask(org.mgmt, org, hypothesis_id=other))
    there = done(edit_question(hunter, org, q["id"], hypothesis_id=hyp))["change"]
    done(decide_question(org.mgmt, org, there["id"], "approve"))
    done(edit_question(org.mgmt, org, q["id"], hypothesis_id=other))
    declined = done(edit_question(hunter, org, q["id"], hypothesis_id=hyp))["change"]
    done(decide_question(org.mgmt, org, declined["id"], "decline"))

    assert remove(org.mgmt, org, hyp).json() == {"ok": True}


# ---- who sees them ----------------------------------------------------------------------------------------


def test_another_teams_question_is_not_found_on_this_plan(org, hyp):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp))
    other = f"/v1/workspaces/{org.workspace('Second team')}/plan/questions/{q['id']}"

    refused = [
        org.mgmt.patch(other, json={"text": "x"}),
        org.mgmt.delete(other),
        *(org.mgmt.post(f"{other}/{what}") for what in ("approve", "decline", "withdraw")),
        org.mgmt.post(f"{other}/move", json={"direction": "up"}),
        org.mgmt.put(f"{other}/level", json={"level": "high"}),
        org.mgmt.put(f"{other}/owner", json={"user_id": None}),
        org.mgmt.post(f"{other}/answer", json={"text": "x"}),
        org.mgmt.post(f"{other}/reopen", json={"why": "x"}),
    ]

    assert outcomes(refused) == [NOT_FOUND] * len(refused)


def test_another_team_does_not_see_the_questions(org, hyp):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp))
    outsider = org.person("outsider@other.test", [{"role": "lead", "workspace_id": org.workspace("Second team")}])

    refused = [
        outsider.get(plan_url(org, "/people")),
        ask(outsider, org, hypothesis_id=hyp),
        edit_question(outsider, org, q["id"], text="x"),
        move(outsider, org, q["id"], "up"),
        reopen(outsider, org, q["id"]),
    ]

    assert outcomes(refused) == [(HTTPStatus.NOT_FOUND, "The workspace was not found")] * len(refused)


# ---- audit and live updates -------------------------------------------------------------------------------


def test_each_change_to_the_questions_is_audited(org, hyp, db):
    req_id = requirement(org)
    q = done(ask(org.mgmt, org, hypothesis_id=hyp))["id"]
    done(edit_question(org.mgmt, org, q, text="Other words", requirement_id=req_id))
    remove_question(org.mgmt, org, q)

    rows = db.scalars(select(AuditLog).where(AuditLog.action.like("plan.question%")).order_by(AuditLog.id)).all()

    detail = {"workspace_id": org.ws_id}
    assert [(a.action, a.target_type, a.target_id, a.detail) for a in rows] == [
        ("plan.question_added", "plan_question", q, detail),
        ("plan.question_changed", "plan_question", q, {**detail, "fields": ["text", "requirement_id"]}),
        ("plan.question_removed", "plan_question", q, {**detail, "declined": []}),
    ]


def test_every_change_reaches_the_team_the_intel_cell_and_management(org, hunter, hyp, monkeypatch):
    q, other = (done(ask(org.mgmt, org, f"Question {n}?", hypothesis_id=hyp))["id"] for n in range(2))
    suggested = [done(ask(hunter, org, f"Suggested {n}?", hypothesis_id=hyp))["id"] for n in range(3)]
    sent = live_updates(monkeypatch)
    changes: list[Callable[[], Any]] = [
        partial(ask, org.mgmt, org, "Another?", hypothesis_id=hyp),
        partial(ask, hunter, org, "Suggested?", hypothesis_id=hyp),
        partial(edit_question, org.mgmt, org, q, text="In other words?"),
        partial(edit_question, hunter, org, q, text="In better words?"),
        partial(edit_question, hunter, org, suggested[0], text="In other words?"),
        partial(decide_question, org.mgmt, org, suggested[1], "approve"),
        partial(decide_question, org.mgmt, org, suggested[2], "decline"),
        partial(move, org.lead, org, other, "up"),
        partial(set_level, org.lead, org, q, "high"),
        partial(set_owner, org.lead, org, q, org.lead.me["user"]["id"]),
        partial(answer, org.mgmt, org, q),
        partial(reopen, hunter, org, q),
        partial(remove_question, org.mgmt, org, q),
    ]
    for change in changes:
        sent.clear()
        done(change())
        assert sent == told(org)


def test_the_list_never_shows_a_change_as_a_question(org, hunter, hyp):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp, level="high"))
    done(edit_question(hunter, org, q["id"], text="In other words?"))

    assert [each["id"] for each in plan_list(org.mgmt, org)["questions"]] == [q["id"]]
    assert order_of_work(org.mgmt, org) == [("high", QUESTION)]
