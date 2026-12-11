"""Two requests that change one investigation plan at the same instant (SPEC 4.22), as test_races_plan_questions.py
tests a team's questions. Recording a result and answering a technical question take its row and not the team's, so
saving it and removing it have to take that row too: PostgreSQL shows it when one doesn't, and SQLite, which has one
lock for all writes, can't."""

from __future__ import annotations

from collections.abc import Sequence
from functools import partial
from http import HTTPStatus
from typing import Any

import pytest

from bluemeld.plan import question_answers, questions, row_results, rows

from conftest import UserClient
from helpers import at_once, held_together, outcomes, tab
from plan_kit import (
    add_row,
    added,
    answer,
    answer_row,
    as_sent,
    ask,
    done,
    investigation_plan,
    listed_question,
    record_step,
    remove_question,
    remove_row,
    save_row,
    source,
    steps_of,
)
from small_org import SmallOrg

OK = (HTTPStatus.OK, None)
CREATED = (HTTPStatus.CREATED, None)
NOT_FOUND = (HTTPStatus.NOT_FOUND, "The technical question was not found")
STEP_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The query or action was not found")
QUESTION_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The question was not found")
SAVED = (HTTPStatus.CONFLICT, "Somebody saved this technical question meanwhile. See what changed, then save yours")
SAID = "In better words?"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def q(org: SmallOrg) -> str:
    """A question on the team's plan; its id."""
    return str(done(ask(org.mgmt, org, hypothesis_id=added(org.mgmt, org)["id"]))["id"])


@pytest.fixture
def row(org: SmallOrg, q: str) -> dict[str, Any]:
    """A technical question of `q`, with two queries on one source, as the API returned it."""
    return done(add_row(org.lead, org, q, sources=[source("EDR", "file_open *.docm", "process *.docm")]))


def _race(monkeypatch: pytest.MonkeyPatch, targets: Sequence[tuple[Any, str]], sends: Sequence[Any]) -> list[Any]:
    """The responses to `sends`, which all reach the functions in `targets` at the same instant."""
    with held_together(monkeypatch, targets, len(sends)):
        return at_once(sends)


def _only(c: UserClient, org: SmallOrg, q: str) -> dict[str, Any]:
    """The one technical question of a question."""
    (row,) = investigation_plan(c, org, q)["rows"]
    return dict(row)


def test_a_result_recorded_as_its_technical_question_is_saved_is_never_lost(app, org, q, row, monkeypatch):
    step = steps_of(row)[0]["id"]
    sends = [
        partial(record_step, tab(app, org.intel_lead), org, step, outcome="found", note="Two people"),
        partial(save_row, tab(app, org.lead), org, row, text=SAID),
    ]

    responses = _race(monkeypatch, [(row_results, "record"), (rows, "save")], sends)

    recorded, saved = outcomes(responses)
    assert recorded == OK and saved in (OK, SAVED)
    now = _only(org.mgmt, org, q)
    assert (steps_of(now)[0]["outcome"], steps_of(now)[0]["note"]) == ("found", "Two people")
    assert now["text"] == (SAID if saved == OK else row["text"])
    assert now["version"] == row["version"] + (2 if saved == OK else 1)


def test_a_result_recorded_as_its_query_is_taken_out_is_kept_or_refused(app, org, q, row, monkeypatch):
    """The person who records it is never told it was when the query went."""
    (edr,) = as_sent(row)["sources"]
    step = edr["steps"][0]["id"]
    without = {**edr, "steps": edr["steps"][1:]}
    sends = [
        partial(record_step, tab(app, org.intel_lead), org, step, outcome="found"),
        partial(save_row, tab(app, org.lead), org, row, sources=[without]),
    ]

    responses = _race(monkeypatch, [(row_results, "record"), (rows, "save")], sends)

    assert outcomes(responses) in ([OK, SAVED], [STEP_NOT_FOUND, OK])
    found = [k["outcome"] for k in steps_of(_only(org.mgmt, org, q)) if k["id"] == step]
    assert found == (["found"] if outcomes(responses)[0] == OK else [])


def test_two_results_recorded_at_once_are_both_kept(app, org, q, row, monkeypatch):
    first, second = (k["id"] for k in steps_of(row))
    sends = [
        partial(record_step, tab(app, org.lead), org, first, outcome="found"),
        partial(record_step, tab(app, org.intel_lead), org, second, outcome="nothing"),
    ]

    responses = _race(monkeypatch, [(row_results, "record")], sends)

    assert outcomes(responses) == [OK, OK]
    now = _only(org.mgmt, org, q)
    assert [k["outcome"] for k in steps_of(now)] == ["found", "nothing"]
    assert now["version"] == row["version"] + 2


def test_two_people_saving_a_technical_question_at_once_leave_one_of_the_two(app, org, q, row, monkeypatch):
    words = {c.me["user"]["id"]: (c, f"Asked by {n}?") for n, c in enumerate((org.lead, org.intel_lead))}
    sends = [partial(save_row, tab(app, c), org, row, text=text) for c, text in words.values()]

    responses = _race(monkeypatch, [(rows, "save")], sends)

    assert sorted(outcomes(responses)) == [OK, SAVED]
    (won,) = [r.json() for r in responses if r.status_code == HTTPStatus.OK]
    assert _only(org.mgmt, org, q) == won


