"""A person's coach (SPEC 5): one question at a time (a question still being answered holds the person's coach,
for `BUSY_LIMIT` at most), what `GET /me/coach` says of it, and the person's choice of the question bank over a
model. On a small organization whose model policy lets the faked Messages API answer."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.agents.coach_status import BUSY, BUSY_LIMIT
from bluemeld.agents.models import AgentMessage, AgentStatus
from bluemeld.db import utcnow

from agents_testkit import FakeClaude, Team, cloud_team
from conftest import run_jobs
from helpers import Board, new_board

ANSWER = "Which host made the first connection?"


@pytest.fixture
def team(app, db, monkeypatch) -> Team:
    made = cloud_team(app, db, monkeypatch)
    made.set_policy(settings={"coach_model_per_hour": 5, "coach_model_per_day": 20})
    return made


@pytest.fixture
def claude(monkeypatch) -> FakeClaude:
    fake = FakeClaude.install(monkeypatch)
    fake.read_with(lambda body: (ANSWER, "end_turn"))
    return fake


@pytest.fixture
def board(team, claude) -> Board:
    made = new_board(team.lead, team.ws_id)
    run_jobs()
    return made


def _ask(team: Team, board: Board) -> Any:
    return team.lead.post(f"/v1/investigations/{board['id']}/coach", json={"message": "What next?"})


def _status(team: Team) -> Any:
    return team.lead.ok("get", "/v1/me/coach")


def _queued(db: Session) -> AgentMessage:
    db.expire_all()
    run = db.scalars(select(AgentMessage).where(AgentMessage.status == AgentStatus.QUEUED)).first()
    assert run is not None
    return run


# ---- one question at a time -----------------------------------------------------------------------


def test_a_second_question_waits_for_the_first_answer(team, board):
    assert _ask(team, board).status_code == 202

    second = _ask(team, board)

    assert (second.status_code, second.json()["detail"]) == (409, BUSY)
    run_jobs()
    assert _ask(team, board).status_code == 202


def test_an_at_coach_card_while_the_coach_is_answering_is_saved_and_says_why_it_was_skipped(team, board):
    _ask(team, board)

    card = team.lead.ok("post", f"/v1/investigations/{board['id']}/cards", json={"body": "@coach and this?"})

    assert card["coach_skipped"] == BUSY


def test_the_question_holds_the_persons_coach_on_every_board(team, board):
    other = new_board(team.lead, team.ws_id, title="Second board")
    run_jobs()
    _ask(team, board)

    assert _ask(team, other).status_code == 409


def test_a_rewrite_waits_too(team, board):
    _ask(team, board)

    r = team.lead.post(f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})

    assert (r.status_code, r.json()["detail"]) == (409, BUSY)


def test_a_new_board_is_still_opened_with_questions_while_the_coach_is_answering(team, board, db):
    _ask(team, board)

    other = new_board(team.lead, team.ws_id, title="Second board")

    db.expire_all()
    opening = db.scalars(select(AgentMessage).where(AgentMessage.investigation_id == other["id"])).all()
    assert [m.trigger for m in opening] == ["open"]


def test_a_question_never_answered_stops_holding_the_coach_after_the_limit(team, board, db):
    _ask(team, board)
    stuck = _queued(db)
    stuck.created_at = utcnow() - BUSY_LIMIT  # its job failed without saying so
    db.commit()

    assert _status(team)["busy"] is None
    assert _ask(team, board).status_code == 202


# ---- what the person sees -------------------------------------------------------------------------


def test_the_status_says_which_question_holds_the_coach_and_until_when(team, board, db):
    assert _status(team)["busy"] is None
    _ask(team, board)

    busy = _status(team)["busy"]

    run = _queued(db)
    assert busy["investigation_id"] == board["id"]
    assert busy["until"] > busy["since"]
    assert busy["since"].startswith(run.created_at.strftime("%Y-%m-%dT%H:%M"))
    run_jobs()
    assert _status(team)["busy"] is None


def test_the_status_counts_the_persons_model_answers(team, board):
    for _ in range(2):
        _ask(team, board)
        run_jobs()

    status = _status(team)

    # the board's opening question asked the model too
    assert status["allowance"] == {"per_hour": 5, "used_hour": 3, "per_day": 20, "used_day": 3}
    assert (status["model_available"], status["source"], status["paused"]) == (True, "model", False)


def test_the_status_says_when_no_model_may_answer(team):
    team.set_policy(model_policy="off")

    assert _status(team)["model_available"] is False


# ---- the person's choice --------------------------------------------------------------------------


def test_a_person_who_chose_the_question_bank_is_answered_from_it(team, board, claude, db):
    chosen = team.lead.ok("put", "/v1/me/coach", json={"source": "bank"})
    asked = len(claude.requests)

    _ask(team, board)
    run_jobs()

    assert chosen["source"] == "bank"
    assert len(claude.requests) == asked
    card = [c for c in team.lead.ok("get", f"/v1/investigations/{board['id']}/cards") if c["kind"] == "coach"][-1]
    assert (card["meta"]["offline"], card["meta"]["source"]) == (True, "bank")
    db.expire_all()
    last = db.scalars(select(AgentMessage).order_by(AgentMessage.id.desc())).first()
    assert last is not None and (last.status, last.assisted) == ("offline", False)
    assert _status(team)["allowance"]["used_hour"] == 1  # only the board's opening question


def test_a_rewrite_still_asks_the_model_when_the_person_chose_the_question_bank(team, board, claude):
    team.lead.ok("put", "/v1/me/coach", json={"source": "bank"})
    claude.answer("DRAFT\n\nA finance laptop was taken over.")

    team.lead.ok("post", f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})
    run_jobs()

    assert claude.bodies[-1]["model"] == "claude-sonnet-5-5"


def test_a_person_can_go_back_to_the_model(team, board, claude):
    team.lead.ok("put", "/v1/me/coach", json={"source": "bank"})
    team.lead.ok("put", "/v1/me/coach", json={"source": "model"})
    asked = len(claude.requests)

    _ask(team, board)
    run_jobs()

    assert len(claude.requests) == asked + 1


def test_the_choice_is_model_or_bank(team):
    r = team.lead.put("/v1/me/coach", json={"source": "gpt"})

    assert r.status_code == 422
