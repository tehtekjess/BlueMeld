"""The background worker: claiming and running jobs, retries with a growing delay, the round
(`tick`) that also delivers webhooks and scheduled bulletins, the hourly clean-ups, and the loop
that outlives a failing round. The wall clock and the monotonic clock are faked; nothing sleeps."""

from __future__ import annotations

import io
from datetime import datetime, timedelta
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld import storage, worker
from bluemeld.db import utcnow
from bluemeld.environment.models import EnvUpload
from bluemeld.environment.uploads import GAVE_UP_ERROR
from bluemeld.integrations.models import Job
from bluemeld.integrations.outbox import enqueue
from bluemeld.linkchart import campaigns
from bluemeld.worker import (
    CLAIM_BATCH,
    attempt,
    claim_jobs,
    publish_scheduled_bulletins,
    run_job,
    tick,
)

from agents_testkit import PNG, FakeClaude, FlakyStorage, Team, other_team, use_models

HOUR = 3600.0


class Clock:
    """The worker's wall clock: a minute ahead of real time (so what a test queues now is due),
    then still until the test moves it."""

    def __init__(self) -> None:
        self.at = utcnow() + timedelta(minutes=1)

    def now(self) -> datetime:
        return self.at

    def advance(self, **delta: float) -> None:
        self.at += timedelta(**delta)


class Sink:
    """A webhook receiver; every `httpx.Client` the worker makes sends to it."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.requests: list[httpx.Request] = []
        real = httpx.Client

        def client(**options: Any) -> httpx.Client:
            options.pop("transport", None)  # the fake receiver replaces the delivery's network
            return real(transport=httpx.MockTransport(self.handle), **options)

        monkeypatch.setattr(httpx, "Client", client)

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return httpx.Response(200)


@pytest.fixture
def clock(monkeypatch):
    c = Clock()
    monkeypatch.setattr(worker, "utcnow", c.now)
    return c


@pytest.fixture
def team(app, db, monkeypatch):
    use_models(monkeypatch)
    return other_team(app, db)


def _monotonic(monkeypatch: pytest.MonkeyPatch, *readings: float) -> None:
    """Fake the worker's monotonic clock: these readings, one per call."""
    values = iter(readings)
    monkeypatch.setattr(worker, "time", SimpleNamespace(monotonic=lambda: next(values)))


def _jobs(db: Session) -> list[Job]:
    db.expire_all()
    return list(db.scalars(select(Job).order_by(Job.id)).all())


def _queue(db: Session, kind: str, run_after: datetime, count: int = 1) -> None:
    for _ in range(count):
        enqueue(db, kind, {"investigation_id": "inv_gone"}, org_id=None, run_after=run_after)
    db.commit()


def _queue_diagram(team: Team, db: Session, tmp_env: Any, failures: int) -> EnvUpload:
    """Upload a diagram for the map agent; the store then fails its next `failures` operations."""
    team.set_policy(model_policy="cloud")
    r = team.lead.post(
        f"/v1/workspaces/{team.ws_id}/environment/uploads", files={"file": ("net.png", io.BytesIO(PNG), "image/png")}
    )
    team.lead.ok("post", f"/v1/environment/uploads/{r.json()['id']}/build-map")
    storage.set_storage(FlakyStorage(tmp_env["objects"], failures))
    upload = db.get(EnvUpload, r.json()["id"])
    assert upload is not None
    return upload


def _run_due() -> None:
    for job_id in claim_jobs():
        run_job(job_id)


# ---- attempt --------------------------------------------------------------------------------


@pytest.mark.unit
def test_attempt_of_work_that_succeeds_reports_nothing():
    done: list[str] = []

    assert attempt(lambda: done.append("ran")) is None
    assert done == ["ran"]


@pytest.mark.unit
def test_attempt_of_failing_work_returns_the_error_and_its_traceback():
    def work() -> None:
        raise ValueError("bad payload")

    failure = attempt(work)

    assert failure is not None and str(failure.error) == "bad payload"
    assert failure.trace.startswith("Traceback") and "ValueError: bad payload" in failure.trace


# ---- claiming and running jobs --------------------------------------------------------------


def test_due_jobs_are_claimed_oldest_first_one_batch_at_a_time(app, db, clock):
    _queue(db, "coach", clock.now(), count=CLAIM_BATCH + 1)

    claimed = claim_jobs()

    jobs = _jobs(db)
    assert claimed == [j.id for j in jobs[:CLAIM_BATCH]]
    assert [(j.status, j.attempts) for j in jobs] == [("running", 1)] * CLAIM_BATCH + [("queued", 0)]
    assert jobs[0].started_at == clock.now()


@pytest.mark.parametrize(
    ("due_in", "claimed"), [(timedelta(0), 1), (timedelta(microseconds=1), 0)], ids=["now", "later"]
)
def test_job_is_claimed_once_its_time_has_come(app, db, clock, due_in, claimed):
    _queue(db, "coach", clock.now() + due_in)

    assert len(claim_jobs()) == claimed


