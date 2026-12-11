"""Saving and removing a technical question of an investigation plan (SPEC 2.21): it is saved whole, over the version
that was read, and what came of its queries, and its answer, stay."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import func, select

from bluemeld.core.models import AuditLog
from bluemeld.plan.models import PlanQuestion
from bluemeld.plan.row_models import PlanRow, PlanSource, PlanStep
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
    just_before_the_lock,
    live_updates,
    record_step,
    remove_row,
    save_row,
    source,
    steps_of,
)
from small_org import SmallOrg

NOT_FOUND = (HTTPStatus.NOT_FOUND, "The technical question was not found")
STEP_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The query or action was not found")
SOURCE_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The source was not found")
QUESTION_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The question was not found")
SAVED = (HTTPStatus.CONFLICT, "Somebody saved this technical question meanwhile. See what changed, then save yours")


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
    """A technical question of `q`, as the API returned it: two sources, the first with two queries."""
    sources = [source("EDR", "process image:*.docm", "file_open *.docm"), source("Mail gateway", "recipient=*")]
    return done(add_row(hunter, org, q, why="It came by mail", ttps=["T1566.001"], sources=sources))


def _stored(db, kind: type[PlanRow] | type[PlanSource] | type[PlanStep]) -> int:
    return int(db.scalar(select(func.count()).select_from(kind)) or 0)


# ---- saving a row ----------------------------------------------------------------------------------------


def test_a_saved_technical_question_is_what_was_sent_in_the_order_sent(org, hunter, q, row):
    edr, mail = as_sent(row)["sources"]
    first, second = edr["steps"]
    proxy = source("Proxy", "dest=*")

    after = done(
        save_row(
            hunter,
            org,
            row,
            text="Who opened it, and when?",
            why="",
            ttps=["T1204.002", "T1566.001"],
            sources=[{**mail, "gap": "Kept for 7 days"}, proxy, {**edr, "steps": [second, {"what": "new"}, first]}],
        )
    )

    assert (after["id"], after["text"], after["why"]) == (row["id"], "Who opened it, and when?", "")
    assert [ttp["id"] for ttp in after["ttps"]] == ["T1204.002", "T1566.001"]
    assert [(s["name"], s["gap"]) for s in after["sources"]] == [
        ("Mail gateway", "Kept for 7 days"),
        ("Proxy", ""),
        ("EDR", ""),
    ]
    kept = [s["id"] for s in after["sources"]]
    assert (kept[0], kept[2]) == (mail["id"], edr["id"]) and kept[1] not in (mail["id"], edr["id"])
    reordered = after["sources"][2]["steps"]
    assert [k["what"] for k in reordered] == [second["what"], "new", first["what"]]
    assert (reordered[0]["id"], reordered[2]["id"]) == (second["id"], first["id"])
    assert after["version"] == row["version"] + 1
    assert investigation_plan(hunter, org, q)["rows"] == [after]


def test_sources_and_queries_that_are_left_out_go(org, hunter, row, db):
    edr, _mail = as_sent(row)["sources"]

    after = done(save_row(hunter, org, row, sources=[{**edr, "steps": edr["steps"][1:]}]))

    assert [(s["name"], [k["what"] for k in s["steps"]]) for s in after["sources"]] == [("EDR", ["file_open *.docm"])]
    assert (_stored(db, PlanSource), _stored(db, PlanStep)) == (1, 1)


def test_a_query_moves_to_another_source_of_its_technical_question_with_its_result(org, hunter, row):
    edr, mail = as_sent(row)["sources"]
    moved = edr["steps"][0]
    row = done(record_step(hunter, org, moved["id"], outcome="found", note="Two people"))

    after = done(save_row(hunter, org, row, sources=[{**mail, "steps": [*mail["steps"], moved]}]))

    (only,) = after["sources"]
    assert [(k["id"], k["outcome"], k["note"]) for k in only["steps"]] == [
        (mail["steps"][0]["id"], "todo", ""),
        (moved["id"], "found", "Two people"),
    ]


def test_saving_a_technical_question_keeps_its_results_and_its_answer(org, hunter, row):
    step = steps_of(row)[0]["id"]
    done(answer_row(org.intel_lead, org, row["id"], "Two people."))
    row = done(record_step(org.lead, org, step, outcome="found", note="Two people"))
    edr, mail = as_sent(row)["sources"]
    edr["steps"][0] |= {"what": "in better words", "outcome": "nothing", "note": "Overwritten"}

    after = done(save_row(hunter, org, row, sources=[edr, mail]))

    result = {name: value for name, value in steps_of(row)[0].items() if name != "what"}
    assert steps_of(after)[0] == {**result, "what": "in better words"}
    assert result["outcome"] == "found" and after["answer"] == row["answer"]


@pytest.mark.parametrize("what", ["saved", "a result recorded"])
def test_a_technical_question_changed_since_it_was_read_is_not_saved_over(org, hunter, q, row, what):
    if what == "saved":
        now = done(save_row(org.lead, org, row, text="Lee's words?"))
    else:
        now = done(record_step(org.lead, org, steps_of(row)[0]["id"], outcome="found"))

    refused = save_row(hunter, org, row, text="Mine?")

    assert outcomes([refused]) == [SAVED]
    assert investigation_plan(hunter, org, q)["rows"] == [now]
    assert done(save_row(hunter, org, now, text="Mine?"))["text"] == "Mine?"


def test_an_answer_does_not_stop_a_technical_question_from_being_saved(org, hunter, row):
    done(answer_row(org.lead, org, row["id"], "Two people."))

    after = done(save_row(hunter, org, row, text="Who opened it, and when?"))

    assert (after["text"], after["answer"]["text"]) == ("Who opened it, and when?", "Two people.")


def test_saving_a_technical_question_as_it_already_is_changes_nothing(org, hunter, row, db, monkeypatch):
    sent = live_updates(monkeypatch)

    again = done(save_row(hunter, org, row))

    assert again == row
    assert not sent
    actions = db.scalars(select(AuditLog.action).where(AuditLog.target_id == row["id"])).all()
    assert actions == ["plan.row_added"]


def test_a_source_or_a_query_of_another_technical_question_is_not_taken_from_it(org, hunter, q, row):
    other = done(add_row(hunter, org, q, "Another?", sources=[source("Proxy", "dest=*")]))
    theirs = as_sent(other)["sources"][0]
    edr, mail = as_sent(row)["sources"]
    stolen = {**edr, "steps": [*edr["steps"], theirs["steps"][0]]}

    refused = [
        save_row(hunter, org, row, sources=[edr, mail, theirs]),
        save_row(hunter, org, row, sources=[stolen, mail]),
        save_row(hunter, org, row, sources=[{**edr, "id": "psc_none"}, mail]),
        save_row(hunter, org, row, sources=[source("New", {"id": "pst_none", "what": "x"})]),
        add_row(hunter, org, q, sources=[theirs]),
        add_row(hunter, org, q, sources=[source("New", theirs["steps"][0])]),
    ]

    assert outcomes(refused) == [
        SOURCE_NOT_FOUND,
        STEP_NOT_FOUND,
        SOURCE_NOT_FOUND,
        STEP_NOT_FOUND,
        SOURCE_NOT_FOUND,
        STEP_NOT_FOUND,
    ]
    assert investigation_plan(hunter, org, q)["rows"] == [row, other]


@pytest.mark.parametrize("twice", ["source", "step"])
def test_a_source_or_a_query_is_sent_once(org, hunter, q, row, twice):
    edr, mail = as_sent(row)["sources"]
    sources = [edr, mail, mail] if twice == "source" else [edr, {**mail, "steps": [edr["steps"][0]]}]

    refused = save_row(hunter, org, row, sources=sources)

    assert outcomes([refused]) == [
        (HTTPStatus.UNPROCESSABLE_ENTITY, "Send each source, query and action once"),
    ]
    assert investigation_plan(hunter, org, q)["rows"] == [row]


def test_a_technical_question_whose_question_is_removed_as_it_is_saved_is_not_found(org, hunter, q, row, monkeypatch):
    just_before_the_lock(monkeypatch, PlanQuestion, q, state=ItemState.REMOVED)

    assert outcomes([save_row(hunter, org, row, text="In better words?")]) == [QUESTION_NOT_FOUND]


# ---- removing a row --------------------------------------------------------------------------------------


def test_a_removed_technical_question_goes_with_everything_under_it(org, hunter, q, row, db):
    other = done(add_row(hunter, org, q, "Another?", sources=[source("Proxy", "dest=*")]))

    done(remove_row(hunter, org, row["id"]))

    assert investigation_plan(hunter, org, q)["rows"] == [other]
    assert [_stored(db, kind) for kind in (PlanRow, PlanSource, PlanStep)] == [1, 1, 1]
    assert outcomes([remove_row(hunter, org, row["id"])]) == [NOT_FOUND]
