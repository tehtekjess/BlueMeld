"""The coach's requests at the same instant (SPEC 5): one person's two questions on two boards, and two runs
counted against an allowance with room for one. A request holds the board and the asker while it reads
what it decides on (`coach._hold`), so the second request reads what the first wrote.

Each test holds the requests together at that hold (`helpers.held_together`), then lets them run at once in
threads of their own: without it, both read before either wrote.
"""

from __future__ import annotations

from functools import partial
from http import HTTPStatus

import pytest
from sqlalchemy import select

from bluemeld.agents import coach
from bluemeld.agents.coach_status import BUSY
from bluemeld.agents.models import AgentMessage, AgentName

from agents_testkit import FakeClaude, Team, other_team, use_models
from conftest import run_jobs
from helpers import at_once, held_together, new_board, outcomes, tab

pytestmark = pytest.mark.regression


@pytest.fixture
def team(app, db, monkeypatch) -> Team:
    use_models(monkeypatch)
    FakeClaude.install(monkeypatch).read_with(lambda body: ("Which host?", "end_turn"))
    return other_team(app, db)


def test_one_persons_two_questions_at_the_same_instant_on_two_boards_one_waits(app, team, monkeypatch):
    boards = [new_board(team.lead, team.ws_id, title=title, complete=False) for title in ("A", "B")]
    run_jobs()  # the boards' opening questions
    team.set_policy(model_policy="cloud", settings={"coach_model_per_hour": 0, "coach_model_per_day": 0})
    sends = [
        partial(tab(app, team.lead).post, f"/v1/investigations/{b['id']}/coach", json={"message": "What next?"})
        for b in boards
    ]

    with held_together(monkeypatch, [(coach, "_hold")], len(sends)):
        responses = at_once(sends)

    assert sorted(outcomes(responses)) == [(HTTPStatus.ACCEPTED, None), (HTTPStatus.CONFLICT, BUSY)]


def test_two_runs_at_the_same_instant_never_pass_an_allowance_of_one(app, team, db, monkeypatch):
    boards = [new_board(team.lead, team.ws_id, title=title) for title in ("A", "B")]
    run_jobs()  # the boards' opening questions, asked while no model could answer
    team.set_policy(model_policy="cloud", settings={"coach_model_per_hour": 1, "coach_model_per_day": 0})
    sends = [partial(tab(app, team.lead).post, f"/v1/ttp-reports/{b['ttp']['id']}/coach-review") for b in boards]

    with held_together(monkeypatch, [(coach, "_hold")], len(sends)):
        responses = at_once(sends)

    assert [r.status_code for r in responses] == [HTTPStatus.ACCEPTED, HTTPStatus.ACCEPTED]
    db.expire_all()
    counted = db.scalars(
        select(AgentMessage).where(AgentMessage.agent == AgentName.COACH, AgentMessage.assisted.is_(True))
    ).all()
    assert len(counted) == 1
