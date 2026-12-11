"""What becomes of a technical question, and of the cards its results cite, as the investigation that works it is merged
or removed by retention (SPEC 2.21, 3.6): the question is the plan's, and stays whole whatever happens to the
investigation. And what of it never leaves the plan."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import select

from bluemeld import worker
from bluemeld.boards.models import Investigation
from bluemeld.plan import row_boards
from bluemeld.plan.row_models import PlanRow, PlanStepCard

from conftest import UserClient
from helpers import new_board, outbox, to_management
from plan_kit import (
    add_row,
    added,
    answer_row,
    ask,
    board,
    cite,
    cited,
    close,
    done,
    link,
    link_board,
    live_updates,
    merge,
    only_row,
    past_retention,
    plan_list,
    post_card,
    record_step,
    remove_question,
    source,
    steps_of,
    told,
    work_in,
    worked_rows,
)
from small_org import SmallOrg

SECRET = "Which of the directors opened the attachment?"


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


def _worked(c: UserClient, org: SmallOrg, q: str, inv: str) -> dict[str, Any]:
    """A technical question of `q` that an investigation works, answered, with a query whose result cites a card there,
    as the API returns it."""
    done(link(c, org, q, [inv]))
    new = done(add_row(c, org, q, SECRET, why="It matters", ttps=["T1566.001"], sources=[source("EDR", "a", "b")]))
    done(work_in(c, org, new["id"], inv))
    step = steps_of(new)[0]["id"]
    done(record_step(c, org, step, outcome="found", note="Two of them"))
    done(cite(c, org, step, [post_card(c, inv)]))
    return done(answer_row(c, org, new["id"], "Two of them did."))


def _without_the_investigation(row: dict[str, Any]) -> dict[str, Any]:
    """A technical question as it reads once the investigation that worked it has gone."""
    sources = [{**s, "steps": [{**k, "cards": []} for k in s["steps"]]} for s in row["sources"]]
    return {**row, "sources": sources, "investigation": None}


# ---- a merge ---------------------------------------------------------------------------------------------


def test_a_merge_takes_what_the_duplicate_works_to_the_investigation_that_survives(org, hunter, q, monkeypatch):
    dup, survivor = board(hunter, org), board(hunter, org, "The same beacon")
    row = _worked(hunter, org, q, dup)
    sent = live_updates(monkeypatch)

    done(merge(org.lead, dup, survivor))

    after = only_row(hunter, org, q)
    assert (after["investigation"]["id"], cited(after)) == (survivor, cited(row)) and cited(row)[0]
    assert worked_rows(hunter, survivor) == [row["id"]]
    assert sent == told(org)


def test_after_a_merge_its_results_cite_the_cards_of_either(org, hunter, q):
    dup, survivor = board(hunter, org), board(hunter, org, "The same beacon")
    theirs = post_card(hunter, survivor, "Seen there first")
    row = _worked(hunter, org, q, dup)

    done(merge(org.lead, dup, survivor))
    done(cite(hunter, org, steps_of(row)[0]["id"], [theirs]))

    assert cited(only_row(hunter, org, q)) == [[theirs, *cited(row)[0]], []]


def test_a_merge_moves_a_technical_question_whose_question_is_off_the_plan_too(org, db, hunter, q):
    """It is kept in the database, and points at an investigation that is."""
    dup, survivor = board(hunter, org), board(hunter, org, "The same beacon")
    row = _worked(hunter, org, q, dup)
    done(remove_question(org.mgmt, org, q))

    done(merge(org.lead, dup, survivor))

    assert db.get(PlanRow, row["id"]).investigation_id == survivor


# ---- retention -------------------------------------------------------------------------------------------


def _past_retention(org: SmallOrg, hunter: UserClient, q: str, monkeypatch, *, kept: bool) -> dict[str, Any]:
    """A technical question worked in a closed investigation past its retention, which the sweep empties (`kept`) or
    removes."""
    made = new_board(org.lead, org.ws_id)
    if kept:
        version = to_management(org.lead, org.intel_lead, made["ttp"]["id"])
        org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept", json={})
    row = _worked(hunter, org, q, made["id"])
    done(close(org.lead, made["id"]))
    past_retention(org, monkeypatch)
    return row


@pytest.mark.parametrize("kept", [True, False], ids=["emptied", "removed"])
def test_retention_takes_an_investigation_and_leaves_the_technical_question_whole(
    org, db, hunter, q, monkeypatch, kept
):
    row = _past_retention(org, hunter, q, monkeypatch, kept=kept)
    inv = row["investigation"]["id"]

    assert worker.retention_sweep() == 1

    assert (db.get(Investigation, inv) is not None) == kept
    assert only_row(hunter, org, q) == _without_the_investigation(row)
    assert row["answer"] and [k["note"] for k in steps_of(row)] == ["Two of them", ""]  # there was something to lose
    assert db.scalars(select(PlanStepCard)).all() == []


def test_a_technical_question_is_never_part_of_what_retention_deletes(org, db, hunter, q, monkeypatch):
    """Taking the investigation off it comes first; were that ever left out, the question would still stay."""
    row = _past_retention(org, hunter, q, monkeypatch, kept=True)
    monkeypatch.setattr(row_boards, "clear", lambda *_: 0)

    assert worker.retention_sweep() == 1

    assert db.get(PlanRow, row["id"]).text == SECRET


def test_an_investigation_that_retention_has_emptied_is_not_swept_again(org, hunter, q, monkeypatch):
    _past_retention(org, hunter, q, monkeypatch, kept=True)

    assert (worker.retention_sweep(), worker.retention_sweep()) == (1, 0)


def test_retention_leaves_what_other_investigations_work(org, hunter, q, monkeypatch):
    swept = _past_retention(org, hunter, q, monkeypatch, kept=True)
    inv = board(hunter, org, "Still open")
    done(link(hunter, org, q, [inv]))
    kept = done(add_row(hunter, org, q, "Another?"))["id"]
    done(work_in(hunter, org, kept, inv))

    assert worker.retention_sweep() == 1

    assert worked_rows(hunter, inv) == [kept]
    plan = hunter.ok("get", f"/v1/workspaces/{org.ws_id}/plan/questions/{q}/rows")
    shown = {each["id"]: each["investigation"] for each in plan["rows"]}
    assert shown[swept["id"]] is None and shown[kept]["id"] == inv


# ---- kept to the plan ------------------------------------------------------------------------------------


def test_what_is_worked_and_cited_never_leaves_the_plan(org, db, hunter, q):
    """Gold, executors, service accounts and webhooks read an investigation's header, its cards and what is sent about
    it: none of them says what on the plan it works, or that a card of its is cited."""
    inv, survivor = board(hunter, org), board(hunter, org, "The same beacon")
    row = _worked(hunter, org, q, inv)

    headers = [
        hunter.ok("get", f"/v1/investigations/{inv}"),
        hunter.ok("patch", f"/v1/investigations/{inv}", json={"summary": "Still looking."}),
        hunter.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "x", "plan_row_id": row["id"]}),
        done(work_in(hunter, org, row["id"], inv)) and hunter.ok("get", f"/v1/investigations/{inv}"),
        done(close(org.lead, inv)),
        org.lead.ok("post", f"/v1/investigations/{inv}/reopen"),
    ]
    done(merge(org.lead, inv, survivor))
    headers.append(hunter.ok("get", f"/v1/investigations/{survivor}"))
    cards = [hunter.ok("get", f"/v1/investigations/{each}/cards") for each in (inv, survivor)]
    sent = [event.payload for event in outbox(db)]

    step = steps_of(row)[0]["id"]
    for said in (*headers, cards, sent, hunter.ok("get", f"/v1/workspaces/{org.ws_id}/investigations")):
        assert not any(secret in str(said) for secret in (SECRET, row["id"], step, "plan_row"))
    assert row["id"] in str(link_board(hunter, survivor, [q]).json())  # where it belongs
    assert plan_list(hunter, org)["questions"][0]["rows"] == 1
