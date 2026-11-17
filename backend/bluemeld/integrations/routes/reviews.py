"""External pipeline stages: a stage's service account reads its review and decides it."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...core.models import ApiScope, Organization
from ...core.principal import Principal, current_principal, org_of
from ...core.scoping import not_found, require, require_scope
from ...db import get_db
from ...reports import pipeline
from ...reports.models import PipelineStage, Review, ReviewDecision, StageKind
from ...serialize import iso
from ...ttp.models import TTPReport

router = APIRouter(prefix="/v1", tags=["integrations"])


class DecisionIn(BaseModel):
    """An external stage's decision on the TTP report in front of it."""

    decision: str  # return | hold | forward | accept
    feedback: str = ""
    questions: list[str] = []


def _open_review(db: Session, p: Principal, review_id: str) -> tuple[PipelineStage, TTPReport]:
    """The caller's undecided review: its external stage and the TTP report waiting there."""
    rev = db.get(Review, review_id)
    if not rev:
        raise not_found("The review was not found")
    stage = db.get(PipelineStage, rev.stage_id)
    t = db.get(TTPReport, rev.ttp_report_id)
    if not stage or not t or stage.org_id != p.org_id:
        raise not_found("The review was not found")
    if stage.kind != StageKind.EXTERNAL or stage.service_client_id != p.id:
        raise not_found("The review was not found")
    if rev.decided_at or t.current_stage_id != stage.id:
        raise HTTPException(409, "This review is already decided")
    return stage, t


def _decide(
    db: Session, p: Principal, org: Organization, t: TTPReport, *, stage: PipelineStage, body: DecisionIn
) -> None:
    if body.decision == ReviewDecision.RETURN:
        pipeline.return_ttp(db, p, org, t, note=pipeline.ReturnNote(body.feedback, body.questions), stage=stage)
    elif body.decision == ReviewDecision.HOLD:
        pipeline.hold(db, p, t, note=body.feedback, held=True)
    elif body.decision == ReviewDecision.FORWARD:
        pipeline.forward(db, p, org, t)
    elif body.decision == ReviewDecision.ACCEPT:
        pipeline.accept_last_stage(db, p, org, t)
    else:
        raise HTTPException(422, "The decision must be return, hold, forward or accept")


@router.post("/reviews/{review_id}/decision")
def external_decision(
    review_id: str, body: DecisionIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool | str]:
    """Decide a review as the external stage's service account: return it to the team, hold it,
    forward it to the next stage, or accept it (the last stage)."""
    require(p.is_client, "External stages decide through a service account")
    require_scope(p, ApiScope.REPORTS_REVIEW)
    stage, t = _open_review(db, p, review_id)
    _decide(db, p, org_of(db, p), t, stage=stage, body=body)
    db.commit()
    return {"ok": True, "status": t.status}


@router.get("/reviews/{review_id}")
def external_review(
    review_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, str | None]:
    """A review addressed to the caller's stage: which TTP report, when it arrived, and the decision."""
    require(p.is_client, "Only a service account can do this")
    rev = db.get(Review, review_id)
    stage = db.get(PipelineStage, rev.stage_id) if rev else None
    if not rev or not stage or stage.org_id != p.org_id or stage.service_client_id != p.id:
        raise not_found("The review was not found")
    return {
        "id": rev.id,
        "ttp_report_id": rev.ttp_report_id,
        "stage": stage.key,
        "entered_at": iso(rev.entered_at),
        "decided_at": iso(rev.decided_at),
        "decision": rev.decision,
    }
