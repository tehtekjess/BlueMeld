"""Moving a TTP report through the organization's pipeline stages: the stages themselves, entering
and leaving a stage, and what each move tells the origin board, the outbox and the live topics.

Every use case of the pipeline (`submission`, `decisions`, `versions`, `management`, `lifecycle`,
`reattribution`) builds on these steps.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from http import HTTPStatus
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic (FastAPI response models) accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict

from ...boards.cards import post_system_record
from ...boards.models import AuthorRole, CardKind, Investigation, InvestigationStatus
from ...boards.service import post_card, touch
from ...core.locks import lock_and_reload
from ...core.models import Organization, Role
from ...core.principal import Principal
from ...db import utcnow
from ...integrations.outbox import emit
from ...realtime import publish
from ...ttp.assemble import key_for
from ...ttp.models import TTPReport
from ..models import PipelineStage, Review, StageKind, Version
from ..stages import stage_label, status_for_stage


class TTPPayload(TypedDict):
    """A TTP report as outbox events carry it."""

    id: str
    key: str
    number: int
    attack_id: str | None
    title: str
    workspace_id: str
    investigation_id: str
    status: str


# The answer to a decision on a report that another decision moved on while this one was checked.
DECIDED_MEANWHILE: Final = "Someone else decided on this report at the same moment; reload it to see where it is now"

# Every organization starts with the Intel cell, then Management.
DEFAULT_PIPELINE: Final = (
    {"key": Role.INTEL, "kind": StageKind.INTERNAL, "owner_role": Role.INTEL},
    {"key": Role.MANAGEMENT, "kind": StageKind.INTERNAL, "owner_role": Role.MANAGEMENT},
)


def stages(db: Session, org_id: str) -> list[PipelineStage]:
    """The organization's stages in pipeline order (not the retired ones)."""
    return list(
        db.scalars(
            select(PipelineStage)
            .where(PipelineStage.org_id == org_id, PipelineStage.retired.is_(False))
            .order_by(PipelineStage.position, PipelineStage.id)
        ).all()
    )


def ensure_default_pipeline(db: Session, org: Organization) -> list[PipelineStage]:
    """The organization's stages, creating the default pipeline (flushed, not committed) if it has none."""
    existing = stages(db, org.id)
    if existing:
        return existing
    for i, s in enumerate(DEFAULT_PIPELINE):
        db.add(
            PipelineStage(
                org_id=org.id,
                position=i,
                key=s["key"],
                label="",  # follow the organization's labels
                kind=s["kind"],
                owner_role=s["owner_role"],
                may_approve_actions=s["key"] == Role.MANAGEMENT,
            )
        )
    db.flush()
    return stages(db, org.id)


def management_stage(db: Session, org_id: str) -> PipelineStage | None:
    """The organization's Management stage, if its pipeline has one."""
    return next((s for s in stages(db, org_id) if s.owner_role == Role.MANAGEMENT), None)


def ttp_payload(db: Session, t: TTPReport) -> TTPPayload:
    """The report as an outbox event carries it."""
    return {
        "id": t.id,
        "key": key_for(db, t),
        "number": t.number,
        "attack_id": t.attack_id,
        "title": t.title,
        "workspace_id": t.workspace_id,
        "investigation_id": t.investigation_id,
        "status": t.status,
    }


def notify(db: Session, t: TTPReport, what: str = "ttp") -> None:
    """Board, workspace, and queue topics; Management only hears about versions."""
    inv = db.get(Investigation, t.investigation_id)
    if inv:
        touch(db, inv, what, ttp_report_id=t.id)
    publish(db, "intel", "queue", ttp_report_id=t.id)


def publish_version(db: Session, ver: Version | None) -> None:
    """Tell Management's version topic that a version changed (sent when `db` commits)."""
    publish(db, "mgmt", "versions", version_id=ver.id if ver else None, tlp=ver.tlp if ver else None)


def lock_report(db: Session, t: TTPReport) -> None:
    """Hold the report for this request's decision, so decisions on one report happen one at a
    time, and refuse when another decision moved it on after this request read it (and checked,
    for example, that it is with the Intel cell).

    The report is reloaded (`locks.lock_and_reload`).

    Raises:
        HTTPException: 409 when the report's status, stage or version changed since it was read.
    """
    db.flush()  # this request's own changes count as read
    seen = (t.status, t.current_stage_id, t.current_version_id)
    lock_and_reload(db, t)
    if (t.status, t.current_stage_id, t.current_version_id) != seen:
        raise HTTPException(HTTPStatus.CONFLICT, DECIDED_MEANWHILE)