def test_the_fiftieth_technical_question_is_added_once(app, org, q, monkeypatch):
    monkeypatch.setattr(rows, "MAX_ROWS", 3)
    for n in range(rows.MAX_ROWS - 1):
        done(add_row(org.lead, org, q, f"{n}?"))
    sends = [partial(add_row, tab(app, c), org, q, "The last?") for c in (org.lead, org.intel_lead)]

    responses = _race(monkeypatch, [(rows, "add")], sends)

    full = (HTTPStatus.CONFLICT, "Keep to 3 technical questions: remove one first")
    assert sorted(outcomes(responses)) == [CREATED, full]
    assert len(investigation_plan(org.mgmt, org, q)["rows"]) == rows.MAX_ROWS


def test_two_technical_questions_added_at_once_are_both_added(app, org, q, monkeypatch):
    sends = [partial(add_row, tab(app, c), org, q) for c in (org.lead, org.intel_lead)]

    responses = _race(monkeypatch, [(rows, "add")], sends)

    assert outcomes(responses) == [CREATED, CREATED]
    assert len(investigation_plan(org.mgmt, org, q)["rows"]) == len(sends)


@pytest.mark.parametrize("what", ["added", "saved", "answered", "recorded", "removed"])
def test_a_technical_question_changed_as_its_question_is_removed_neither_waits_for_the_other(
    app, org, q, row, monkeypatch, what
):
    c = tab(app, org.lead)
    change, target = {
        "added": (partial(add_row, c, org, q), (rows, "add")),
        "saved": (partial(save_row, c, org, row, text=SAID), (rows, "save")),
        "answered": (partial(answer_row, c, org, row["id"]), (row_results, "answer")),
        "recorded": (partial(record_step, c, org, steps_of(row)[0]["id"], outcome="found"), (row_results, "record")),
        "removed": (partial(remove_row, c, org, row["id"]), (rows, "remove")),
    }[what]
    sends = [change, partial(remove_question, tab(app, org.mgmt), org, q)]

    responses = _race(monkeypatch, [target, (questions, "remove")], sends)

    changed, removed = outcomes(responses)
    assert removed == OK
    assert changed in (OK, CREATED, NOT_FOUND, STEP_NOT_FOUND, QUESTION_NOT_FOUND)
    assert org.mgmt.ok("get", f"/v1/workspaces/{org.ws_id}/plan/list")["questions"] == []


def test_a_technical_question_answered_as_a_result_is_recorded_keeps_both(app, org, q, row, monkeypatch):
    step = steps_of(row)[0]["id"]
    sends = [
        partial(answer_row, tab(app, org.lead), org, row["id"], "Two people."),
        partial(record_step, tab(app, org.intel_lead), org, step, outcome="found"),
    ]

    responses = _race(monkeypatch, [(row_results, "answer"), (row_results, "record")], sends)

    assert outcomes(responses) == [OK, OK]
    now = _only(org.mgmt, org, q)
    assert (now["answer"]["text"], steps_of(now)[0]["outcome"]) == ("Two people.", "found")


def test_a_technical_question_answered_as_it_is_saved_keeps_both(app, org, q, row, monkeypatch):
    sends = [
        partial(answer_row, tab(app, org.intel_lead), org, row["id"], "Two people."),
        partial(save_row, tab(app, org.lead), org, row, text=SAID),
    ]

    responses = _race(monkeypatch, [(row_results, "answer"), (rows, "save")], sends)

    assert outcomes(responses) == [OK, OK]
    now = _only(org.mgmt, org, q)
    assert (now["answer"]["text"], now["text"]) == ("Two people.", SAID)


def test_a_technical_question_removed_as_it_is_worked_is_gone(app, org, q, row, monkeypatch):
    sends = [
        partial(remove_row, tab(app, org.lead), org, row["id"]),
        partial(record_step, tab(app, org.intel_lead), org, steps_of(row)[0]["id"], outcome="found"),
    ]

    responses = _race(monkeypatch, [(rows, "remove"), (row_results, "record")], sends)

    removed, recorded = outcomes(responses)
    assert removed == OK and recorded in (OK, NOT_FOUND, STEP_NOT_FOUND)
    assert investigation_plan(org.mgmt, org, q)["rows"] == []


def test_a_technical_question_removed_twice_at_once_is_removed_once(app, org, q, row, monkeypatch):
    sends = [partial(remove_row, tab(app, c), org, row["id"]) for c in (org.lead, org.intel_lead)]

    responses = _race(monkeypatch, [(rows, "remove")], sends)

    assert sorted(outcomes(responses)) == [OK, NOT_FOUND]
    assert investigation_plan(org.mgmt, org, q)["rows"] == []


def test_a_question_answered_as_its_technical_question_is_saved_keeps_both(app, org, q, row, monkeypatch):
    sends = [
        partial(answer, tab(app, org.mgmt), org, q, "Two people did."),
        partial(save_row, tab(app, org.lead), org, row, text=SAID),
    ]

    responses = _race(monkeypatch, [(question_answers, "answer"), (rows, "save")], sends)

    assert outcomes(responses) == [OK, OK]
    assert listed_question(org.mgmt, org, q)["answer"]["text"] == "Two people did."
    assert _only(org.mgmt, org, q)["text"] == SAID