def test_claimed_job_runs_its_handler_and_is_done(team, db, clock):
    inv = team.lead.ok("post", f"/v1/workspaces/{team.ws_id}/investigations", json={"title": "Odd outbound traffic"})

    _run_due()

    [job] = _jobs(db)
    assert (job.kind, job.status, job.finished_at, job.error) == ("coach", "done", clock.now(), None)
    cards = team.lead.ok("get", f"/v1/investigations/{inv['investigation']['id']}/cards")
    assert [c["author_role"] for c in cards if c["kind"] == "coach"] == ["coach"]


def test_job_of_an_unknown_kind_fails_at_once(app, db, clock):
    _queue(db, "reindex", clock.now())

    _run_due()

    [job] = _jobs(db)
    assert (job.status, job.attempts, job.error) == ("failed", 1, "unknown job kind reindex")


def test_job_that_no_longer_exists_is_skipped(app, db):
    run_job(4242)

    assert not _jobs(db)


def test_failed_job_is_queued_again_ten_seconds_later_with_its_traceback(team, db, tmp_env, clock):
    _queue_diagram(team, db, tmp_env, failures=1)

    _run_due()

    [job] = _jobs(db)
    assert (job.status, job.attempts, job.run_after) == ("queued", 1, clock.now() + timedelta(seconds=10))
    assert job.error is not None and "OSError: object store unreachable" in job.error


@pytest.mark.parametrize(("wait", "claimed"), [(19.999, 0), (20, 1)], ids=["before-the-delay", "at-the-delay"])
def test_second_retry_waits_twenty_seconds(team, db, tmp_env, clock, wait, claimed):
    _queue_diagram(team, db, tmp_env, failures=2)
    _run_due()
    clock.advance(seconds=10)
    _run_due()

    clock.advance(seconds=wait)

    assert len(claim_jobs()) == claimed


def _fail_twice(team: Team, db: Session, tmp_env: Any, clock: Clock) -> EnvUpload:
    """A diagram whose map-agent job failed twice and is due for its third and last try."""
    upload = _queue_diagram(team, db, tmp_env, failures=3)
    _run_due()
    clock.advance(seconds=10)
    _run_due()
    clock.advance(seconds=20)
    return upload


def test_job_failing_a_third_time_fails_for_good(team, db, tmp_env, clock):
    _fail_twice(team, db, tmp_env, clock)

    _run_due()

    [job] = _jobs(db)
    assert (job.status, job.attempts) == ("failed", 3)
    clock.advance(hours=1)
    assert not claim_jobs()


@pytest.mark.regression
def test_upload_whose_map_job_failed_for_good_can_be_built_again(team, db, tmp_env, clock):
    """Regression for KD-17: when a map-agent job failed for good, its upload stayed "processing",
    and building the map again was refused with 409 for good."""
    upload = _fail_twice(team, db, tmp_env, clock)
    _run_due()

    r = team.lead.post(f"/v1/environment/uploads/{upload.id}/build-map")

    assert r.status_code == 200


def test_upload_whose_map_job_failed_for_good_says_so(team, db, tmp_env, clock):
    upload = _fail_twice(team, db, tmp_env, clock)

    _run_due()

    shown = team.lead.ok("get", f"/v1/environment/uploads/{upload.id}")
    assert (shown["status"], shown["error"]) == ("failed", GAVE_UP_ERROR)


def test_upload_still_being_retried_stays_processing(team, db, tmp_env, clock):
    upload = _queue_diagram(team, db, tmp_env, failures=1)

    _run_due()

    assert team.lead.ok("get", f"/v1/environment/uploads/{upload.id}")["status"] == "processing"


class BrokenAdapter:
    """A model adapter that breaks in a way the campaign draft does not expect (not a model error)."""

    def __init__(self, policy: str) -> None:
        self.policy = policy

    def complete(self, *_args: Any, **_kwargs: Any) -> None:
        raise RuntimeError(f"model gateway crashed (policy {self.policy})")


def test_campaign_whose_draft_job_failed_for_good_no_longer_waits_for_it(team, db, clock, monkeypatch):
    boards = [
        team.lead.ok("post", f"/v1/workspaces/{team.ws_id}/investigations", json={"title": t})["investigation"]["id"]
        for t in ("Odd outbound traffic", "Odd inbound traffic")
    ]
    _run_due()  # the coach's welcome on each board
    team.set_policy(model_policy="cloud")
    monkeypatch.setattr(campaigns, "Adapter", BrokenAdapter)
    created = team.lead.ok(
        "post",
        f"/v1/workspaces/{team.ws_id}/campaigns",
        json={"name": "Odd traffic", "board_ids": boards, "draft": True},
    )
    assert created["draft"]["pending"] is True
    _run_due()
    clock.advance(seconds=10)
    _run_due()
    clock.advance(seconds=20)

    _run_due()

    [campaign] = team.lead.ok("get", f"/v1/workspaces/{team.ws_id}/chart")["campaigns"]
    assert campaign["draft"]["pending"] is False
    assert [j.status for j in _jobs(db) if j.kind == "campaign_draft"] == ["failed"]


