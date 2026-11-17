"""A TTP report's life outside the stage decisions: the team withdraws a duplicate (recalling its
accepted version), a lead reopens an accepted or withdrawn report, and the Intel lead recalls a
version for correction."""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core.audit import audit
from ...core.locks import lock_and_reload
from ...core.models import Organization, Role
from ...core.principal import Principal
from ...db import utcnow
from ...integrations.outbox import emit
from ...serialize import iso
from ...ttp.assemble import key_for
from ...ttp.models import UNDER_REVIEW, TTPReport, TTPStatus
from ..models import ReviewDecision, Version, VersionState
from .flow import close_review, current_review, notify, origin_card, publish_version, ttp_payload

REOPENABLE: Final[frozenset[str]] = frozenset({TTPStatus.ACCEPTED, TTPStatus.WITHDRAWN})
RECALLABLE: Final[frozenset[str]] = frozenset({VersionState.PENDING, VersionState.ACCEPTED})
# Report statuses in which a recalled version is the one Management has or accepted.
WITH_A_VERSION: Final[frozenset[str]] = frozenset({TTPStatus.WITH_MANAGEMENT, TTPStatus.ACCEPTED})


def withdraw(db: Session, p: Principal, t: TTPReport, reason: str) -> None:
    """Retire a report that is not under review, for example a duplicate.

    When the report's current version is accepted (the report is accepted, came back for an
    update, or was reopened), that version is recalled with the withdrawal's reason, with a
    recall's side effects: the version is `recalled`, the report falls back to its last other
    accepted version, and Management is told.

    Raises:
        HTTPException: 409 when it is under review or already withdrawn; 422 without a reason.
    """
    lock_and_reload(db, t)  # see flow.lock_report: decisions on a report happen one at a time
    if t.status in UNDER_REVIEW or t.status == TTPStatus.WITHDRAWN:
        raise HTTPException(HTTPStatus.CONFLICT, "Only a report that is not under review can be withdrawn")
    if not reason.strip():
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Say why (for example: duplicate of another report)")
    accepted = _accepted_current(db, t)
    t.status = TTPStatus.WITHDRAWN
    t.withdrawn_reason = reason.strip()
    emit(
        db,
        t.org_id,
        "ttp_report.withdrawn",
        {"ttp_report": ttp_payload(db, t), "reason": reason},
        workspace_id=t.workspace_id,
    )
    audit(db, p, "ttp_report.withdrawn", target_type="ttp_report", target_id=t.id, reason=reason)
    if accepted is not None:
        _take_back(db, t, accepted, reason=t.withdrawn_reason)
        _announce_recall(db, p, t, accepted)
    notify(db, t, "status")


def _accepted_current(db: Session, t: TTPReport) -> Version | None:
    """The report's current version, as it is now, when it is accepted."""
    ver = db.get(Version, t.current_version_id) if t.current_version_id else None
    if ver is None:
        return None
    db.refresh(ver)  # decisions on a version hold its report first, as the caller does
    return ver if ver.state == VersionState.ACCEPTED else None


def reopen(db: Session, p: Principal, t: TTPReport) -> None:
    """A lead reopens an accepted report to update it; the next forward is the next version.

    Raises:
        HTTPException: 409 unless the report is accepted or withdrawn.
    """
    lock_and_reload(db, t)
    if t.status not in REOPENABLE:
        raise HTTPException(HTTPStatus.CONFLICT, "Only an accepted or withdrawn report can be reopened")
    was = t.status
    t.status = TTPStatus.DRAFT
    t.withdrawn_reason = None
    audit(db, p, "ttp_report.reopened", target_type="ttp_report", target_id=t.id, was=was)
    notify(db, t, "status")


def recall(db: Session, p: Principal, org: Organization, ver: Version, *, reason: str) -> None:
    """The Intel lead recalls a version that needs correction; Management is told why.

    When the version is the report's current one, the report points at its last other accepted
    version (or none), whatever its status; when Management has it (or accepted it), the report
    also goes back to the team.

    Raises:
        HTTPException: 422 without a reason; 409 unless the version is pending or accepted.
    """
    if not reason.strip():
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "A recall needs a reason")
    t = db.get_one(TTPReport, ver.ttp_report_id)
    lock_and_reload(db, t)
    db.refresh(ver)  # decisions on a version hold its report first
    if ver.state not in RECALLABLE:
        raise HTTPException(HTTPStatus.CONFLICT, "Only a pending or accepted version can be recalled")
    was_current = t.current_version_id == ver.id
    _take_back(db, t, ver, reason=reason)
    if was_current and t.status in WITH_A_VERSION:
        _return_recalled(db, p, org, t, version=ver)
    _announce_recall(db, p, t, ver)
    notify(db, t, "status")


def _take_back(db: Session, t: TTPReport, ver: Version, *, reason: str) -> None:
    """Mark the version recalled with `reason`; when it was the report's current one, the report
    falls back to its last other accepted version (or none)."""
    ver.state = VersionState.RECALLED
    ver.recalled_at = utcnow()
    ver.recall_reason = reason
    if t.current_version_id == ver.id:
        t.current_version_id = _last_other_accepted(db, t, ver)


def _announce_recall(db: Session, p: Principal, t: TTPReport, ver: Version) -> None:
    """Tell the outbox, the audit log and Management that the version was recalled."""
    reason = ver.recall_reason or ""
    payload = {"ttp_report": ttp_payload(db, t), "version": {"id": ver.id, "number": ver.number}, "reason": reason}
    emit(db, t.org_id, "version.recalled", payload, workspace_id=t.workspace_id)
    audit(db, p, "version.recalled", target_type="version", target_id=ver.id, reason=reason)
    publish_version(db, ver)


def _last_other_accepted(db: Session, t: TTPReport, recalled: Version) -> str | None:
    """The id of the report's newest accepted version other than `recalled`, if any."""
    return db.scalar(
        select(Version.id)
        .where(Version.ttp_report_id == t.id, Version.state == VersionState.ACCEPTED, Version.id != recalled.id)
        .order_by(Version.number.desc())
    )


def _return_recalled(db: Session, p: Principal, org: Organization, t: TTPReport, *, version: Version) -> None:
    reason = version.recall_reason or ""
    close_review(current_review(db, t), p, ReviewDecision.RECALL, feedback=reason)
    t.status = TTPStatus.RETURNED
    t.current_stage_id = None
    label = org.labels()["intel_cell"]
    t.returned_feedback = {
        "stage_label": label,
        "stage_key": Role.INTEL,
        "feedback": reason,
        "questions": [],
        "at": iso(utcnow()),
        "version": version.number,
        "recall": True,
    }
    origin_card(
        db,
        p,
        t,
        body=f"{key_for(db, t)} v{version.number} was recalled by {label} for correction.\n\n{reason}",
        meta={"type": "returned", "stage_label": label, "questions": []},
        reopen_closed=True,
    )
