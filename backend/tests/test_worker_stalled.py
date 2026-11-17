"""Jobs a stopped worker left running: taken back after JOB_LEASE, queued again or failed for good."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld import worker
from bluemeld.db import new_session, utcnow
from bluemeld.integrations.models import Job, JobStatus
from bluemeld.integrations.outbox import enqueue
from bluemeld.worker import JOB_LEASE, MAX_JOB_ATTEMPTS, STALLED_ERROR, recover_stalled_jobs, run_jobs, tick

PROBE: dict[str, Any] = {"ran": [], "gave_up": []}


@pytest.fixture
def probe_jobs(app, monkeypatch):
    """A job kind whose handler records that it ran, and whose give-up records that it gave up."""
    PROBE["ran"], PROBE["gave_up"] = [], []
    monkeypatch.setattr(worker, "JOB_HANDLERS", {"probe": lambda _db, payload: PROBE["ran"].append(payload["n"])})
    monkeypatch.setattr(worker, "JOB_GIVE_UPS", {"probe": lambda _db, payload: PROBE["gave_up"].append(payload["n"])})


def _running(db: Session, n: int, *, for_: timedelta, attempts: int = 1) -> int:
    """A probe job claimed `for_` ago and still marked running; returns its id."""
    job = enqueue(db, "probe", {"n": n}, org_id=None, run_after=utcnow() - for_)
    job.status, job.attempts, job.started_at = JobStatus.RUNNING, attempts, utcnow() - for_
    db.commit()
    return job.id


def _job(db: Session, job_id: int) -> Job:
    db.expire_all()
    job = db.get(Job, job_id)
    assert job is not None
    return job


def _statuses(db: Session) -> Mapping[int, str]:
    db.expire_all()
    return dict(db.execute(select(Job.id, Job.status)).tuples().all())


@pytest.mark.regression
def test_a_job_cut_off_by_a_restart_runs_again(db, probe_jobs):
    """Regression: a job the worker was running when the process stopped (a crash, a deploy, a
    `--reload`) stayed `running` for good, so its coach card or campaign draft never appeared."""
    job_id = _running(db, 1, for_=JOB_LEASE + timedelta(seconds=1))

    assert recover_stalled_jobs() == 1
    run_jobs()

    assert (_job(db, job_id).status, PROBE["ran"]) == (JobStatus.DONE, [1])


def test_a_job_taken_back_says_why_and_counts_the_attempt(db, probe_jobs):
    job_id = _running(db, 1, for_=JOB_LEASE + timedelta(minutes=5))

    recover_stalled_jobs()

    job = _job(db, job_id)
    assert (job.status, job.error, job.attempts) == (JobStatus.QUEUED, STALLED_ERROR, 1)


@pytest.mark.parametrize(
    ("running_for", "taken_back"),
    [(JOB_LEASE - timedelta(seconds=1), False), (JOB_LEASE, False), (JOB_LEASE + timedelta(seconds=1), True)],
    ids=["within-the-lease", "exactly-the-lease", "just-past-the-lease"],
)
def test_only_a_job_running_longer_than_the_lease_is_taken_back(db, probe_jobs, monkeypatch, running_for, taken_back):
    now = utcnow()
    monkeypatch.setattr(worker, "utcnow", lambda: now)
    job = enqueue(db, "probe", {"n": 1}, org_id=None, run_after=now)
    job.status, job.attempts, job.started_at = JobStatus.RUNNING, 1, now - running_for
    db.commit()

    assert (recover_stalled_jobs() == 1) is taken_back
    assert _job(db, job.id).status == (JobStatus.QUEUED if taken_back else JobStatus.RUNNING)


def test_a_job_cut_off_on_its_last_attempt_fails_for_good_and_gives_up(db, probe_jobs):
    job_id = _running(db, 7, for_=JOB_LEASE * 2, attempts=MAX_JOB_ATTEMPTS)

    recover_stalled_jobs()
    run_jobs()

    assert (_job(db, job_id).status, PROBE["ran"], PROBE["gave_up"]) == (JobStatus.FAILED, [], [7])


def test_finished_and_queued_jobs_are_left_alone(db, probe_jobs):
    old = utcnow() - JOB_LEASE * 3
    done = enqueue(db, "probe", {"n": 1}, org_id=None, run_after=old)
    done.status, done.started_at = JobStatus.DONE, old
    failed = enqueue(db, "probe", {"n": 2}, org_id=None, run_after=old)
    failed.status, failed.started_at = JobStatus.FAILED, old
    db.commit()
    before = _statuses(db)

    assert recover_stalled_jobs() == 0
    assert _statuses(db) == before


def test_a_job_two_workers_find_is_taken_back_once(db, probe_jobs):
    job_id = _running(db, 1, for_=JOB_LEASE * 2, attempts=MAX_JOB_ATTEMPTS)
    stale = _job(db, job_id)  # this worker's copy, read before the other worker acts
    db.expunge(stale)
    db.rollback()
    cutoff = utcnow() - JOB_LEASE
    other = new_session()
    try:
        fresh = other.get(Job, job_id)
        assert fresh is not None
        first = worker._take_back(other, fresh, cutoff)  # pylint: disable=protected-access
    finally:
        other.close()

    second = worker._take_back(db, stale, cutoff)  # pylint: disable=protected-access

    assert (first, second, PROBE["gave_up"]) == (True, False, [1])


def test_the_first_round_looks_for_stalled_jobs_and_then_once_a_minute(db, probe_jobs, monkeypatch):
    seen: list[str] = []
    monkeypatch.setattr(worker, "recover_stalled_jobs", lambda: seen.append("check"))
    for name in ("run_jobs", "send_webhooks", "publish_scheduled_bulletins", "hourly_clean_ups"):
        monkeypatch.setattr(worker, name, lambda: None)
    readings = iter([100.0, 159.0, 160.0])
    monkeypatch.setattr(worker, "time", SimpleNamespace(monotonic=lambda: next(readings)))
    state: dict[str, float] = {}

    tick(state)
    tick(state)
    tick(state)

    assert seen == ["check", "check"]
