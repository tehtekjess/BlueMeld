"""Background worker: jobs (coach, map agent, campaign drafts) and the jobs a stopped worker left
running, webhook fan-out and delivery, scheduled bulletins, and the hourly clean-ups (expired
sessions, retention). An archived organization's jobs stay queued, and its scheduled bulletins and
retention wait, until it is unarchived (SPEC 2.20).

It runs embedded in the API process by default (BLUEMELD_RUN_WORKER=true), the supported setup.
Run separately (`bluemeld worker`, `python -m bluemeld.worker`), it works, but the live updates
its changes publish reach no browser: the stream lives in the API process (DEV.md, Deployment)."""

from __future__ import annotations

import logging
import threading
import time
import traceback
from collections.abc import Callable, Mapping, Sequence
from contextlib import suppress
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Final

from sqlalchemy import Select, delete, or_, select, update
from sqlalchemy.orm import Session

from . import retention
from .agents.coach import give_up_coach_job, run_coach_job
from .agents.map_agent import run_map_agent
from .agents.plan_coach import PLAN_COACH_JOB
from .agents.plan_coach_job import run_plan_coach_job
from .boards.models import Evidence, Investigation, InvestigationStatus
from .bulletins.models import Bulletin, BulletinStatus
from .bulletins.service import deliver
from .config import get_settings
from .core.audit import audit
from .core.locks import lock
from .core.models import OIDC_STATE_LIFETIME, AuthSession, OidcState, Organization
from .db import is_postgres, new_session, utcnow
from .environment.uploads import give_up_reading
from .incident.archive import archived_org_ids
from .integrations import webhooks
from .integrations.models import Job, JobStatus
from .linkchart.campaigns import run_campaign_draft
from .linkchart.models import Campaign
from .observables import custom as custom_types
from .realtime import publish
from .schema import migrate
from .storage import StorageLocked, get_storage

log = logging.getLogger("bluemeld.worker")
MAX_JOB_ATTEMPTS = 3
CLAIM_BATCH: Final = 5
# A failed job is retried after RETRY_STEP_SECONDS times the attempts so far.
RETRY_STEP_SECONDS: Final = 10
MAX_TRACE_CHARS: Final = 4000
HOURLY_SECONDS: Final = 3600
# An unfinished OIDC sign-in is dropped this long after it expires, so a callback racing the sweep
# still finds its state.
OIDC_STATE_SWEEP_GRACE: Final = timedelta(minutes=5)
STOP_TIMEOUT_SECONDS: Final = 5
# A job still running this long after it started was cut off by a crash or a restart: no job runs
# anywhere near this long (each model call gives up after a few minutes), so it is taken back.
JOB_LEASE: Final = timedelta(minutes=30)
# How often the worker looks for such jobs (also once at start-up).
STALLED_CHECK_SECONDS: Final = 60
STALLED_ERROR: Final = "The job was cut off (the worker stopped while it ran) and is taken back"

# Runs one job from its JSON payload and commits its own work.
JobHandler = Callable[[Session, dict[str, Any]], None]

JOB_HANDLERS: Final[Mapping[str, JobHandler]] = {
    "coach": run_coach_job,
    PLAN_COACH_JOB: run_plan_coach_job,
    "map_agent": run_map_agent,
    "campaign_draft": run_campaign_draft,
}


def _give_up_map_agent(db: Session, payload: Mapping[str, Any]) -> None:
    """The upload is no longer being read: it fails, and can be built again."""
    give_up_reading(db, payload.get("upload_id"))


def _give_up_campaign_draft(db: Session, payload: Mapping[str, Any]) -> None:
    """The campaign no longer waits for the assistant's draft, so the team can ask again."""
    campaign_id = payload.get("campaign_id")
    c = db.get(Campaign, campaign_id) if isinstance(campaign_id, str) else None
    if c is None or not c.draft_pending:
        return
    c.draft_pending = False
    publish(db, f"ws:{c.workspace_id}", "chart")


