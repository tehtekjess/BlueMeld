"""The coach on a team's plan, its routes (SPEC 5, 2.21): who may ask it, what a review gives with no model and with
one, the refusals of a question, the pause, one question at a time, the plan's rate limit and the model allowance,
and that it changes nothing. On a small organization; a model is faked at the Messages API."""

from __future__ import annotations

import json
from datetime import timedelta
from http import HTTPStatus

import pytest
from plan_coach_kit import (
    CHOSE_BANK,
    NEEDS_MODEL,
    PAUSED,
    QUESTION,
    RATE_LIMITED,
    allow_models,
    ask,
    broadcasts,
    coach_state,
    coach_url,
    logged,
    pause,
    review,
    reviewed,
    set_org,
)
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from bluemeld.agents import plan_coach_job
from bluemeld.agents.coach import GAVE_UP
from bluemeld.agents.coach_status import BUSY
from bluemeld.agents.models import AgentMessage, AgentName, AgentStatus
from bluemeld.core.models import ApiScope, AuditLog
from bluemeld.db import utcnow
from bluemeld.integrations.models import Job, JobStatus
from bluemeld.worker import MAX_JOB_ATTEMPTS

from agents_testkit import FakeClaude
from conftest import UserClient, run_jobs
from helpers import new_board
from small_org import SmallOrg

OBSERVATIONS = json.dumps(
    {
        "observations": [{"text": "Two questions test the same thing.", "read": "The questions"}],
        "reading": "What if the first host was only a relay?",
    }
)
ANSWER = "- **Start with the beacon.** Which hosts did it reach first?"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def claude(monkeypatch) -> FakeClaude:
    """A model that reviews as a review asks, and answers a question with two items."""
    fake = FakeClaude.install(monkeypatch)
    fake.read_with(lambda body: (OBSERVATIONS if "format" in body.get("output_config", {}) else ANSWER, "end_turn"))
    return fake


# ---- who ----------------------------------------------------------------------------------------------------


def test_every_person_who_reads_the_plan_reads_their_coach_there(org):
    for reader in (org.lead, org.intel_lead, org.mgmt):
        state = coach_state(reader, org)
        assert state == {
            "mode": "operational",
            "model_available": False,
            "source": "model",
            "paused": False,
            "busy": None,
            "allowance": {"per_hour": 10, "used_hour": 0, "per_day": 50, "used_day": 0},
            "runs": [],
        }


def test_a_service_account_is_told_only_a_person_asks_the_coach(org):
    client = org.api_client([scope.value for scope in ApiScope], [org.ws_id])
    headers = org.bearer(client)

    for method, path in (("get", ""), ("post", "/review"), ("post", "/ask")):
        r = org.anon.request(method, coach_url(org, path), headers=headers, json={"question": QUESTION})
        assert (r.status_code, r.json()["detail"]) == (HTTPStatus.FORBIDDEN, "Only a person asks the coach")


def test_anyone_who_doesnt_read_the_plan_finds_no_coach_there(org):
    other_ws = org.workspace("Second team")
    outsider = org.person("outsider@other.test", [{"role": "lead", "workspace_id": other_ws}])

    for r in (outsider.get(coach_url(org)), review(outsider, org), ask(outsider, org)):
        assert (r.status_code, r.json()["detail"]) == (HTTPStatus.NOT_FOUND, "The workspace was not found")


# ---- a review -----------------------------------------------------------------------------------------------


def test_with_no_model_a_review_ends_at_once_with_its_checks(org, db):
    org.lead.ok(
        "post", "/v1/workspaces/" + org.ws_id + "/plan/known", json={"kind": "assumption", "text": "One way in"}
    )

    run = reviewed(org.lead, org)

    assert (run["kind"], run["status"], run["alone"]) == ("review", "offline", "no_model")
    assert [c["kind"] for c in run["checks"]] == ["assumption_untested"]
    assert (run["observations"], run["reading"], run["answer"], run["error"]) == ([], None, None, None)
    assert coach_state(org.lead, org)["runs"] == [run]
    (logged_run,) = logged(db, org.ws_id)
    assert (logged_run.agent, logged_run.trigger, logged_run.assisted) == (AgentName.COACH, "plan_review", False)


def test_a_person_who_chose_the_question_bank_gets_the_checks_alone_and_uses_no_allowance(org, monkeypatch, claude):
    allow_models(org, monkeypatch)
    org.lead.ok("put", "/v1/me/coach", json={"source": "bank"})

    run = reviewed(org.lead, org)

    assert (run["status"], run["alone"]) == ("offline", "bank")
    assert claude.requests == []
    assert coach_state(org.lead, org)["model_available"] is False
    assert coach_state(org.lead, org)["allowance"]["used_hour"] == 0


