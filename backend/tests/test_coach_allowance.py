"""The coach's model allowance and the models an admin chooses (SPEC 3.3, 5, 6.3): each person may have so
many coach answers from a model in any hour and in any 24 hours (0 is no limit), after which the coach
answers them from the question bank and a rewrite is refused; a run counts from the moment it is asked
for, so a burst can't pass the board's rate limit or the allowance before it runs; a queued run is
dropped when the board closes or the coach is paused before its turn. On a small organization; model
calls go through the real adapter with the Messages API faked."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from bluemeld.agents import coach
from bluemeld.agents.allowance import (
    DEFAULT_PER_DAY,
    DEFAULT_PER_HOUR,
    MAX_PER_DAY,
    MAX_PER_HOUR,
    Window,
    limit,
    used_up,
)
from bluemeld.agents.coach import GAVE_UP, RATE_LIMIT_PER_10_MIN
from bluemeld.agents.models import AgentMessage, AgentName, AgentStatus
from bluemeld.boards.models import Investigation
from bluemeld.core.models import Organization
from bluemeld.integrations.models import Job, JobStatus
from bluemeld.worker import MAX_JOB_ATTEMPTS

from agents_testkit import FakeClaude, Team, other_team, use_models
from conftest import run_jobs
from helpers import Board, new_board

QUESTION = "Which host made the first connection?"
RATE_LIMITED = "The coach is rate limited on this board; try again in a few minutes"


@pytest.fixture
def team(app, db, monkeypatch) -> Team:
    use_models(monkeypatch)
    return other_team(app, db)


@pytest.fixture
def claude(monkeypatch) -> FakeClaude:
    fake = FakeClaude.install(monkeypatch)
    fake.read_with(lambda body: (QUESTION, "end_turn"))
    return fake


@pytest.fixture
def board(team) -> Board:
    """A board opened while the model policy was off: its opening question asked no model."""
    opened = new_board(team.lead, team.ws_id)
    run_jobs()
    return opened


def _allow(team: Team, per_hour: int | None, per_day: int | None, **changes: Any) -> None:
    """Let the models answer, with this allowance per person (None: the default)."""
    settings = {"coach_model_per_hour": per_hour, "coach_model_per_day": per_day}
    team.set_policy(model_policy="cloud", settings=settings, **changes)


def _ask(team: Team, board: Board) -> None:
    team.lead.ok("post", f"/v1/investigations/{board['id']}/coach", json={"message": "What next?"})


def _coach_cards(team: Team, board: Board) -> list[Any]:
    return [c for c in team.lead.ok("get", f"/v1/investigations/{board['id']}/cards") if c["kind"] == "coach"]


def _logged(db: Session, board: Board) -> list[AgentMessage]:
    db.expire_all()
    return list(
        db.scalars(
            select(AgentMessage).where(AgentMessage.investigation_id == board["id"]).order_by(AgentMessage.id)
        ).all()
    )


def _org(db: Session, team: Team) -> Organization:
    db.expire_all()
    org = db.get(Organization, team.org_id)
    assert org is not None
    return org


# ---- the allowance -----------------------------------------------------------------------------


def test_past_the_hours_allowance_the_question_bank_answers(team, board, claude, db):
    _allow(team, per_hour=2, per_day=0)

    for _ in range(3):
        _ask(team, board)
        run_jobs()

    answered = _coach_cards(team, board)[-3:]
    assert [c["body"] for c in answered[:2]] == [QUESTION, QUESTION]
    assert len(claude.requests) == 2
    last = answered[2]
    assert (last["meta"]["offline"], last["meta"]["allowance"]) == (True, "hour")
    assert last["body"] != QUESTION
    assert [m.status for m in _logged(db, board)[-3:]] == ["ok", "ok", "limited"]


def test_past_the_days_allowance_the_question_bank_answers(team, board, claude):
    _allow(team, per_hour=0, per_day=1)

    for _ in range(2):
        _ask(team, board)
        run_jobs()

    assert len(claude.requests) == 1
    assert _coach_cards(team, board)[-1]["meta"]["allowance"] == "day"


def test_a_limit_of_zero_is_no_limit(team, board, claude):
    _allow(team, per_hour=0, per_day=0)

    for _ in range(RATE_LIMIT_PER_10_MIN - 1):  # the board's opening question took one
        _ask(team, board)
        run_jobs()

    assert len(claude.requests) == RATE_LIMIT_PER_10_MIN - 1
    assert all(c["meta"]["allowance"] is None for c in _coach_cards(team, board))


def test_a_run_counts_toward_the_allowance_while_it_is_still_queued(team, board, claude, db):
    _allow(team, per_hour=1, per_day=0)

    _ask(team, board)  # queued, not run yet
    other = new_board(team.lead, team.ws_id, title="Second board")  # its opening run is the person's too
    run_jobs()

    assert len(claude.requests) == 1
    opening = _logged(db, other)[0]
    assert (opening.trigger, opening.status, opening.assisted) == ("open", AgentStatus.LIMITED, False)


def test_runs_asked_for_while_the_policy_is_off_use_no_allowance(team, board, db):
    team.set_policy(settings={"coach_model_per_hour": 1})
    _ask(team, board)
    run_jobs()

    assert not any(m.assisted for m in _logged(db, board))
    assert used_up(db, _org(db, team), _logged(db, board)[-1].user_id or "") is None


def test_a_rewrite_past_the_allowance_is_refused(team, board, claude, db):
    _allow(team, per_hour=1, per_day=0)
    _ask(team, board)
    run_jobs()
    jobs = len(_logged(db, board))

    r = team.lead.post(f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})

    assert r.status_code == 429
    assert r.json()["detail"] == (
        "You have used your model allowance (1 coach answers in this hour); "
        "the plain-language rewrite needs a model, so try again later"
    )
    assert len(_logged(db, board)) == jobs


def test_a_rewrite_counts_toward_the_allowance(team, board, claude):
    _allow(team, per_hour=1, per_day=0)
    claude.answer("DRAFT\n\nA finance laptop was taken over.")
    team.lead.ok("post", f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})
    run_jobs()
    _ask(team, board)
    run_jobs()

    assert len(claude.requests) == 1
    assert _coach_cards(team, board)[-1]["meta"]["allowance"] == "hour"


def test_the_allowance_is_each_persons_own(db, team):
    org = _org(db, team)
    org.settings_json = {"coach_model_per_hour": 1}
    for user in ("usr_a", "usr_b"):
        db.add(
            AgentMessage(
                org_id=org.id, agent=AgentName.COACH, trigger="on_demand", prompt_hash="", user_id=user, assisted=True
            )
        )
    db.add(AgentMessage(org_id=org.id, agent=AgentName.COACH, trigger="on_demand", prompt_hash="", user_id="usr_c"))
    db.commit()

    assert [used_up(db, org, user) for user in ("usr_a", "usr_b", "usr_c", "usr_d")] == [
        Window.HOUR,
        Window.HOUR,
        None,  # a run that could ask no model uses none of the allowance
        None,
    ]


@pytest.mark.parametrize(
    ("settings", "per_hour", "per_day"),
    [
        ({}, DEFAULT_PER_HOUR, DEFAULT_PER_DAY),
        ({"coach_model_per_hour": 0, "coach_model_per_day": 7}, 0, 7),
        ({"coach_model_per_hour": "5", "coach_model_per_day": True}, DEFAULT_PER_HOUR, DEFAULT_PER_DAY),
        ({"coach_model_per_hour": MAX_PER_HOUR + 1, "coach_model_per_day": -1}, DEFAULT_PER_HOUR, DEFAULT_PER_DAY),
    ],
    ids=["unset", "set", "not whole numbers", "out of range"],
)
def test_a_limit_an_admin_has_not_set_validly_is_the_default(db, team, settings, per_hour, per_day):
    org = _org(db, team)
    org.settings_json = settings

    assert (limit(org, Window.HOUR), limit(org, Window.DAY)) == (per_hour, per_day)


# ---- the board's rate limit counts queued runs (SPEC 6.3) -------------------------------------------


def test_queued_runs_count_toward_the_boards_rate_limit(team, board, db):
    # other people's questions, asked and not answered yet (the board's opening question was one more)
    inv = db.get(Investigation, board["id"])
    assert inv is not None
    for n in range(RATE_LIMIT_PER_10_MIN - 1):
        db.add(
            AgentMessage(
                org_id=inv.org_id,
                investigation_id=inv.id,
                agent=AgentName.COACH,
                trigger="on_demand",
                prompt_hash="",
                status=AgentStatus.QUEUED,
                user_id=f"usr_other_{n}",
            )
        )
    db.commit()

    r = team.lead.post(f"/v1/investigations/{board['id']}/coach", json={})

    assert (r.status_code, r.json()["detail"]) == (429, RATE_LIMITED)


def test_a_request_is_logged_as_queued_until_it_runs(team, board, db):
    _ask(team, board)

    queued = _logged(db, board)[-1]
    assert (queued.status, queued.trigger, queued.user_id is not None) == (AgentStatus.QUEUED, "on_demand", True)
    run_jobs()
    assert _logged(db, board)[-1].id == queued.id
    assert _logged(db, board)[-1].status == AgentStatus.OFFLINE


def test_a_queued_run_is_dropped_when_the_coach_is_paused_before_its_turn(team, board, claude, db):
    _allow(team, per_hour=None, per_day=None)
    _ask(team, board)
    team.intel.ok("post", "/v1/intel/coach-controls/pause", json={"paused": True})

    run_jobs()

    assert claude.requests == []
    dropped = _logged(db, board)[-1]
    assert (dropped.status, dropped.assisted) == (AgentStatus.DROPPED, False)


# ---- how a run ends: counted only when a model was asked ---------------------------------------


def _broken(*_args: Any, **_kwargs: Any) -> None:
    raise RuntimeError("the database went away")


def _retry_now(db: Session) -> None:
    """Make the coach jobs waiting to be tried again due now."""
    db.execute(update(Job).where(Job.kind == "coach", Job.status == JobStatus.QUEUED).values(run_after=Job.created_at))
    db.commit()


def _fail_for_good(db: Session) -> Job:
    """Run the coach jobs until the failing one has failed for good; returns it."""
    for _ in range(MAX_JOB_ATTEMPTS):
        run_jobs()
        _retry_now(db)
    db.expire_all()
    job = db.scalars(select(Job).where(Job.kind == "coach").order_by(Job.id.desc())).first()
    assert job is not None
    return job


def test_a_coach_job_that_fails_for_good_ends_its_run_as_an_error_that_counts_for_nothing(
    team, board, claude, db, monkeypatch
):
    _allow(team, per_hour=None, per_day=None)
    _ask(team, board)
    monkeypatch.setattr(coach, "coach_context", _broken)

    job = _fail_for_good(db)

    run = _logged(db, board)[-1]
    assert (job.status, run.status, run.error, run.assisted) == (JobStatus.FAILED, AgentStatus.ERROR, GAVE_UP, False)
    assert claude.requests == []
    assert team.lead.ok("get", "/v1/me/coach")["busy"] is None  # it no longer holds the asker


def test_a_run_whose_job_failed_for_good_after_the_model_answered_stays_counted(team, board, claude, db, monkeypatch):
    _allow(team, per_hour=None, per_day=None)
    _ask(team, board)
    monkeypatch.setattr(coach, "post_card", _broken)

    _fail_for_good(db)

    run = _logged(db, board)[-1]
    assert (run.status, run.assisted, run.model) == (AgentStatus.ERROR, True, f"anthropic/{claude.bodies[-1]['model']}")
    assert len(claude.requests) == MAX_JOB_ATTEMPTS


def test_a_run_dropped_on_a_retry_after_the_model_answered_stays_counted(team, board, claude, db, monkeypatch):
    _allow(team, per_hour=None, per_day=None)
    _ask(team, board)
    with monkeypatch.context() as m:
        m.setattr(coach, "post_card", _broken)
        run_jobs()  # the model answers, then posting fails: the job waits to be tried again
    team.intel.ok("post", "/v1/intel/coach-controls/pause", json={"paused": True})
    _retry_now(db)

    run_jobs()

    run = _logged(db, board)[-1]
    assert (run.status, run.assisted, len(claude.requests)) == (AgentStatus.DROPPED, True, 1)


def test_a_run_that_found_no_model_to_ask_counts_for_nothing(team, board, claude, db):
    _allow(team, per_hour=None, per_day=None)
    _ask(team, board)
    assert _logged(db, board)[-1].assisted is True
    team.set_policy(model_policy="local")  # with no local model, no model can be asked

    run_jobs()

    run = _logged(db, board)[-1]
    assert (run.status, run.assisted, claude.requests) == (AgentStatus.OFFLINE, False, [])


def test_a_coach_job_run_again_after_its_run_ended_answers_nothing_more(team, board, claude, db):
    _allow(team, per_hour=None, per_day=None)
    _ask(team, board)
    run_jobs()
    cards = len(_coach_cards(team, board))
    # the worker stopped after the run was logged, before the job was marked done
    db.execute(update(Job).where(Job.kind == "coach").values(status=JobStatus.QUEUED, run_after=Job.created_at))
    db.commit()

    run_jobs()

    assert (len(_coach_cards(team, board)), len(claude.requests)) == (cards, 1)
    assert _logged(db, board)[-1].status == AgentStatus.OK


# ---- the models an admin chooses (SPEC 3.3) ------------------------------------------------------


def test_the_coach_asks_the_model_an_admin_chose_for_its_mode(team, board, claude):
    _allow(team, per_hour=None, per_day=None, coach_mode="guided")
    team.set_policy(settings={"models": {"coach_guided": "claude-opus-5-5", "rewrite": ""}})

    _ask(team, board)
    run_jobs()

    assert [body["model"] for body in claude.bodies] == ["claude-opus-5-5"]


def test_the_organization_lists_the_models_and_each_tasks_default(team):
    options = team.admin.ok("get", "/v1/admin/organization")["options"]

    assert {m["id"] for m in options["models"]} >= {"claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"}
    tasks = {t["task"]: t["default"] for t in options["model_tasks"]}
    assert (tasks["coach_training"], tasks["coach_operational"]) == ("claude-haiku-5-5", "claude-sonnet-5-5")
    assert options["coach_allowance"] == {
        "per_hour": DEFAULT_PER_HOUR,
        "per_day": DEFAULT_PER_DAY,
        "max_per_hour": MAX_PER_HOUR,
        "max_per_day": MAX_PER_DAY,
    }


def test_an_admin_saves_model_choices_without_the_ones_left_to_the_default(team):
    saved = team.admin.ok(
        "put", "/v1/admin/organization", json={"settings": {"models": {"rewrite": "claude-opus-5-5", "map_agent": ""}}}
    )

    assert saved["settings"]["models"] == {"rewrite": "claude-opus-5-5"}


@pytest.mark.parametrize(
    ("settings", "detail"),
    [
        ({"coach_model_per_hour": -1}, "The coach's model answers per person per hour must be a whole number from 0"),
        ({"coach_model_per_day": MAX_PER_DAY + 1}, "The coach's model answers per person per day must be a whole"),
        ({"coach_model_per_hour": "5"}, "The coach's model answers per person per hour must be a whole number"),
        ({"models": ["claude-opus-5-5"]}, "The models setting must map each task to a model"),
        ({"models": {"chat": "claude-opus-5-5"}}, "Models are chosen only for coach_training"),
        ({"models": {"rewrite": "gpt-5"}}, "The model for Plain-language rewrite must be one of claude-haiku-5-5"),
    ],
    ids=["negative", "over the most", "not a number", "not a map", "unknown task", "unlisted model"],
)
def test_an_admin_cannot_save_a_limit_or_model_outside_its_choices(team, settings, detail):
    r = team.admin.put("/v1/admin/organization", json={"settings": settings})

    assert r.status_code == 422
    assert r.json()["detail"].startswith(detail)


def test_a_firm_kit_carries_the_allowance_and_the_models(team):
    team.set_policy(settings={"coach_model_per_hour": 4, "models": {"rewrite": "claude-opus-5-5"}})

    kit = team.admin.ok("get", "/v1/admin/kit")

    assert kit["settings"]["settings"]["coach_model_per_hour"] == 4
    assert kit["settings"]["settings"]["models"] == {"rewrite": "claude-opus-5-5"}


def test_a_rewrite_that_found_no_model_to_ask_counts_for_nothing(team, board, claude, db):
    _allow(team, per_hour=None, per_day=None)
    team.lead.ok("post", f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})
    assert _logged(db, board)[-1].assisted is True
    team.set_policy(model_policy="local")  # with no local model, no model can be asked

    run_jobs()

    run = _logged(db, board)[-1]
    assert (run.status, run.assisted, claude.requests) == (AgentStatus.ERROR, False, [])


def test_a_rewrite_records_its_model_before_it_posts(team, board, claude, db, monkeypatch):
    _allow(team, per_hour=None, per_day=None)
    claude.answer("DRAFT\n\nA finance laptop was taken over.")
    team.lead.ok("post", f"/v1/investigations/{board['id']}/coach/rewrite", json={"target": "summary"})

    def fail(*_args: Any, **_kwargs: Any) -> None:
        raise RuntimeError("the board went away")

    monkeypatch.setattr("bluemeld.agents.rewrite._post_draft", fail)
    for _ in range(MAX_JOB_ATTEMPTS):
        run_jobs()

    db.expire_all()
    run = _logged(db, board)[-1]
    assert (run.assisted, run.model is not None) == (True, True)
