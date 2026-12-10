"""The answers to a team's questions (SPEC 2.21): Management and the Intel cell answer one, and every answer is kept;
anyone who reads the plan may say that an answered one is not actually answered, and why."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.locks import lock_and_reload
from bluemeld.core.models import AuditLog
from bluemeld.db import new_session, utcnow
from bluemeld.plan import question_answers
from bluemeld.plan.models import PlanQuestion, PlanQuestionAnswer
from bluemeld.plan.suggested import ItemState

from conftest import UserClient
from helpers import outcomes
from plan_kit import added, answer, ask, done, just_before_the_lock, listed_question, person, plan_list, reopen
from small_org import SmallOrg

NOT_ANSWERED = (HTTPStatus.CONFLICT, "Only an answered question is marked as not actually answered")


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


@pytest.fixture
def q(org: SmallOrg) -> dict[str, Any]:
    """A question on the team's plan, as the API returned it."""
    return done(ask(org.mgmt, org, hypothesis_id=added(org.mgmt, org)["id"]))


# ---- answering --------------------------------------------------------------------------------------------


def test_management_and_the_intel_cell_answer_a_question(org, q):
    after = done(answer(org.intel_lead, org, q["id"], " No, only j.moreno did. "))

    assert after["status"] == "answered" and after["updated_at"] > q["updated_at"]
    assert after["answer"] == {
        "text": "No, only j.moreno did.",
        "by": person(org.intel_lead),
        "at": after["answer"]["at"],
    }
    assert plan_list(org.lead, org)["questions"] == [after]
    assert done(answer(org.mgmt, org, q["id"], "Nobody else."))["answer"]["by"] == person(org.mgmt)


def test_answering_again_replaces_the_answer_and_keeps_the_earlier_one(org, q, db):
    for c, text in ((org.mgmt, "No."), (org.intel_lead, "Yes: d.ortiz did.")):
        done(answer(c, org, q["id"], text))

    assert listed_question(org.lead, org, q["id"])["answer"]["text"] == "Yes: d.ortiz did."
    kept = db.scalars(select(PlanQuestionAnswer).order_by(PlanQuestionAnswer.answered_at)).all()
    who = [c.me["user"]["id"] for c in (org.mgmt, org.intel_lead)]
    assert [(a.question_id, a.text, a.answered_by) for a in kept] == [
        (q["id"], "No.", who[0]),
        (q["id"], "Yes: d.ortiz did.", who[1]),
    ]


def test_only_management_and_the_intel_cell_answer_a_question(org, hunter, q):
    refused = [answer(c, org, q["id"]) for c in (hunter, org.lead)]

    message = "Only Management and the Intel cell answer a question on a plan"
    assert outcomes(refused) == [(HTTPStatus.FORBIDDEN, message)] * len(refused)
    assert plan_list(org.lead, org)["questions"] == [q]


def test_a_question_removed_as_it_is_answered_takes_no_answer(org, q, db, monkeypatch):

    def removed_meanwhile(session, row):
        """Someone takes it off the plan after the route has read it, and before it is held."""
        with new_session() as other:
            other.get_one(PlanQuestion, row.id).state = ItemState.REMOVED
            other.commit()
        lock_and_reload(session, row)

    monkeypatch.setattr(question_answers, "lock_and_reload", removed_meanwhile)

    assert outcomes([answer(org.mgmt, org, q["id"])]) == [(HTTPStatus.NOT_FOUND, "The question was not found")]
    assert db.scalars(select(PlanQuestionAnswer)).all() == []


def test_an_answer_says_something_within_its_limit(org, q):
    most = "x" * question_answers.MAX_ANSWER_CHARS

    refused = [answer(org.mgmt, org, q["id"], text) for text in ("  ", f"{most}x")]

    assert outcomes(refused) == [
        (HTTPStatus.UNPROCESSABLE_ENTITY, "Write the answer"),
        (HTTPStatus.UNPROCESSABLE_ENTITY, "Keep the answer to 8000 characters"),
    ]
    assert done(answer(org.mgmt, org, q["id"], most))["answer"]["text"] == most


# ---- saying that it isn't actually answered ---------------------------------------------------------------