def test_a_review_keeps_why_it_had_its_checks_alone_after_the_person_changes_their_coach(org, monkeypatch, claude):
    allow_models(org, monkeypatch)
    org.lead.ok("put", "/v1/me/coach", json={"source": "bank"})
    reviewed(org.lead, org)

    org.lead.ok("put", "/v1/me/coach", json={"source": "model"})

    assert coach_state(org.lead, org)["runs"][0]["alone"] == "bank"


def test_with_a_model_a_review_is_queued_then_gets_observations_and_another_reading(org, monkeypatch, claude):
    allow_models(org, monkeypatch)

    queued = reviewed(org.lead, org)
    assert queued["status"] == "queued" and queued["checks"] == []
    run_jobs()

    (run,) = coach_state(org.lead, org)["runs"]
    assert (run["status"], run["alone"]) == ("ok", None)
    assert run["observations"] == [{"text": "Two questions test the same thing.", "read": "The questions"}]
    assert run["reading"] == "What if the first host was only a relay?"
    assert run["model"] == "anthropic/claude-sonnet-5-5"


def test_a_review_past_the_model_allowance_ends_limited_with_its_checks(org, monkeypatch, claude):
    allow_models(org, monkeypatch, per_hour=1)
    reviewed(org.lead, org)
    run_jobs()

    run = reviewed(org.lead, org)

    assert (run["status"], run["alone"]) == ("limited", "hour")
    assert len(claude.requests) == 1
    assert coach_state(org.lead, org)["allowance"]["used_hour"] == 1


def test_a_model_that_fails_ends_the_run_as_an_error_with_its_checks_and_a_sentence(org, monkeypatch):
    allow_models(org, monkeypatch)
    fake = FakeClaude.install(monkeypatch)
    fake.fail(500, message="https://user:secret@llm.example/v1 is down")
    org.lead.ok(
        "post", "/v1/workspaces/" + org.ws_id + "/plan/known", json={"kind": "assumption", "text": "One way in"}
    )

    reviewed(org.lead, org)
    run_jobs()

    (run,) = coach_state(org.lead, org)["runs"]
    assert run["status"] == "error"
    assert [c["kind"] for c in run["checks"]] == ["assumption_untested"]
    assert (
        run["error"]
        == "The model could not review the plan just now, so it has the checks alone; try again in a few minutes"
    )
    assert "llm.example" not in str(coach_state(org.lead, org))


def test_a_review_queued_before_the_coach_was_paused_is_dropped_and_asks_no_model(org, monkeypatch, claude):
    allow_models(org, monkeypatch)
    reviewed(org.lead, org)
    pause(org)

    run_jobs()

    (run,) = coach_state(org.lead, org)["runs"]
    assert (run["status"], run["error"]) == ("dropped", "The coach was paused before it could answer")
    assert claude.requests == []
    assert coach_state(org.lead, org)["allowance"]["used_hour"] == 0


def _broken(*_args: object, **_kwargs: object) -> None:
    raise RuntimeError("the database went away")


def _fail_for_good(db: Session) -> Job:
    """Run the plan's coach jobs, each retry due at once, until the failing one has failed for good; returns it."""
    for _ in range(MAX_JOB_ATTEMPTS):
        run_jobs()
        db.execute(update(Job).where(Job.status == JobStatus.QUEUED).values(run_after=Job.created_at))
        db.commit()
    db.expire_all()
    job = db.scalars(select(Job).where(Job.kind == "plan_coach").order_by(Job.id.desc())).first()
    assert job is not None
    return job


def test_a_run_whose_job_fails_for_good_ends_as_an_error_that_frees_its_asker_and_counts_for_nothing(
    org, monkeypatch, db, claude
):
    allow_models(org, monkeypatch)
    assert ask(org.lead, org).status_code == HTTPStatus.CREATED
    monkeypatch.setattr(plan_coach_job, "plan_context", _broken)

    job = _fail_for_good(db)

    (logged_run,) = logged(db, org.ws_id)
    assert (job.status, logged_run.status, logged_run.error, logged_run.assisted) == (
        JobStatus.FAILED,
        AgentStatus.ERROR,
        GAVE_UP,
        False,
    )
    state = coach_state(org.lead, org)
    assert (state["runs"][0]["error"], state["busy"]) == (
        "The model could not answer just now; ask again in a few minutes",
        None,
    )
    assert claude.requests == []


# ---- a question ---------------------------------------------------------------------------------------------


def test_a_question_is_queued_then_answered_in_markdown(org, monkeypatch, claude):
    allow_models(org, monkeypatch)

    queued = ask(org.lead, org)
    assert queued.status_code == HTTPStatus.CREATED
    assert (queued.json()["kind"], queued.json()["question"], queued.json()["status"]) == ("ask", QUESTION, "queued")
    run_jobs()

    (run,) = coach_state(org.lead, org)["runs"]
    assert (run["status"], run["answer"], run["checks"]) == ("ok", ANSWER, None)


