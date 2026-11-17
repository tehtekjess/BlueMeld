"""What runs in the background leaves an archived organization alone (SPEC 2.20): its jobs stay queued,
a job already running finishes, a failing or stalled job waits with its attempt given back and gives
nothing up, scheduled bulletins and retention wait until it is unarchived, and start-up seeds nothing
into it. Clocks are faked at the worker's boundary; nothing sleeps."""

from __future__ import annotations

from datetime import timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from bluemeld import worker
from bluemeld.agents.models import QuestionBankItem
from bluemeld.app import bootstrap
from bluemeld.core.models import SeededDefault
from bluemeld.db import utcnow
from bluemeld.integrations.models import Job, JobStatus
from bluemeld.integrations.outbox import enqueue
from bluemeld.worker import (
    JOB_LEASE,
    MAX_JOB_ATTEMPTS,
    claim_jobs,
    publish_scheduled_bulletins,
    recover_stalled_jobs,
    retention_sweep,
    run_job,
)

from agents_testkit import Team, other_team
from helpers import close_new_board

RETENTION_DAYS = 30
PROBE: dict[str, Any] = {"ran": [], "gave_up": []}


class ProbeFailed(RuntimeError):
    """What the failing probe job raises."""


@pytest.fixture
def team(app, db):
    return other_team(app, db)


@pytest.fixture
def clock(monkeypatch):
    """The worker's wall clock, held where a test sets it."""
    held = SimpleNamespace(at=utcnow())
    monkeypatch.setattr(worker, "utcnow", lambda: held.at)
    return held


def _fail(_db: Session, _payload: dict[str, Any]) -> None:
    raise ProbeFailed("the probe failed")


def _gave_up(_db: Session, payload: dict[str, Any]) -> None:
    PROBE["gave_up"].append(payload["n"])


@pytest.fixture
def probe_jobs(monkeypatch):
    """Job kinds whose handlers record that they ran (`probe`) or fail (`failing`), and whose give-ups
    record that they gave up."""
    PROBE["ran"], PROBE["gave_up"] = [], []
    handlers = {"probe": lambda _db, payload: PROBE["ran"].append(payload["n"]), "failing": _fail}
    monkeypatch.setattr(worker, "JOB_HANDLERS", handlers)
    monkeypatch.setattr(worker, "JOB_GIVE_UPS", {"probe": _gave_up, "failing": _gave_up})


def _archive(team: Team) -> None:
    team.admin.ok("post", "/v1/admin/organization/archive")


def _unarchive(team: Team) -> None:
    team.admin.ok("post", "/v1/admin/organization/unarchive")


def _job(db: Session, job_id: int) -> Job:
    db.expire_all()
    job = db.get(Job, job_id)
    assert job is not None
    return job


def _claimed(db: Session, team: Team, kind: str, *, attempts: int = 0) -> int:
    """A job of the team's organization that has used `attempts` attempts, claimed now; its id."""
    job = enqueue(db, kind, {"n": 1}, org_id=team.org_id, run_after=utcnow() - JOB_LEASE)  # due, whatever the clock
    job.attempts = attempts
    db.commit()
    assert claim_jobs() == [job.id]
    return job.id


# ---- jobs -----------------------------------------------------------------------------------


def test_an_archived_organizations_jobs_wait_until_it_is_unarchived(team, db):
    job = enqueue(db, "coach", {"investigation_id": "inv_gone"}, org_id=team.org_id)
    unowned = enqueue(db, "coach", {"investigation_id": "inv_gone"}, org_id=None)
    db.commit()
    _archive(team)

    assert claim_jobs() == [unowned.id]
    _unarchive(team)
    assert claim_jobs() == [job.id]


def test_a_job_running_when_the_incident_is_archived_finishes(team, db, probe_jobs):
    job_id = _claimed(db, team, "probe")
    _archive(team)

    run_job(job_id)

    assert (_job(db, job_id).status, PROBE["ran"]) == (JobStatus.DONE, [1])