def current_review(db: Session, t: TTPReport) -> Review | None:
    """The open review of the report's current stage, if it is in one."""
    if not t.current_stage_id:
        return None
    return db.scalar(
        select(Review)
        .where(Review.ttp_report_id == t.id, Review.stage_id == t.current_stage_id, Review.decided_at.is_(None))
        .order_by(Review.entered_at.desc())
    )


def current_stage(db: Session, t: TTPReport) -> PipelineStage:
    """The stage the report is in.

    Raises:
        HTTPException: 409 when the report is not in the pipeline.
    """
    st = db.get(PipelineStage, t.current_stage_id) if t.current_stage_id else None
    if st is None:
        raise HTTPException(HTTPStatus.CONFLICT, "The report is not in the pipeline")
    return st


def next_stage(db: Session, t: TTPReport) -> PipelineStage | None:
    """The stage after the report's current one (the first stage when it is in none); None after the last."""
    all_stages = stages(db, t.org_id)
    cur = next((s for s in all_stages if s.id == t.current_stage_id), None)
    if cur is None:
        return all_stages[0] if all_stages else None
    later = [s for s in all_stages if s.position > cur.position]
    return later[0] if later else None


def enter_stage(
    db: Session, org: Organization, t: TTPReport, stage: PipelineStage, *, version_id: str | None = None
) -> Review:
    """Put the report in `stage` with a new open review, and announce it.

    Args:
        db: The request's session; flushed here, committed by the caller.
        org: The report's organization (for the stage's label).
        t: The report; its status follows the stage (`stages.status_for_stage`).
        stage: The stage it enters.
        version_id: The version the stage decides on, when it enters Management.
    """
    t.current_stage_id = stage.id
    t.status = status_for_stage(stage)
    t.held = False
    rev = Review(ttp_report_id=t.id, stage_id=stage.id, version_id=version_id)
    db.add(rev)
    db.flush()
    payload = {
        "ttp_report": ttp_payload(db, t),
        "stage": {"key": stage.key, "label": stage_label(org, stage), "kind": stage.kind},
        "review_id": rev.id,
    }
    emit(db, org.id, "ttp_report.stage_changed", payload, workspace_id=t.workspace_id)
    if stage.owner_role == Role.MANAGEMENT and version_id:
        ver = db.get(Version, version_id)
        publish(db, "mgmt", "versions", version_id=version_id, tlp=ver.tlp if ver else None)
    notify(db, t, "status")
    return rev


def close_review(
    rev: Review | None,
    p: Principal,
    decision: str,
    *,
    feedback: str | None = None,
    questions: Sequence[str] | None = None,
) -> None:
    """Record the stage's decision on its open review; nothing when there is no review."""
    if rev is None:
        return
    rev.decided_at = utcnow()
    rev.decision = decision
    rev.decided_by = p.id
    rev.feedback = feedback
    rev.questions = list(questions or [])


def origin_card(
    db: Session, p: Principal, t: TTPReport, *, body: str, meta: Mapping[str, Any], reopen_closed: bool = False
) -> None:
    """Post a system card about the report on its origin investigation.

    A merged origin gets nothing. A closed one gets nothing either, unless `reopen_closed`: then
    it reopens first (a returned report goes back to an open board).
    """
    inv = db.get(Investigation, t.investigation_id)
    if inv is None or inv.status == InvestigationStatus.MERGED:
        return
    if inv.status == InvestigationStatus.CLOSED:
        if not reopen_closed:
            return
        inv.status = InvestigationStatus.OPEN
        inv.closed_at = None
    card = post_card(
        db, p, inv, kind=CardKind.SYSTEM, role=AuthorRole.SYSTEM, body=body, meta={**meta, "ttp_report_id": t.id}
    )
    card.ttp_report_id = t.id


def origin_record(db: Session, p: Principal, t: TTPReport, *, body: str, meta: Mapping[str, Any]) -> None:
    """Record, as a system card on the report's origin board, a change made to that board's own
    content from outside it: a closed board records it too (it stays closed); a merged one gets
    nothing."""
    inv = db.get(Investigation, t.investigation_id)
    if inv is None or inv.status == InvestigationStatus.MERGED:
        return
    card = post_system_record(db, p, inv, body=body, meta={**meta, "ttp_report_id": t.id})
    card.ttp_report_id = t.id


def clean_questions(questions: Sequence[str] | None) -> list[str]:
    """The questions with surrounding space trimmed and empty ones dropped."""
    return [q.strip() for q in (questions or []) if q and q.strip()]


def require_feedback(feedback: str | None, questions: Sequence[str], message: str) -> None:
    """Refuse a return that says nothing: it needs feedback or at least one question.

    Raises:
        HTTPException: 422 with `message`.
    """
    if not (feedback or "").strip() and not questions:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, message)