@pytest.mark.parametrize(
    ("question", "detail"),
    [
        ("", "Write a question for the coach"),
        ("  \n ", "Write a question for the coach"),
        ("x" * 4001, "Keep the question to 4000 characters"),
    ],
    ids=["empty", "blank", "too-long"],
)
def test_a_question_has_to_be_written_and_not_too_long(org, monkeypatch, question, detail):
    allow_models(org, monkeypatch)

    r = ask(org.lead, org, question)

    assert (r.status_code, r.json()["detail"]) == (HTTPStatus.UNPROCESSABLE_ENTITY, detail)


def test_a_question_of_4000_characters_is_asked(org, monkeypatch, claude):
    allow_models(org, monkeypatch)

    assert ask(org.lead, org, "x" * 4000).status_code == HTTPStatus.CREATED


def test_a_question_needs_a_model(org, db):
    r = ask(org.lead, org)

    assert (r.status_code, r.json()["detail"]) == (HTTPStatus.CONFLICT, NEEDS_MODEL)
    assert not logged(db, org.ws_id)


def test_a_question_from_someone_who_chose_the_question_bank_is_refused(org, monkeypatch):
    allow_models(org, monkeypatch)
    org.lead.ok("put", "/v1/me/coach", json={"source": "bank"})

    r = ask(org.lead, org)

    assert (r.status_code, r.json()["detail"]) == (HTTPStatus.CONFLICT, CHOSE_BANK)


@pytest.mark.parametrize(
    ("per_hour", "per_day", "span"), [(1, 0, "in this hour"), (0, 1, "in the last 24 hours")], ids=["hour", "day"]
)
def test_a_question_past_the_model_allowance_is_refused(org, monkeypatch, claude, per_hour, per_day, span):
    allow_models(org, monkeypatch, per_hour=per_hour, per_day=per_day)
    ask(org.lead, org)
    run_jobs()

    r = ask(org.lead, org)

    detail = (
        f"You have used your model allowance (1 coach answers {span}); "
        "asking about the plan needs a model, so try again later"
    )
    assert (r.status_code, r.json()["detail"]) == (HTTPStatus.TOO_MANY_REQUESTS, detail)


# ---- what holds for both --------------------------------------------------------------------------------------


def test_while_the_coach_is_paused_neither_is_asked(org, monkeypatch, db):
    allow_models(org, monkeypatch)
    pause(org)

    for r in (review(org.lead, org), ask(org.lead, org)):
        assert (r.status_code, r.json()["detail"]) == (HTTPStatus.CONFLICT, PAUSED)
    assert coach_state(org.lead, org)["paused"] is True
    assert not logged(db, org.ws_id)


def test_a_question_still_being_answered_holds_the_person_on_plans_and_boards_alike(org, monkeypatch, claude):
    allow_models(org, monkeypatch)
    board = new_board(org.lead, org.ws_id, complete=False)["id"]
    run_jobs()
    assert ask(org.lead, org).status_code == HTTPStatus.CREATED

    held = [review(org.lead, org), ask(org.lead, org), org.lead.post(f"/v1/investigations/{board}/coach", json={})]

    assert [(r.status_code, r.json()["detail"]) for r in held] == [(HTTPStatus.CONFLICT, BUSY)] * 3
    assert coach_state(org.lead, org)["busy"]["investigation_id"] is None
    assert ask(org.mgmt, org).status_code == HTTPStatus.CREATED  # another person isn't held
    run_jobs()
    assert ask(org.lead, org).status_code == HTTPStatus.CREATED


def test_a_question_still_being_answered_on_a_board_holds_the_person_on_the_plan(org, monkeypatch, claude):
    allow_models(org, monkeypatch)
    board = new_board(org.lead, org.ws_id, complete=False)["id"]
    run_jobs()
    org.lead.ok("post", f"/v1/investigations/{board}/coach", json={"message": "What next?"})

    for r in (review(org.lead, org), ask(org.lead, org)):
        assert (r.status_code, r.json()["detail"]) == (HTTPStatus.CONFLICT, BUSY)


def test_a_question_holds_the_person_for_three_minutes_at_most(org, monkeypatch, db, claude):
    allow_models(org, monkeypatch)
    ask(org.lead, org)
    db.execute(update(AgentMessage).values(created_at=utcnow() - timedelta(minutes=3, seconds=1)))
    db.commit()

    assert ask(org.lead, org).status_code == HTTPStatus.CREATED


def _reviewed_by_a_model(c: UserClient, org: SmallOrg, times: int) -> None:
    """`times` reviews by `c`, each answered by the model before the next is asked for."""
    for _ in range(times):
        reviewed(c, org)
        run_jobs()