# Leaves the object a job works on in a final state once the job has failed for good, from the
# job's JSON payload; the caller commits.
GiveUp = Callable[[Session, Mapping[str, Any]], None]

# The coach's ends the run its job was logged as (an error), so the run no longer holds its asker; on a board or on a
# team's plan alike.
JOB_GIVE_UPS: Final[Mapping[str, GiveUp]] = {
    "coach": give_up_coach_job,
    PLAN_COACH_JOB: give_up_coach_job,
    "map_agent": _give_up_map_agent,
    "campaign_draft": _give_up_campaign_draft,
}


@dataclass(frozen=True)
class Failure:
    """What a failed piece of work raised, with its traceback."""

    error: Exception
    trace: str


def attempt(work: Callable[[], object]) -> Failure | None:
    """Run `work`; return what it raised instead of raising, so no failure stops the worker."""
    try:
        work()
    except Exception as e:  # pylint: disable=broad-exception-caught  # the worker outlives any failing job or tick
        return Failure(e, traceback.format_exc())
    return None


def claim_jobs(limit: int = CLAIM_BATCH) -> list[int]:
    """Mark up to `limit` due jobs as running and return their ids. Each job goes to one worker,
    also when two run a round at the same instant (see `take_jobs`)."""
    db = new_session()
    try:
        return take_jobs(db, due_job_ids(db, limit))
    finally:
        db.close()


def due_job_ids(db: Session, limit: int) -> list[int]:
    """Up to `limit` queued jobs whose time has come, oldest first, leaving out an archived
    organization's. On PostgreSQL the rows are held until `db` commits, and rows another worker
    holds are skipped."""
    stmt = (
        select(Job.id)
        .where(
            Job.status == JobStatus.QUEUED,
            Job.run_after <= utcnow(),
            or_(Job.org_id.is_(None), Job.org_id.not_in(archived_org_ids())),
        )
        .order_by(Job.id)
        .limit(limit)
    )
    if is_postgres(db):
        stmt = stmt.with_for_update(skip_locked=True)
    return list(db.scalars(stmt).all())


def take_jobs(db: Session, job_ids: Sequence[int]) -> list[int]:
    """Mark the jobs running and commit; returns the ids this worker took. Each is taken only while
    it is still queued, as one statement: on SQLite, which has no row locks, another worker may
    have found the same job at the same instant and taken it first."""
    now = utcnow()
    taken = []
    for job_id in job_ids:
        claimed = db.execute(
            update(Job)
            .where(Job.id == job_id, Job.status == JobStatus.QUEUED)
            .values(status=JobStatus.RUNNING, started_at=now, attempts=Job.attempts + 1)
            .execution_options(synchronize_session=False)
        )
        if claimed.rowcount:  # type: ignore[attr-defined]  # an UPDATE's result is a CursorResult
            taken.append(job_id)
    db.commit()
    return taken


def _org_archived(db: Session, org_id: str | None) -> bool:
    """Whether a job's organization is archived (SPEC 2.20); a job of no organization's never is."""
    if org_id is None:
        return False
    return db.scalar(select(Organization.archived_at).where(Organization.id == org_id)) is not None


def _record_failure(db: Session, job_id: int, kind: str, failure: Failure) -> None:
    """Keep the traceback; queue the job again with a growing delay, or fail it after
    MAX_JOB_ATTEMPTS and leave what it worked on in a final state (`JOB_GIVE_UPS`). A job of an
    archived organization waits, queued, with the attempt given back and nothing given up: the
    organization must not change until it is unarchived."""
    db.rollback()
    log.error("job %s (%s) failed: %s", job_id, kind, failure.error)
    failed = db.get(Job, job_id)
    assert failed is not None  # nosec B101  # a handler never deletes its own job
    failed.error = failure.trace[-MAX_TRACE_CHARS:]
    if _org_archived(db, failed.org_id):
        failed.status = JobStatus.QUEUED
        failed.attempts -= 1
    elif failed.attempts >= MAX_JOB_ATTEMPTS:
        failed.status = JobStatus.FAILED
        give_up = JOB_GIVE_UPS.get(kind)
        if give_up is not None:
            give_up(db, failed.payload)
    else:
        failed.status = JobStatus.QUEUED
        failed.run_after = utcnow() + timedelta(seconds=RETRY_STEP_SECONDS * failed.attempts)
    db.commit()


