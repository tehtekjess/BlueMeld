"""Management's decisions on versions: accept, return, and the later request for an update on an
accepted report."""

from __future__ import annotations

from collections.abc import Sequence
from http import HTTPStatus

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ...core.audit import audit
from ...core.locks import lock_and_reload
from ...core.models import Organization, Role
from ...core.principal import Principal
from ...db import utcnow
from ...integrations.outbox import emit
from ...serialize import iso
from ...ttp.assemble import key_for
from ...ttp.models import TTPReport, TTPStatus
from ..models import ReviewDecision, Version, VersionState
from ..stages import stage_label
from .decisions import ReturnNote, return_ttp
from .flow import (
    clean_questions,
    close_review,
    current_review,
    current_stage,
    management_stage,
    notify,
    origin_card,
    publish_version,
    require_feedback,
    ttp_payload,
)
from .versions import mark_accepted


def _locked_report(db: Session, ver: Version) -> TTPReport:
    """The version's report, held for this decision (see `flow.lock_report`), with the report and
    the version as they are now: another decision on them may have been committed meanwhile."""
    t = db.get_one(TTPReport, ver.ttp_report_id)
    lock_and_reload(db, t)
    db.refresh(ver)  # decisions on a version hold its report first
    return t


def _awaiting_decision(ver: Version, t: TTPReport) -> bool:
    return ver.state == VersionState.PENDING and t.status == TTPStatus.WITH_MANAGEMENT


def management_accept(db: Session, p: Principal, org: Organization, ver: Version) -> None:
    """Management accepts the version it is deciding on.

    Raises:
        HTTPException: 409 when the version is not the pending one with Management.
    """
    t = _locked_report(db, ver)
    if not _awaiting_decision(ver, t) or t.current_version_id != ver.id:
        raise HTTPException(HTTPStatus.CONFLICT, "This version is not awaiting a decision")
    # the review closes while the report is still in the stage (accepting takes it out)
    close_review(current_review(db, t), p, ReviewDecision.ACCEPT)
    mark_accepted(db, p, org, t, version=ver)


def management_return(
    db: Session, p: Principal, org: Organization, ver: Version, *, feedback: str, questions: Sequence[str]
) -> None:
    """Management returns the pending version: the version records why, and the report goes
    back to the team as a stage return does.

    Raises:
        HTTPException: 409 when the version is not awaiting a decision; 422 with neither
            feedback nor a question.
    """
    t = _locked_report(db, ver)
    if not _awaiting_decision(ver, t):
        raise HTTPException(HTTPStatus.CONFLICT, "This version is not awaiting a decision")
    stage = current_stage(db, t)
    ver.state = VersionState.RETURNED
    ver.returned_at = utcnow()
    ver.returned_by = p.id
    ver.return_feedback = feedback
    ver.return_questions = list(questions)
    return_ttp(db, p, org, t, note=ReturnNote(feedback, questions, version=ver), stage=stage)
    payload = {"ttp_report": ttp_payload(db, t), "version": {"id": ver.id, "number": ver.number}}
    emit(db, org.id, "version.returned", payload, workspace_id=t.workspace_id)
    publish_version(db, ver)


def request_update(
    db: Session, p: Principal, org: Organization, t: TTPReport, *, feedback: str, questions: Sequence[str]
) -> None:
    """Management returns an accepted report later for more information.

    Raises:
        HTTPException: 409 when the report is not accepted; 422 with neither feedback nor a question.
    """
    lock_and_reload(db, t)
    if t.status != TTPStatus.ACCEPTED:
        raise HTTPException(HTTPStatus.CONFLICT, "Only an accepted report can be returned for an update")
    ver = db.get(Version, t.current_version_id) if t.current_version_id else None
    mgmt = management_stage(db, t.org_id)
    cleaned = clean_questions(questions)
    require_feedback(feedback, cleaned, "A request for more information needs feedback or a question")
    if ver:
        _record_request(ver, p, feedback, cleaned)
    label = stage_label(org, mgmt) if mgmt else org.labels()["management"]
    t.status = TTPStatus.RETURNED
    t.returned_feedback = {
        "stage_label": label,
        "stage_key": Role.MANAGEMENT,
        "feedback": feedback or "",
        "questions": cleaned,
        "at": iso(utcnow()),
        "version": ver.number if ver else None,
        "after_accept": True,
    }
    origin_card(
        db,
        p,
        t,
        body=f"{label} requested more information on {key_for(db, t)}." + (f"\n\n{feedback}" if feedback else ""),
        meta={"type": "returned", "stage_label": label, "questions": cleaned},
        reopen_closed=True,
    )
    payload = {
        "ttp_report": ttp_payload(db, t),
        "stage": {"key": Role.MANAGEMENT, "label": label},
        "after_accept": True,
    }
    emit(db, org.id, "ttp_report.returned", payload, workspace_id=t.workspace_id)
    audit(db, p, "ttp_report.update_requested", target_type="ttp_report", target_id=t.id)
    publish_version(db, ver)
    notify(db, t, "status")


def _record_request(ver: Version, p: Principal, feedback: str, questions: list[str]) -> None:
    ver.returned_at = utcnow()
    ver.returned_by = p.id
    ver.return_feedback = feedback
    ver.return_questions = questions
