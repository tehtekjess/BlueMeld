"""Stage decisions on a TTP report under review: claim, return to the team, hold, forward to the
next stage, and the last stage's acceptance."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from http import HTTPStatus

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ...core.audit import audit
from ...core.locks import lock_and_reload
from ...core.models import ApiScope, Organization, Role
from ...core.principal import Principal
from ...db import utcnow
from ...integrations.outbox import emit
from ...serialize import iso
from ...ttp.assemble import key_for
from ...ttp.models import TTPReport, TTPStatus
from ..models import PipelineStage, ReviewDecision, Version, VersionState
from ..stages import stage_label
from .flow import (
    clean_questions,
    close_review,
    current_review,
    current_stage,
    enter_stage,
    lock_report,
    next_stage,
    notify,
    origin_card,
    require_feedback,
    ttp_payload,
)
from .versions import create_version, mark_accepted


@dataclass(frozen=True)
class ReturnNote:
    """What a return says to the team: feedback and questions, and the version it was decided on."""

    feedback: str
    questions: Sequence[str] = ()
    version: Version | None = None


def claim(db: Session, p: Principal, t: TTPReport) -> None:
    """An Intel analyst picks a submitted report up: submitted -> intel_review, audited. A report
    in any other state is left as it is, and nothing is recorded."""
    lock_and_reload(db, t)  # two analysts claiming at once: the second finds it claimed
    if t.status == TTPStatus.SUBMITTED:
        t.status = TTPStatus.INTEL_REVIEW
        rev = current_review(db, t)
        if rev:
            rev.claimed_by = p.id
        audit(db, p, "ttp_report.claimed", target_type="ttp_report", target_id=t.id)
        notify(db, t, "status")


def return_ttp(
    db: Session,
    p: Principal,
    org: Organization,
    t: TTPReport,
    *,
    note: ReturnNote,
    stage: PipelineStage | None = None,
) -> None:
    """A stage returns the report to the team for edits.

    The origin investigation gets a card (and reopens if it was closed), and the outbox records it.

    Args:
        db: The request's session; the caller commits.
        p: Who decides.
        org: The report's organization (for the stage's label).
        t: The report.
        note: What the return says; `note.version` is the version Management returned, if any.
        stage: The stage that returns it; the report's current stage when omitted.

    Raises:
        HTTPException: 409 when the report is not in the pipeline, or another decision moved it
            on meanwhile; 422 with neither feedback nor a question.
    """
    lock_report(db, t)
    stage = stage or current_stage(db, t)
    label = stage_label(org, stage)
    feedback = note.feedback
    questions = clean_questions(note.questions)
    require_feedback(feedback, questions, "A return needs feedback or at least one question")
    close_review(current_review(db, t), p, ReviewDecision.RETURN, feedback=feedback, questions=questions)
    t.status = TTPStatus.RETURNED
    t.current_stage_id = None
    t.held = False
    t.returned_feedback = {
        "stage_label": label,
        "stage_key": stage.key,
        "feedback": feedback or "",
        "questions": questions,
        "at": iso(utcnow()),
        "version": note.version.number if note.version else None,
    }
    origin_card(
        db,
        p,
        t,
        body=f"{key_for(db, t)} returned by {label}." + (f"\n\n{feedback}" if feedback else ""),
        meta={"type": "returned", "stage_label": label, "questions": questions},
        reopen_closed=True,
    )
    payload = {
        "ttp_report": ttp_payload(db, t),
        "stage": {"key": stage.key, "label": label},
        "questions": len(questions),
    }
    emit(db, org.id, "ttp_report.returned", payload, workspace_id=t.workspace_id)
    audit(db, p, "ttp_report.returned", target_type="ttp_report", target_id=t.id, stage=stage.key)
    notify(db, t, "status")


def hold(db: Session, p: Principal, t: TTPReport, *, note: str = "", held: bool = True) -> None:
    """Hold the report in its stage (or release it with `held=False`), with an optional note.

    Holding a report that was not held tells the team with a card on the origin board (not the
    note, which stays the stage's own); releasing it posts nothing.

    Raises:
        HTTPException: 409 when the report is not in the pipeline, or another decision moved it
            on meanwhile.
    """
    lock_report(db, t)
    stage = current_stage(db, t)
    newly_held = held and not t.held
    t.held = held
    rev = current_review(db, t)
    if rev:
        rev.held = held
        if note:
            rev.feedback = note
    if newly_held:
        label = stage_label(db.get_one(Organization, t.org_id), stage)
        body = f"{key_for(db, t)} is on hold with {label}; it stays under review."
        origin_card(db, p, t, body=body, meta={"type": "status", "status": "held"})
    audit(
        db, p, "ttp_report.held" if held else "ttp_report.unheld", target_type="ttp_report", target_id=t.id, note=note
    )
    notify(db, t, "status")


def forward(db: Session, p: Principal, org: Organization, t: TTPReport) -> Version | None:
    """Forward to the next stage. Into Management this creates a version (Intel lead only).

    Returns:
        The version a forward into Management (or the last stage's acceptance) created, else None.

    Raises:
        HTTPException: 409 from Management, when the version check blocks, or when another
            decision moved the report on meanwhile; 403 when someone other than the Intel lead
            (or an external stage's client) forwards into Management.
    """
    lock_report(db, t)
    cur = current_stage(db, t)
    if cur.owner_role == Role.MANAGEMENT:
        raise HTTPException(HTTPStatus.CONFLICT, "Management accepts or returns; it does not forward")
    nxt = next_stage(db, t)
    if nxt is None:
        return accept_last_stage(db, p, org, t)
    if nxt.owner_role == Role.MANAGEMENT:
        return _forward_to_management(db, p, org, t, stage=nxt)
    close_review(current_review(db, t), p, ReviewDecision.FORWARD)
    enter_stage(db, org, t, nxt)
    audit(db, p, "ttp_report.forwarded", target_type="ttp_report", target_id=t.id, to=nxt.key)
    return None


def _forward_to_management(
    db: Session, p: Principal, org: Organization, t: TTPReport, *, stage: PipelineStage
) -> Version:
    if not p.is_intel_lead and not (p.is_client and p.has_scope(ApiScope.REPORTS_REVIEW)):
        raise HTTPException(HTTPStatus.FORBIDDEN, "Only the Intel lead forwards to Management")
    # An external stage forwarding into Management cannot edit the version; it goes with
    # the Intel lead's draft (or defaults) rather than blocking on the version check.
    ver = create_version(db, p, org, t, run_check=not p.is_client)
    close_review(current_review(db, t), p, ReviewDecision.FORWARD)
    enter_stage(db, org, t, stage, version_id=ver.id)
    audit(db, p, "ttp_report.forwarded", target_type="ttp_report", target_id=t.id, to=stage.key, version=ver.number)
    return ver


def accept_last_stage(db: Session, p: Principal, org: Organization, t: TTPReport) -> Version:
    """The last stage accepts. With no Management stage (e.g. [intel, judging]) this also
    snapshots a version so there is an immutable record of what was accepted.

    Raises:
        HTTPException: 409 when the report is not in the pipeline or not in its last stage, or
            another decision moved it on meanwhile.
    """
    lock_report(db, t)
    cur = current_stage(db, t)
    if next_stage(db, t) is not None:
        raise HTTPException(HTTPStatus.CONFLICT, "Only the last stage accepts")
    ver = (
        db.get(Version, t.current_version_id) if (cur.owner_role == Role.MANAGEMENT and t.current_version_id) else None
    )
    if ver is None or ver.state != VersionState.PENDING:
        ver = create_version(db, p, org, t, run_check=False)
    # the review closes while the report is still in the stage (accepting takes it out)
    close_review(current_review(db, t), p, ReviewDecision.ACCEPT)
    mark_accepted(db, p, org, t, version=ver)
    return ver