def _run_to_done(db: Session, job_id: int, handler: JobHandler, payload: dict[str, Any]) -> None:
    handler(db, payload)
    done = db.get(Job, job_id)
    assert done is not None  # nosec B101  # a handler never deletes its own job
    done.status = JobStatus.DONE
    done.finished_at = utcnow()
    db.commit()


def run_job(job_id: int) -> None:
    """Run one claimed job with its kind's handler and record the outcome."""
    db = new_session()
    try:
        job = db.get(Job, job_id)
        if not job:
            return
        handler = JOB_HANDLERS.get(job.kind)
        if not handler:
            job.status = JobStatus.FAILED
            job.error = f"unknown job kind {job.kind}"
            db.commit()
            return
        kind, payload = job.kind, dict(job.payload)
        failure = attempt(lambda: _run_to_done(db, job_id, handler, payload))
        if failure:
            _record_failure(db, job_id, kind, failure)
    finally:
        db.close()


def recover_stalled_jobs() -> int:
    """Take back the jobs left running by a worker that stopped mid-job (DEV.md, Deployment): each
    counts as a failed attempt, so it is queued again, or failed after MAX_JOB_ATTEMPTS with its
    kind's give-up (`JOB_GIVE_UPS`). Returns how many were taken back.

    Each job is taken back with one conditional UPDATE, so two workers never both recover it."""
    db = new_session()
    try:
        cutoff = utcnow() - JOB_LEASE
        stalled = db.scalars(
            select(Job).where(Job.status == JobStatus.RUNNING, Job.started_at < cutoff).order_by(Job.id)
        ).all()
        return sum(_take_back(db, job, cutoff) for job in stalled)
    finally:
        db.close()


def _take_back(db: Session, job: Job, cutoff: datetime) -> bool:
    """Queue `job` again, or fail it after its last attempt; False when another worker got there first.
    A job of an archived organization is queued again with the attempt given back, and nothing is
    given up (see `_record_failure`)."""
    archived = _org_archived(db, job.org_id)
    final = job.attempts >= MAX_JOB_ATTEMPTS and not archived
    kind, payload = job.kind, dict(job.payload)
    attempts = Job.attempts - 1 if archived else Job.attempts
    result = db.execute(
        update(Job)
        .where(Job.id == job.id, Job.status == JobStatus.RUNNING, Job.started_at < cutoff)
        .values(
            status=JobStatus.FAILED if final else JobStatus.QUEUED,
            attempts=attempts,
            run_after=utcnow(),
            error=STALLED_ERROR,
        )
        .execution_options(synchronize_session=False)
    )
    taken = bool(result.rowcount)  # type: ignore[attr-defined]  # an UPDATE's result is a CursorResult
    if taken and final:
        give_up = JOB_GIVE_UPS.get(kind)
        if give_up is not None:
            give_up(db, payload)
    db.commit()
    if taken:
        log.warning("job %s (%s) was cut off and is %s", job.id, kind, "failed" if final else "queued again")
    return taken


def publish_scheduled_bulletins() -> int:
    """Deliver every scheduled bulletin whose time has come, except an archived organization's (each
    is delivered once the organization is unarchived); returns how many."""
    db = new_session()
    try:
        due = db.scalars(
            select(Bulletin)
            .where(
                Bulletin.status == BulletinStatus.SCHEDULED,
                Bulletin.scheduled_for <= utcnow(),
                Bulletin.org_id.not_in(archived_org_ids()),
            )
            .order_by(Bulletin.scheduled_for, Bulletin.id)
        ).all()
        for b in due:
            deliver(db, b, None)
        db.commit()
        return len(due)
    finally:
        db.close()


