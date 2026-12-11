"""What working an investigation plan leaves on it (SPEC 2.21): what came of a query or an action, recorded without
opening its technical question, and the answer to a technical question."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.locks import lock
from bluemeld.core.models import AuditLog
from bluemeld.db import new_session
from bluemeld.plan import row_content, row_results, rows
from bluemeld.plan.models import PlanQuestion
from bluemeld.plan.row_models import OUTCOMES, PlanRow, PlanStep
from bluemeld.plan.suggested import ItemState

from conftest import UserClient
from helpers import outcomes
from plan_kit import (
    add_row,
    added,
    answer_row,
    as_sent,
    ask,
    done,
    investigation_plan,
    listed_question,
    live_updates,
    person,
    record_step,
    save_row,
    source,
    steps_of,
)
from small_org import SmallOrg

NOT_FOUND = (HTTPStatus.NOT_FOUND, "The technical question was not found")
STEP_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The query or action was not found")


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


@pytest.fixture
def q(org: SmallOrg) -> str:
    """A question on the team's plan; its id."""
    return str(done(ask(org.mgmt, org, hypothesis_id=added(org.mgmt, org)["id"]))["id"])


@pytest.fixture
def row(org: SmallOrg, hunter: UserClient, q: str) -> dict[str, Any]:
    """A technical question of `q`, with two queries on one source, as the API returned it."""
    return done(add_row(hunter, org, q, sources=[source("EDR", "file_open *.docm", "process *.docm")]))


@pytest.fixture
def step(row: dict[str, Any]) -> str:
    """The first query of `row`; its id."""
    return str(steps_of(row)[0]["id"])


# ---- what came of a query or an action --------------------------------------------------------------------


@pytest.mark.parametrize("who", ["hunter", "lead", "intel_lead"])
def test_the_team_and_the_intel_cell_record_what_came_of_a_query(org, hunter, q, row, step, who):
    c = hunter if who == "hunter" else getattr(org, who)

    after = done(record_step(c, org, step, outcome="found", note=" Two people "))

    first, second = steps_of(after)
    assert first == {
        **steps_of(row)[0],
        "outcome": "found",
        "note": "Two people",
        "by": person(c),
        "at": first["at"],
    }
    assert first["at"] is not None and second == steps_of(row)[1]
    assert after["version"] == row["version"] + 1
    assert investigation_plan(org.mgmt, org, q)["rows"] == [after]


@pytest.mark.parametrize("outcome", OUTCOMES)
def test_a_query_has_each_of_the_outcomes(org, hunter, step, outcome):
    done(record_step(hunter, org, step, outcome="done" if outcome == "todo" else "todo"))

    assert steps_of(done(record_step(hunter, org, step, outcome=outcome)))[0]["outcome"] == outcome


def test_an_outcome_or_a_note_is_recorded_alone(org, hunter, step):
    done(record_step(hunter, org, step, outcome="running", note="Started 14:31"))

    outcome_alone = steps_of(done(record_step(org.lead, org, step, outcome="nothing")))[0]
    note_alone = steps_of(done(record_step(org.intel_lead, org, step, note="")))[0]

    assert (outcome_alone["outcome"], outcome_alone["note"]) == ("nothing", "Started 14:31")
    assert (note_alone["outcome"], note_alone["note"]) == ("nothing", "")
    assert (outcome_alone["by"], note_alone["by"]) == (person(org.lead), person(org.intel_lead))


def test_a_result_that_says_nothing_new_is_not_recorded(org, hunter, row, step, monkeypatch):
    untouched = done(record_step(org.lead, org, step, outcome="todo", note=""))
    recorded = done(record_step(org.lead, org, step, outcome="found", note="Two people"))
    sent = live_updates(monkeypatch)

    again = [
        done(record_step(hunter, org, step, outcome="found", note=" Two people")),
        done(record_step(hunter, org, step)),
    ]

    assert untouched == row
    assert again == [recorded] * 2 and not sent


@pytest.mark.parametrize(
    ("result", "message"),
    [
        ({"outcome": "maybe"}, "Choose one of the results a query or action can have"),
        ({"outcome": ""}, "Choose one of the results a query or action can have"),
        (
            {"outcome": "found", "note": "x" * (row_content.MAX_STEP_CHARS + 1)},
            "Keep the note on a result to 4000 characters",
        ),
    ],
)
def test_a_result_is_checked(org, hunter, q, row, result, message):
    refused = record_step(hunter, org, steps_of(row)[0]["id"], **result)

    assert outcomes([refused]) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)]
    assert investigation_plan(hunter, org, q)["rows"] == [row]