def test_a_plan_takes_twelve_runs_that_may_ask_a_model_in_ten_minutes(org, monkeypatch, db, claude):
    allow_models(org, monkeypatch)
    _reviewed_by_a_model(org.mgmt, org, 12)

    for r in (review(org.lead, org), ask(org.lead, org)):
        assert (r.status_code, r.json()["detail"]) == (HTTPStatus.TOO_MANY_REQUESTS, RATE_LIMITED)
    assert len(logged(db, org.ws_id)) == 12
    db.execute(update(AgentMessage).values(created_at=utcnow() - timedelta(minutes=10, seconds=1)))
    db.commit()
    assert review(org.lead, org).status_code == HTTPStatus.CREATED


def test_reviews_that_ask_no_model_dont_count_toward_the_plans_rate_limit(org, monkeypatch, claude):
    for _ in range(13):
        reviewed(org.mgmt, org)  # with no model, each ends at once with its checks

    allow_models(org, monkeypatch)

    assert ask(org.lead, org).status_code == HTTPStatus.CREATED


def test_at_the_plans_rate_limit_a_review_that_asks_no_model_is_still_given(org, monkeypatch, claude):
    allow_models(org, monkeypatch)
    _reviewed_by_a_model(org.mgmt, org, 12)
    org.lead.ok("put", "/v1/me/coach", json={"source": "bank"})

    assert reviewed(org.lead, org)["status"] == "offline"


def test_each_plan_has_a_rate_limit_of_its_own_and_a_board_is_not_held_by_it(org, monkeypatch, claude):
    allow_models(org, monkeypatch)
    other_ws = org.workspace("Second team")
    board = new_board(org.lead, org.ws_id, complete=False)["id"]
    run_jobs()  # the new board's opening question
    _reviewed_by_a_model(org.mgmt, org, 12)

    assert org.mgmt.post(f"/v1/workspaces/{other_ws}/plan/coach/review").status_code == HTTPStatus.CREATED
    assert org.lead.post(f"/v1/investigations/{board}/coach", json={}).status_code == HTTPStatus.ACCEPTED


def test_the_panel_shows_the_persons_own_runs_on_this_plan_from_the_last_day_newest_first(org, db):
    other_ws = org.workspace("Second team")
    first, second = reviewed(org.lead, org), reviewed(org.lead, org)
    reviewed(org.mgmt, org)  # someone else's
    org.mgmt.ok("post", f"/v1/workspaces/{other_ws}/plan/coach/review")  # on another plan
    db.execute(
        update(AgentMessage).where(AgentMessage.id == first["id"]).values(created_at=utcnow() - timedelta(hours=25))
    )
    db.commit()

    assert [r["id"] for r in coach_state(org.lead, org)["runs"]] == [second["id"]]


def test_the_coach_changes_nothing_on_the_plan_writes_no_audit_entry_and_sends_no_live_update(
    org, monkeypatch, db, claude
):
    allow_models(org, monkeypatch)
    coach_state(org.mgmt, org)  # both signed in, which is audited, before what is counted
    before = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/plan/list")
    audited = db.query(AuditLog).count()
    sent = broadcasts(monkeypatch)

    reviewed(org.lead, org)
    ask(org.mgmt, org)
    run_jobs()

    assert not sent
    db.expire_all()
    assert db.query(AuditLog).count() == audited
    assert org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/plan/list") == before


def test_the_exchange_log_keeps_each_run_with_its_workspace_and_no_investigation(org, monkeypatch, db, claude):
    allow_models(org, monkeypatch)
    reviewed(org.lead, org)
    run_jobs()
    ask(org.lead, org)
    run_jobs()

    rows = logged(db, org.ws_id)
    assert [(r.trigger, r.status, r.user_id is not None, r.prompt_hash != "") for r in rows] == [
        ("plan_review", AgentStatus.OK, True, True),
        ("plan_ask", AgentStatus.OK, True, True),
    ]
    assert rows[1].question == QUESTION and rows[1].response == ANSWER
    log = org.admin.ok("get", "/v1/admin/agent-log?agent=coach")
    assert [(e["trigger"], e["investigation_id"], e["workspace_name"]) for e in log[:2]] == [
        ("plan_ask", None, "Other WS"),
        ("plan_review", None, "Other WS"),
    ]


def test_the_mode_is_the_teams_unless_the_organization_locks_its_own(org):
    set_org(org, coach_mode="training", coach_mode_locked=False)
    org.admin.ok("patch", f"/v1/admin/workspaces/{org.ws_id}", json={"coach_mode": "guided"})
    assert coach_state(org.lead, org)["mode"] == "guided"

    set_org(org, coach_mode_locked=True)

    assert coach_state(org.lead, org)["mode"] == "training"
    assert reviewed(org.lead, org)["checks"] == []