def _remove_investigation(db: Session, org: Organization, inv: Investigation) -> bool:
    """Delete a board and its evidence objects (those object lock still holds stay in storage).

    A board with a TTP report that has an accepted version keeps its row and those reports, with
    their versions (the record Management received); everything else on it goes
    (`retention.empty_board`). Returns whether anything was removed: such a board is swept again
    each round, but only what was added since it was emptied goes, and only that is audited.

    The objects go before the commit, unlike a tombstone's (DEV.md quirk 16): a sweep that fails
    leaves the board, still past its retention, for the next sweep, which deletes what is left
    (deleting an object twice is harmless), so no object outlives its board."""
    for ev in db.scalars(select(Evidence).where(Evidence.investigation_id == inv.id)).all():
        if ev.storage_key:
            with suppress(StorageLocked):
                get_storage().delete(ev.storage_key)
    keep = retention.kept_reports(db, inv.id)
    if keep and not retention.empty_board(db, inv, keep=keep):
        return False
    detail: dict[str, Any] = {"number": inv.number, "kept_ttp_reports": keep} if keep else {"number": inv.number}
    audit(db, None, "retention.removed", target_type="investigation", target_id=inv.id, org_id=org.id, **detail)
    if not keep:
        retention.delete_unlinked(db, inv.id)
        db.delete(inv)
    return True


def _retention_cutoff(days: int) -> datetime | None:
    """When a board must have closed before to be past `days` of retention; None when that is
    before year 1, so no board can be (an admin may set any number of days)."""
    try:
        return utcnow() - timedelta(days=days)
    except OverflowError:
        return None


def _sweep(db: Session, org: Organization) -> int:
    """Remove the organization's closed boards older than its retention, except those on legal hold;
    returns how many boards it removed or emptied."""
    assert org.retention_days is not None  # nosec B101  # only organizations with a retention are swept
    cutoff = _retention_cutoff(org.retention_days)
    if cutoff is None:
        return 0
    past = select(Investigation).where(
        Investigation.org_id == org.id,
        Investigation.status == InvestigationStatus.CLOSED,
        Investigation.closed_at < cutoff,
        Investigation.legal_hold.is_(False),
    )
    old = db.scalars(past.order_by(Investigation.id)).all()
    held = [inv for inv in old if _hold_if_still(db, past, inv)]
    return sum(_remove_investigation(db, org, inv) for inv in held)


def _hold_if_still(db: Session, past: Select[tuple[Investigation]], inv: Investigation) -> bool:
    """Take a board's row, so nothing is linked to the board, nor merged with it, while it is removed; whether it is
    still one of those `past` their retention, and wasn't reopened or held meanwhile. The boards are all taken, by id,
    before any is removed, as everything that takes several takes them (`core/locks.py`): removing one takes the rows
    of the plan that it works, and no board is taken after those."""
    lock(db, inv)
    still = past.where(Investigation.id == inv.id).execution_options(populate_existing=True)
    return db.scalars(still).first() is not None


def retention_sweep() -> int:
    """Closed investigations older than the organization's retention are removed, unless under
    legal hold (organization or board) or the organization is archived; one with an accepted TTP
    report version keeps its row and those reports (`retention`). Evidence objects are deleted
    where object lock allows. Returns how many boards were removed or emptied."""
    db = new_session()
    try:
        orgs = db.scalars(
            select(Organization).where(
                Organization.retention_days.is_not(None),
                Organization.legal_hold.is_(False),
                Organization.archived_at.is_(None),
            )
        ).all()
        removed = sum(_sweep(db, org) for org in orgs)
        db.commit()
        return removed
    finally:
        db.close()


