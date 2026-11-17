"""Sanitizing: destroying an organization's data at the end of its incident, once the customer has
their handover (SPEC 4.25, docs/user-guide.md part 5).

The purge deletes the organization's stored files first, by its prefix (every version, in S3), then
every row of it in every table, children before parents (`org_rows`), and the jobs from before
migration 0018 whose payload names it. It commits, then checks that nothing is left: no row holds
the organization's id, or one of its rows' ids, in the columns that tie rows to it, and no file is
left under its prefix. Only when the check passes does the organization's own row go, and with it,
when no other organization is left on the server, the server's sign-ins in progress and its jobs.
Until then the organization stays, archived and empty, so the purge can be run again to finish.
The record it returns is the proof the firm keeps, since the deployment it describes is gone.

It is refused before the incident is archived, so the close-out and the handover come first, while a
legal hold says the data must be kept, and for a handover SHA-256 no handover of this archived
incident was built with.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Final, Literal, TypeVar

from sqlalchemy import ColumnElement, Table, delete, false, func, or_, select, text
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from .. import __version__
from ..boards.models import Investigation
from ..core.models import AuditLog, Organization
from ..core.request_errors import StateError
from ..db import is_postgres, utcnow
from ..integrations.models import Job
from ..linkchart.models import Campaign
from ..models import METADATA
from ..serialize import iso
from ..storage import Storage, StorageLocked, get_storage
from .handover import HANDED_OVER
from .org_rows import ORG_COLUMN, PARENTS, SERVER_TABLES, SHARED_TABLES, delete_rows, org_tables

PURGED_BY: Final = "the bluemeld purge-org command, on the server"
NOT_ARCHIVED: Final = (
    "The incident is not archived: archive it, build the close-out package and the handover, then purge it"
)
LEGAL_HOLD: Final = "Lift the legal hold first: it says this data must be kept"
NO_SUCH_HANDOVER: Final = (
    "No handover of this archived incident was built with that SHA-256: check it against the one the "
    "customer confirmed, or build the handover again"
)
# The organization's own row, which goes last, once the check has passed.
ORGANIZATIONS: Final = "organizations"
JOBS: Final = "jobs"
# A job from before migration 0018 names its organization only in its payload, by one of these.
JOB_OWNER_KEYS: Final = ("org_id", "investigation_id", "campaign_id", "user_id")
# How many ids one query names, well within every database's limit on bound values.
IDS_PER_QUERY: Final = 500
# How many old jobs are read at a time while looking for the organization's.
JOBS_PER_READ: Final = 500
# A restorable handover's scratch database (`scripts/handover_dump.sh`): `<database>_handover_<pid>`.
SCRATCH_DATABASES: Final = text(r"SELECT datname FROM pg_database WHERE datname LIKE '%\_handover\_%' ORDER BY datname")

Verdict = Literal["passed", "failed", "interrupted"]
PASSED: Final[Verdict] = "passed"
FAILED: Final[Verdict] = "failed"
INTERRUPTED: Final[Verdict] = "interrupted"
T = TypeVar("T")


class OrgNamed(TypedDict):
    """The organization the record is about."""

    id: str
    slug: str
    name: str
    archived_at: str | None


class KeptFile(TypedDict):
    """A stored file the purge could not delete: the date its lock ends, or none when the store
    refused without a lock it can name (a missing permission, say)."""

    key: str
    locked_until: str | None


class Left(TypedDict):
    """What the check found left: rows by table, files no lock keeps, kept files, scratch databases."""

    rows: dict[str, int]
    files: list[str]
    kept_files: list[KeptFile]
    scratch_databases: list[str]


class PurgeRecord(TypedDict):
    """The record of a purge (SPEC 4.25)."""

    organization: OrgNamed
    purged_by: str
    started_at: str | None
    finished_at: str | None
    bluemeld_version: str
    handover_sha256: str | None
    rows_deleted: dict[str, int]
    files_deleted: int
    server_state_deleted: dict[str, int]
    left: Left
    check: Verdict


class PurgeInterruptedError(Exception):
    """The purge stopped part-way, after deleting files nothing brings back: `record` says what went
    (its rows rolled back), and the cause is the exception it was raised from."""

    def __init__(self, record: PurgeRecord) -> None:
        super().__init__("The purge was interrupted")
        self.record = record


@dataclass
class _Purge:
    """A purge under way: what it found before deleting, and what it has done so far."""

    org_id: str
    ids: dict[str, list[str]]
    record: PurgeRecord
    kept: list[KeptFile] = field(default_factory=list)


def check_purgeable(db: Session, org: Organization, handover_sha256: str | None) -> None:
    """Refuse a purge that must not happen yet.

    Raises:
        StateError: The incident is not archived; the organization or one of its boards is on legal
            hold; or `handover_sha256` is no handover of the incident as it is archived now.
    """
    if not org.is_archived:
        raise StateError(NOT_ARCHIVED)
    held = db.scalar(select(func.count()).where(Investigation.org_id == org.id, Investigation.legal_hold.is_(True)))
    if org.legal_hold or held:
        raise StateError(LEGAL_HOLD)
    if handover_sha256 is not None and not _handed_over(db, org, handover_sha256):
        raise StateError(NO_SUCH_HANDOVER)


def _handed_over(db: Session, org: Organization, sha256: str) -> bool:
    """Whether a handover built while the incident was archived as it is now had this SHA-256."""
    entries = db.scalars(select(AuditLog).where(AuditLog.org_id == org.id, AuditLog.action == HANDED_OVER)).all()
    archived = iso(org.archived_at)
    return any(e.detail.get("sha256") == sha256 and e.detail.get("archived_at") == archived for e in entries)


def purge(db: Session, org: Organization, *, handover_sha256: str | None) -> PurgeRecord:
    """Destroy the organization's files and rows, check that nothing is left, and return the record
    (see the module docstring). The organization's own row goes only when the check passes.

    Args:
        db: The session; the purge commits it.
        org: The organization, archived and on no legal hold.
        handover_sha256: The customer's handover archive's SHA-256, lower-case hex, if there was one.

    Raises:
        StateError: as `check_purgeable` does; nothing is deleted.
        PurgeInterruptedError: it stopped part-way, after deleting files; its rows are rolled back.
    """
    check_purgeable(db, org, handover_sha256)
    run = _Purge(org.id, _row_ids(db, org.id), _new_record(org, handover_sha256))
    try:
        _delete_files(run)
        run.record["rows_deleted"] = _delete_rows(db, run)
        db.commit()
    except Exception as exc:  # anything, once files are gone: say what went, then pass it on
        db.rollback()
        run.record["finished_at"] = iso(utcnow())
        raise PurgeInterruptedError(run.record) from exc
    left = _check(db, run)
    if _nothing_left(left):
        run.record["rows_deleted"][ORGANIZATIONS] = _delete_org(db, run.org_id)
        run.record["server_state_deleted"] = _delete_server_state(db)
        db.commit()
    run.record["left"] = left
    run.record["check"] = PASSED if _nothing_left(left) else FAILED
    run.record["finished_at"] = iso(utcnow())
    return run.record


def _new_record(org: Organization, handover_sha256: str | None) -> PurgeRecord:
    return {
        "organization": {"id": org.id, "slug": org.slug, "name": org.name, "archived_at": iso(org.archived_at)},
        "purged_by": PURGED_BY,
        "started_at": iso(utcnow()),
        "finished_at": None,
        "bluemeld_version": __version__,
        "handover_sha256": handover_sha256,
        "rows_deleted": {},
        "files_deleted": 0,
        "server_state_deleted": {},
        "left": {"rows": {}, "files": [], "kept_files": [], "scratch_databases": []},
        "check": INTERRUPTED,
    }


def _row_ids(db: Session, org_id: str) -> dict[str, list[str]]:
    """The ids of the organization's rows that other rows point at, by the column that points at
    them (`workspace_id`, `user_id`, ...), and its campaigns' (which old jobs name): what the purge
    finds old jobs by, and what the check looks for once they are gone."""
    ids = {column: [str(i) for i in db.scalars(parent(org_id)).all()] for column, parent in PARENTS.items()}
    ids["campaign_id"] = [str(i) for i in db.scalars(select(Campaign.id).where(Campaign.org_id == org_id)).all()]
    return ids


def _delete_files(run: _Purge) -> None:
    """Delete every stored object under the organization's prefix, counting them; the ones the store
    refuses to delete are kept in `run.kept`, with the date a lock lets go. Going by prefix also
    takes the files of boards the retention sweep removed while a lock kept their evidence."""
    storage = get_storage()
    for key in storage.keys(f"{run.org_id}/"):
        try:
            storage.delete(key)
        except StorageLocked:
            run.kept.append({"key": key, "locked_until": _lock_ends(storage, key)})
            continue
        run.record["files_deleted"] += 1


def _lock_ends(storage: Storage, key: str) -> str | None:
    """When the lock on a file the store refused to delete ends; none when the store won't say (a
    missing permission, say), which the record shows as a refusal without a date."""
    try:
        return iso(storage.locked_until(key))
    except OSError:
        return None


def _delete_rows(db: Session, run: _Purge) -> dict[str, int]:
    """Delete the organization's rows table by table, children first, all but its own row; then
    the old jobs that name it. The count per table."""
    counts = {t.name: delete_rows(db, t, run.org_id) for t in org_tables() if t.name != ORGANIZATIONS}
    counts[JOBS] = counts.get(JOBS, 0) + _delete_old_jobs(db, run)
    return {name: n for name, n in counts.items() if n}


def _delete_old_jobs(db: Session, run: _Purge) -> int:
    jobs = _old_jobs(db, run)
    for chunk in _chunks(jobs):
        db.execute(delete(Job).where(Job.id.in_(chunk)))
    return len(jobs)


def _old_jobs(db: Session, run: _Purge) -> list[int]:
    """The jobs with no organization (queued before migration 0018) whose payload names this one:
    its id, or one of its boards, campaigns or people."""
    owners = {key: set(run.ids.get(key, [])) for key in JOB_OWNER_KEYS}
    owners["org_id"] = {run.org_id}
    stmt = select(Job.id, Job.payload).where(Job.org_id.is_(None)).execution_options(yield_per=JOBS_PER_READ)
    return [
        job_id
        for job_id, payload in db.execute(stmt).tuples()
        if isinstance(payload, dict) and any(payload.get(key) in values for key, values in owners.items())
    ]


def _delete_org(db: Session, org_id: str) -> int:
    result = db.execute(delete(Organization).where(Organization.id == org_id))
    return int(result.rowcount)  # type: ignore[attr-defined]  # a DELETE's result is a CursorResult


def _delete_server_state(db: Session) -> dict[str, int]:
    """With no organization left on the server, its sign-ins in progress and its unclaimed jobs go
    too: nothing else would ever use them. Another organization's server keeps them."""
    if db.scalar(select(func.count()).select_from(Organization)):
        return {}
    counts: dict[str, int] = {}
    for name in sorted(SERVER_TABLES | {JOBS}):
        result = db.execute(delete(METADATA.tables[name]))
        counts[name] = int(result.rowcount)  # type: ignore[attr-defined]  # a DELETE's result is a CursorResult
    return {name: n for name, n in counts.items() if n}