def test_a_query_is_added_with_its_result(org, hunter, q, row):
    ran = {"what": "dest=203.0.113.44", "outcome": "nothing", "note": "30 days searched"}

    on_a_new_row = steps_of(done(add_row(hunter, org, q, "Another?", sources=[source("Firewall", ran)])))[0]
    sources = [*as_sent(row)["sources"], source("Firewall", ran)]
    on_a_saved_row = steps_of(done(save_row(org.lead, org, row, sources=sources)))[-1]

    for found, c in ((on_a_new_row, hunter), (on_a_saved_row, org.lead)):
        assert (found["outcome"], found["note"], found["by"]) == ("nothing", "30 days searched", person(c))
        assert found["at"] is not None


def test_a_query_removed_as_its_result_is_recorded_is_not_found(org, hunter, row, step, db, monkeypatch):

    def removed_meanwhile(session, held):
        """Someone saves the technical question without it after the route has read it, and before its row is held."""
        if isinstance(held, PlanRow):
            with new_session() as other:
                other.delete(other.get_one(PlanStep, step))
                other.commit()
        lock(session, held)

    monkeypatch.setattr(rows, "lock", removed_meanwhile)

    assert outcomes([record_step(hunter, org, step, outcome="found")]) == [STEP_NOT_FOUND]
    assert db.get_one(PlanRow, row["id"]).version == row["version"]


# ---- the answer to a technical question -------------------------------------------------------------------


@pytest.mark.parametrize("who", ["hunter", "lead", "intel_lead"])
def test_the_team_and_the_intel_cell_answer_a_technical_question(org, hunter, q, row, who):
    c = hunter if who == "hunter" else getattr(org, who)

    after = done(answer_row(c, org, row["id"], " Only j.moreno. "))

    assert after == {**row, "answer": {"text": "Only j.moreno.", "by": person(c), "at": after["answer"]["at"]}}
    assert after["answer"]["at"] is not None
    assert investigation_plan(org.mgmt, org, q)["rows"] == [after]
    assert listed_question(org.mgmt, org, q)["rows_answered"] == 1


def test_a_later_answer_replaces_the_first_and_an_empty_one_takes_it_back(org, hunter, q, row):
    done(answer_row(hunter, org, row["id"], "Only j.moreno."))

    replaced = done(answer_row(org.lead, org, row["id"], "And d.ortiz."))["answer"]
    taken_back = done(answer_row(hunter, org, row["id"], "  "))

    assert (replaced["text"], replaced["by"]) == ("And d.ortiz.", person(org.lead))
    assert taken_back == row
    assert listed_question(hunter, org, q)["rows_answered"] == 0


def test_an_answer_that_is_the_same_changes_nothing(org, hunter, row, monkeypatch):
    first = done(answer_row(hunter, org, row["id"], "Only j.moreno."))
    sent = live_updates(monkeypatch)

    assert done(answer_row(org.lead, org, row["id"], "Only j.moreno. ")) == first
    assert not sent


def test_an_answer_to_a_technical_question_is_within_its_limit(org, hunter, row):
    most = "x" * row_results.MAX_ANSWER_CHARS

    refused = answer_row(hunter, org, row["id"], f"{most}x")

    assert outcomes([refused]) == [(HTTPStatus.UNPROCESSABLE_ENTITY, "Keep the answer to 4000 characters")]
    assert done(answer_row(hunter, org, row["id"], most))["answer"]["text"] == most


@pytest.mark.parametrize("gone", ["the row", "its question"])
def test_a_technical_question_removed_as_it_is_answered_is_not_found(org, hunter, q, row, monkeypatch, gone):

    def removed_meanwhile(session, held):
        """Someone removes it after the route has read it, and before it is held."""
        with new_session() as other:
            if gone == "the row":
                other.delete(other.get_one(PlanRow, row["id"]))
            else:
                other.get_one(PlanQuestion, q).state = ItemState.REMOVED
            other.commit()
        lock(session, held)

    monkeypatch.setattr(rows, "lock", removed_meanwhile)

    assert outcomes([answer_row(hunter, org, row["id"])]) == [NOT_FOUND]


# ---- audit ------------------------------------------------------------------------------------------------


def test_answers_and_results_are_audited(org, hunter, q, row, step, db):
    done(answer_row(hunter, org, row["id"], "Only j.moreno."))
    done(answer_row(org.lead, org, row["id"], ""))
    done(record_step(org.intel_lead, org, step, outcome="found"))

    audited = db.scalars(select(AuditLog).where(AuditLog.target_id.in_([row["id"], step])).order_by(AuditLog.id)).all()

    on_row = {"workspace_id": org.ws_id, "question_id": q}
    on_step = {"workspace_id": org.ws_id, "row_id": row["id"], "outcome": "found"}
    assert [(a.action, a.target_type, a.actor_id, a.detail) for a in audited[1:]] == [
        ("plan.row_answered", "plan_row", hunter.me["user"]["id"], {**on_row, "answered": True}),
        ("plan.row_answered", "plan_row", org.lead.me["user"]["id"], {**on_row, "answered": False}),
        ("plan.step_result", "plan_step", org.intel_lead.me["user"]["id"], on_step),
    ]