def clean_sessions() -> None:
    """Delete expired sessions and abandoned OIDC sign-ins."""
    db = new_session()
    try:
        db.execute(delete(AuthSession).where(AuthSession.expires_at < utcnow()))
        db.execute(
            delete(OidcState).where(OidcState.created_at < utcnow() - OIDC_STATE_LIFETIME - OIDC_STATE_SWEEP_GRACE)
        )
        db.commit()
    finally:
        db.close()


def run_jobs() -> None:
    """Claim the due jobs and run each."""
    for jid in claim_jobs():
        run_job(jid)


def send_webhooks() -> None:
    """Fan the new outbox entries out to the webhooks, and send the deliveries that are due."""
    db = new_session()
    try:
        webhooks.fan_out(db)
        webhooks.deliver_due(db, get_settings().base_url)
    finally:
        db.close()


def hourly_clean_ups() -> None:
    """Expired sessions and abandoned sign-ins, then the retention sweep."""
    clean_sessions()
    retention_sweep()


def tick(state: dict[str, float]) -> None:
    """One round of the worker: jobs (and, once a minute, jobs a stopped worker left running),
    scheduled bulletins, the hourly clean-ups, and webhooks. `state` carries the times of the last
    stalled-job check and hourly run between rounds.

    Each part runs on its own (`attempt`): one that fails is logged, and the others still run, so a
    webhook that can't be sent never holds up a scheduled bulletin or the retention sweep. Webhooks
    go last, and a round sends them for a few seconds at most (`webhooks.DELIVERY_BUDGET_SECONDS`),
    so slow or dead endpoints never keep jobs and bulletins waiting more than that and one send."""
    parts: list[tuple[str, Callable[[], object]]] = [
        ("jobs", run_jobs),
        ("scheduled bulletins", publish_scheduled_bulletins),
    ]
    now = time.monotonic()
    checked = state.get("stalled")  # none yet: the worker just started, so look at once
    if checked is None or now - checked >= STALLED_CHECK_SECONDS:
        state["stalled"] = now
        parts.insert(0, ("stalled jobs", recover_stalled_jobs))
    last = state.get("hourly")  # none yet: the worker just started, so the clean-ups are due
    if last is None or now - last > HOURLY_SECONDS:
        state["hourly"] = now
        parts.append(("hourly clean-ups", hourly_clean_ups))
    parts.append(("webhooks", send_webhooks))
    for name, work in parts:
        failure = attempt(work)
        if failure:
            log.error("worker tick failed", exc_info=failure.error, extra={"part": name})


class Worker:
    """The polling loop, run on a daemon thread (`start`/`stop`) or in the foreground (`run`)."""

    def __init__(self) -> None:
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        """Run the loop on a background thread."""
        self._thread = threading.Thread(target=self.run, name="bluemeld-worker", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """Ask the loop to stop and wait briefly for the thread."""
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=STOP_TIMEOUT_SECONDS)

    def run(self) -> None:
        """Tick every `worker_poll_seconds` until stopped; a failing tick is logged and the loop goes on."""
        state: dict[str, float] = {}
        poll = get_settings().worker_poll_seconds
        while not self._stop.is_set():
            failure = attempt(lambda: tick(state))
            if failure:
                log.error("worker tick failed", exc_info=failure.error)
            self._stop.wait(poll)


def prepare() -> None:
    """Ready a separately run worker for its jobs, as the API's start-up readies its own: bring the
    schema up to date and load the custom observable types. Types named after this reach it at
    its next start (DEV.md quirk 14)."""
    migrate()
    db = new_session()
    try:
        custom_types.load(db)
    finally:
        db.close()


def main() -> None:  # pragma: no cover
    """Run the worker on its own (`prepare`, then the loop until stopped)."""
    logging.basicConfig(level=logging.INFO)
    prepare()
    Worker().run()


if __name__ == "__main__":  # pragma: no cover
    main()