def test_job_that_works_on_its_retry_is_done(team, db, tmp_env, clock, monkeypatch):
    claude = FakeClaude.install(monkeypatch)
    claude.answer('{"areas": [], "hosts_outside": 0}')
    claude.answer('{"hosts": [], "subnets": []}')
    claude.answer('{"links": []}')
    upload = _queue_diagram(team, db, tmp_env, failures=1)
    _run_due()
    clock.advance(seconds=10)

    _run_due()

    [job] = _jobs(db)
    assert (job.status, job.attempts) == ("done", 2)
    assert team.lead.ok("get", f"/v1/environment/uploads/{upload.id}")["status"] == "proposal_ready"


# ---- one round ------------------------------------------------------------------------------


def test_round_runs_the_jobs_that_are_due(team, db, monkeypatch):
    _monotonic(monkeypatch, 10 * HOUR)
    inv = team.lead.ok("post", f"/v1/workspaces/{team.ws_id}/investigations", json={"title": "Odd outbound traffic"})

    tick({})

    assert [j.status for j in _jobs(db)] == ["done"]
    cards = team.lead.ok("get", f"/v1/investigations/{inv['investigation']['id']}/cards")
    assert any(c["kind"] == "coach" for c in cards)


def test_round_delivers_webhook_events(team, monkeypatch):
    _monotonic(monkeypatch, 10 * HOUR)
    sink = Sink(monkeypatch)
    team.admin.ok(
        "post",
        "/v1/admin/webhooks",
        json={"name": "siem", "url": "https://hooks.example/bluemeld", "event_types": ["investigation.created"]},
    )
    team.lead.ok("post", f"/v1/workspaces/{team.ws_id}/investigations", json={"title": "Odd outbound traffic"})

    tick({})

    assert [(str(r.url), r.headers["x-bluemeld-event"]) for r in sink.requests] == [
        ("https://hooks.example/bluemeld", "investigation.created")
    ]


@pytest.mark.parametrize(
    ("later", "status"),
    [(timedelta(hours=1), "published"), (timedelta(minutes=59), "scheduled")],
    ids=["its-time", "not-yet"],
)
def test_round_publishes_bulletins_whose_time_has_come(team, clock, monkeypatch, later, status):
    _monotonic(monkeypatch, 10 * HOUR)
    b = team.intel.ok(
        "post", "/v1/intel/bulletins", json={"title": "Invoice lure", "body": "x", "all_workspaces": True}
    )
    clock.at = utcnow()
    when = clock.now() + timedelta(hours=1)
    team.intel.ok("post", f"/v1/intel/bulletins/{b['id']}/publish", json={"scheduled_for": when.isoformat()})
    clock.advance(seconds=later.total_seconds())

    tick({})

    assert team.intel.ok("get", f"/v1/intel/bulletins/{b['id']}")["status"] == status


def test_scheduled_bulletin_is_published_once(team, clock):
    b = team.intel.ok(
        "post", "/v1/intel/bulletins", json={"title": "Invoice lure", "body": "x", "all_workspaces": True}
    )
    when = utcnow() + timedelta(minutes=30)
    team.intel.ok("post", f"/v1/intel/bulletins/{b['id']}/publish", json={"scheduled_for": when.isoformat()})
    clock.at = when

    assert (publish_scheduled_bulletins(), publish_scheduled_bulletins()) == (1, 0)


# ---- the hourly clean-ups -------------------------------------------------------------------


@pytest.mark.parametrize(
    ("since_last", "cleaned"),
    [(HOUR, False), (HOUR + 0.001, True)],
    ids=["exactly-an-hour", "just-over-an-hour"],
)
def test_clean_ups_run_once_an_hour(team, clock, monkeypatch, since_last, cleaned):
    team.lead.ok("get", "/v1/me")
    clock.advance(hours=13)  # past the sessions' 12 hours
    _monotonic(monkeypatch, 10 * HOUR + since_last)

    tick({"hourly": 10 * HOUR})

    assert (team.lead.get("/v1/me").status_code == 401) is cleaned


@pytest.mark.regression
def test_first_round_cleans_up_even_soon_after_boot(team, clock, monkeypatch):
    """Regression for KD-18: within an hour of the machine booting, the worker's first round
    skipped the hourly clean-ups, because the monotonic clock starts near zero."""
    team.lead.ok("get", "/v1/me")
    clock.advance(hours=13)
    _monotonic(monkeypatch, 120.0)

    tick({})

    assert team.lead.get("/v1/me").status_code == 401
