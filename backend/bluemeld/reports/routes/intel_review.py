"""The Intel cell's review of a TTP report: claim it, re-attribute reports, return, hold or forward
it, edit the Intel zone, and comment."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any, Final

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

# pydantic (FastAPI response models) accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict

from ...boards.models import CardKind
from ...boards.views import card_out
from ...core.audit import audit
from ...core.models import AccessMode
from ...core.principal import Principal, current_principal, org_of
from ...core.scoping import get_ttp_report, require
from ...db import get_db
from ...serialize import CardOut, ser_version
from ...ttp import actors
from ...ttp import service as ttp_service
from ...ttp.models import ATTRIBUTION, Attribution
from .. import pipeline
from .common import ReturnIn, intel_ttp_out, require_with_intel

router = APIRouter()

MAX_REATTRIBUTED_REPORTS: Final = 200
MAX_RATIONALE_CHARS: Final = 4000


@router.post("/intel/ttp-reports/{ttp_id}/claim")
def intel_claim(
    ttp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """An Intel analyst picks a submitted report up (submitted -> intel_review); a no-op otherwise."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.INTEL)
    pipeline.claim(db, p, t)
    db.commit()
    return intel_ttp_out(db, t)


class ReattributeIn(BaseModel):
    """Reports to move to one threat actor, with the attribution's confidence and the reason."""

    ttp_report_ids: list[str]
    threat_actor_id: str
    attribution_confidence: str = Attribution.SUSPECTED
    rationale: str


class ReattributeOut(TypedDict):
    """The actor the reports moved to, and what happened to each report."""

    threat_actor: dict[str, Any]
    results: list[pipeline.ReattributeResult]


def _reattribution(body: ReattributeIn) -> tuple[list[str], str]:
    """The distinct report ids and the trimmed rationale, checked."""
    ids = list(dict.fromkeys(body.ttp_report_ids))
    if not ids or len(ids) > MAX_REATTRIBUTED_REPORTS:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Pick between 1 and 200 reports")
    rationale = body.rationale.strip()
    if not rationale:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Say why these reports belong to that actor")
    if body.attribution_confidence not in ATTRIBUTION:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, f"The attribution confidence must be one of {', '.join(ATTRIBUTION)}"
        )
    return ids, rationale


@router.post("/intel/ttp-reports/reattribute")
def intel_reattribute(
    body: ReattributeIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> ReattributeOut:
    """Move one or more TTP reports to another threat actor (see pipeline.reattribute). Each
    report gets its own outcome: updated in place, a new version for Management, or skipped
    with a reason."""
    require(p.is_intel, "The Intel cell re-attributes reports")
    ids, rationale = _reattribution(body)
    actor = actors.get_actor(db, p, body.threat_actor_id)  # follows merges to the survivor
    ttp_service.require_catalog_actor(actor)  # the same rule and message as the Intel zone's Final actor
    org = org_of(db, p)
    ttps = [get_ttp_report(db, p, i, AccessMode.INTEL) for i in ids]
    move = pipeline.Reattribution(actor, body.attribution_confidence, rationale[:MAX_RATIONALE_CHARS])
    results = [pipeline.reattribute(db, p, org, t, to=move) for t in ttps]
    db.commit()
    return {"threat_actor": actors.ser(actor), "results": results}


@router.post("/intel/ttp-reports/{ttp_id}/return")
def intel_return(
    ttp_id: str, body: ReturnIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Return a report the Intel cell has to the team, with feedback or questions."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.INTEL)
    require_with_intel(db, p, t)
    pipeline.return_ttp(db, p, org_of(db, p), t, note=pipeline.ReturnNote(body.feedback, body.questions))
    db.commit()
    return intel_ttp_out(db, t)


class HoldIn(BaseModel):
    """Hold a report (or release it with `held: false`), with an optional note."""

    held: bool = True
    note: str = ""


@router.post("/intel/ttp-reports/{ttp_id}/hold")
def intel_hold(
    ttp_id: str, body: HoldIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Hold a report the Intel cell has, or release it."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.INTEL)
    require_with_intel(db, p, t)
    pipeline.hold(db, p, t, note=body.note, held=body.held)
    db.commit()
    return intel_ttp_out(db, t)


@router.post("/intel/ttp-reports/{ttp_id}/forward")
def intel_forward(
    ttp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, dict[str, Any] | None]:
    """Forward a report the Intel cell has to the next stage. Into Management this creates a
    version (Intel lead only); when the version check blocks, its items are kept (409) so the
    lead can fix or waive them."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.INTEL)
    require_with_intel(db, p, t)
    try:
        ver = pipeline.forward(db, p, org_of(db, p), t)
    except HTTPException as e:
        if e.status_code == HTTPStatus.CONFLICT:
            db.commit()  # keep the version-check items so the Intel lead can fix or waive them
        raise
    db.commit()
    return {"ttp_report": intel_ttp_out(db, t), "version": ser_version(ver) if ver else None}


@router.patch("/intel/ttp-reports/{ttp_id}")
def intel_patch(
    ttp_id: str,
    body: dict[str, Any] = Body(...),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """The Intel zone: final attribution, its confidence and rationale, the Fusion cell
    assessment, TLP; the Intel lead also finalizes the management text."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.INTEL)
    ttp_service.update(db, p, t, body)
    db.commit()
    return intel_ttp_out(db, t)


class CommentIn(BaseModel):
    """An Intel comment, optionally with a structured suggestion."""

    body: str = ""
    suggestion: dict[str, Any] | None = None


@router.post("/intel/ttp-reports/{ttp_id}/comments", status_code=201)
def intel_comment(
    ttp_id: str, body: CommentIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CardOut:
    """An Intel comment is a card anchored to the report on its origin board."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.INTEL)
    card = ttp_service.comment(db, p, t, body.body, kind=CardKind.INTEL, suggestion=body.suggestion)
    audit(db, p, "intel.commented", target_type="ttp_report", target_id=t.id, card_id=card.id)
    db.commit()
    return card_out(db, card)