def test_a_job_that_fails_after_the_incident_is_archived_waits_and_gives_nothing_up(team, db, probe_jobs):
    job_id = _claimed(db, team, "failing", attempts=MAX_JOB_ATTEMPTS - 1)
    _archive(team)

    run_job(job_id)

    job = _job(db, job_id)
    assert (job.status, job.attempts, PROBE["gave_up"]) == (JobStatus.QUEUED, MAX_JOB_ATTEMPTS - 1, [])
    assert not claim_jobs()


def test_a_stalled_job_of_an_archived_organization_waits_and_gives_nothing_up(team, db, probe_jobs, clock):
    job_id = _claimed(db, team, "probe", attempts=MAX_JOB_ATTEMPTS - 1)
    _archive(team)
    clock.at = utcnow() + JOB_LEASE + timedelta(seconds=1)

    assert recover_stalled_jobs() == 1

    job = _job(db, job_id)
    assert (job.status, job.attempts, PROBE["gave_up"]) == (JobStatus.QUEUED, MAX_JOB_ATTEMPTS - 1, [])


def test_a_stalled_job_of_a_live_organization_still_gives_up_after_its_last_attempt(team, db, probe_jobs, clock):
    job_id = _claimed(db, team, "probe", attempts=MAX_JOB_ATTEMPTS - 1)
    clock.at = utcnow() + JOB_LEASE + timedelta(seconds=1)

    assert recover_stalled_jobs() == 1

    assert (_job(db, job_id).status, PROBE["gave_up"]) == (JobStatus.FAILED, [1])


# ---- scheduled bulletins and retention ------------------------------------------------------


def test_an_archived_organizations_scheduled_bulletin_waits_until_it_is_unarchived(team, clock):
    b = team.intel.ok(
        "post", "/v1/intel/bulletins", json={"title": "Invoice lure", "body": "x", "all_workspaces": True}
    )
    when = utcnow() + timedelta(minutes=30)
    team.intel.ok("post", f"/v1/intel/bulletins/{b['id']}/publish", json={"scheduled_for": when.isoformat()})
    _archive(team)
    clock.at = when

    assert publish_scheduled_bulletins() == 0
    _unarchive(team)
    assert publish_scheduled_bulletins() == 1


def test_retention_leaves_an_archived_organization_alone(team, db, clock):
    team.admin.ok("put", "/v1/admin/organization", json={"retention_days": RETENTION_DAYS})
    inv = close_new_board(team.lead, team.ws_id, db)
    assert inv.closed_at is not None  # close_new_board closed it
    _archive(team)
    clock.at = inv.closed_at + timedelta(days=RETENTION_DAYS + 1)

    assert retention_sweep() == 0
    assert team.lead.get(f"/v1/investigations/{inv.id}").status_code == 200
    _unarchive(team)
    assert retention_sweep() == 1


# ---- start-up -------------------------------------------------------------------------------


def _question_bank(db: Session, org_id: str) -> int:
    db.expire_all()
    return db.scalar(select(func.count()).select_from(QuestionBankItem).where(QuestionBankItem.org_id == org_id)) or 0


def _forget_the_question_bank(db: Session, org_id: str) -> None:
    """Empty the organization's question bank and forget it was given one, so start-up gives it again."""
    db.execute(delete(SeededDefault).where(SeededDefault.org_id == org_id))
    db.execute(delete(QuestionBankItem).where(QuestionBankItem.org_id == org_id))
    db.commit()


def test_start_up_seeds_nothing_into_an_archived_organization(team, db):
    _forget_the_question_bank(db, team.org_id)
    _archive(team)

    bootstrap()

    assert _question_bank(db, team.org_id) == 0


def test_start_up_seeds_a_live_organizations_missing_defaults(team, db):
    _forget_the_question_bank(db, team.org_id)

    bootstrap()

    assert _question_bank(db, team.org_id) > 0