def _nothing_left(left: Left) -> bool:
    return not (left["rows"] or left["files"] or left["kept_files"] or left["scratch_databases"])


def _check(db: Session, run: _Purge) -> Left:
    """What is left of the organization, its own row apart (it goes once nothing else is left)."""
    rows: dict[str, int] = {}
    for table in METADATA.tables.values():
        if table.name in SHARED_TABLES or table.name == ORGANIZATIONS:
            continue
        n = _rows_left(db, table, run)
        if n:
            rows[table.name] = n
    kept_keys = {f["key"] for f in run.kept}
    files = [k for k in get_storage().keys(f"{run.org_id}/") if k not in kept_keys]
    scratch = [str(name) for name in db.scalars(SCRATCH_DATABASES).all()] if is_postgres(db) else []
    return {"rows": rows, "files": files, "kept_files": run.kept, "scratch_databases": scratch}


def _rows_left(db: Session, table: Table, run: _Purge) -> int:
    """How many of the table's rows still hold the organization's id, or the id of one of its rows
    from before the purge, in a column that ties rows to it (its `org_id`, or a parent's id column);
    each row once. Old jobs that name it in their payload count too."""
    ties: list[ColumnElement[bool]] = []
    if ORG_COLUMN in table.c:
        ties.append(table.c[ORG_COLUMN] == run.org_id)
    for column, values in run.ids.items():
        if column in table.c:
            ties += [table.c[column].in_(chunk) for chunk in _chunks(values)]
    found = int(db.scalar(select(func.count()).select_from(table).where(or_(false(), *ties))) or 0) if ties else 0
    return found + (len(_old_jobs(db, run)) if table.name == JOBS else 0)


def _chunks(values: Sequence[T]) -> Iterable[Sequence[T]]:
    for start in range(0, len(values), IDS_PER_QUERY):
        yield values[start : start + IDS_PER_QUERY]