@pytest.mark.parametrize("who", ["hunter", "lead", "mgmt", "intel_lead"])
def test_anyone_who_reads_the_plan_says_that_a_question_is_not_actually_answered(org, hunter, q, who):
    c = hunter if who == "hunter" else getattr(org, who)
    answered = done(answer(org.mgmt, org, q["id"], "No."))

    after = done(reopen(c, org, q["id"], " Only FS-01 was searched. "))

    assert after["status"] == "reopened" and after["updated_at"] > answered["updated_at"]
    assert after["reopened"] == {
        "why": "Only FS-01 was searched.",
        "by": person(c),
        "at": after["reopened"]["at"],
    }
    assert after["answer"] == answered["answer"]  # the pages show it as the earlier one
    assert plan_list(org.lead, org)["questions"] == [after]


def test_only_an_answered_question_is_reopened(org, hunter, q):
    never = reopen(hunter, org, q["id"])
    done(answer(org.mgmt, org, q["id"]))
    done(reopen(hunter, org, q["id"], "Only FS-01 was searched."))

    again = reopen(org.lead, org, q["id"], "Another reason")

    assert outcomes([never, again]) == [NOT_ANSWERED] * 2
    assert listed_question(hunter, org, q["id"])["reopened"]["why"] == "Only FS-01 was searched."


def test_reopening_a_question_takes_a_reason_within_its_limit(org, hunter, q):
    done(answer(org.mgmt, org, q["id"]))
    most = "x" * question_answers.MAX_WHY_CHARS

    refused = [reopen(hunter, org, q["id"], why) for why in (" ", f"{most}x")]

    assert outcomes(refused) == [
        (HTTPStatus.UNPROCESSABLE_ENTITY, "Say why it is not actually answered"),
        (HTTPStatus.UNPROCESSABLE_ENTITY, "Keep the reason to 500 characters"),
    ]
    assert done(reopen(hunter, org, q["id"], most))["reopened"]["why"] == most


def test_answering_a_reopened_question_clears_why_it_was_reopened(org, hunter, q, db):
    done(answer(org.mgmt, org, q["id"], "No."))
    done(reopen(hunter, org, q["id"]))

    after = done(answer(org.mgmt, org, q["id"], "No, on FS-01 or FS-02."))

    assert (after["status"], after["reopened"]) == ("answered", None)
    assert after["answer"]["text"] == "No, on FS-01 or FS-02."
    stored = db.get_one(PlanQuestion, q["id"])
    assert (stored.reopened_why, stored.reopened_by, stored.reopened_at) == ("", None, None)
    assert done(reopen(hunter, org, q["id"], "And FS-03?"))["reopened"]["why"] == "And FS-03?"


def test_an_answer_given_as_the_question_is_reopened_is_not_the_one_reopened(org, hunter, q, monkeypatch):
    """Whoever reopens it read the earlier answer: the new one lands after the request read the question, and before it
    takes the question's row."""
    done(answer(org.mgmt, org, q["id"], "No."))
    just_before_the_lock(monkeypatch, PlanQuestion, q["id"], answer="Yes: d.ortiz did.", answered_at=utcnow())

    r = reopen(hunter, org, q["id"])

    message = "The question has just been answered. Read the new answer first"
    assert outcomes([r]) == [(HTTPStatus.CONFLICT, message)]
    now = listed_question(hunter, org, q["id"])
    assert (now["status"], now["answer"]["text"]) == ("answered", "Yes: d.ortiz did.")


# ---- audit ------------------------------------------------------------------------------------------------


def test_answering_and_reopening_are_audited(org, hunter, q, db):
    answer(org.mgmt, org, q["id"])
    reopen(hunter, org, q["id"])

    rows = db.scalars(select(AuditLog).where(AuditLog.target_id == q["id"]).order_by(AuditLog.id)).all()

    detail = {"workspace_id": org.ws_id}
    assert [(a.action, a.actor_id, a.detail) for a in rows[1:]] == [
        ("plan.question_answered", org.mgmt.me["user"]["id"], detail),
        ("plan.question_reopened", hunter.me["user"]["id"], detail),
    ]
