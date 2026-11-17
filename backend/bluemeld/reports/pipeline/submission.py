"""The team's side of the gate: check a TTP report against its template, waive what may be
waived, and submit it into the first stage."""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ...core.audit import audit
from ...core.locks import lock_and_reload
from ...core.models import Organization
from ...core.principal import Principal
from ...db import utcnow
from ...integrations.outbox import emit
from ...ttp.assemble import key_for
from ...ttp.constants import TEAM_GAP_SOURCES
from ...ttp.form import compute_gaps, form
from ...ttp.models import EDITABLE, TTPReport
from .. import gate
from ..models import GapSource, ReviewGap
from ..stages import stage_label
from .flow import ensure_default_pipeline, enter_stage, notify, origin_card, ttp_payload

# The gap a report without a technique has; it cannot be waived and says so in its own words.
CORE_TECHNIQUE_GAP: Final = "core_technique"


def check(db: Session, t: TTPReport) -> list[ReviewGap]:
    """Compute the template gaps and store them (keeping waivers)."""
    fields = form(db, t)
    return gate.sync_gaps(db, t, compute_gaps(db, t, fields), TEAM_GAP_SOURCES)


def submit(db: Session, p: Principal, org: Organization, t: TTPReport) -> None:
    """Send a draft or returned report into the first stage of the pipeline.

    Checks the report against its template first; required items that are not waived block it.

    Raises:
        HTTPException: 409 unless the report is a draft or returned, or with the open required
            items; 403 for anyone outside the workspace.
    """
    lock_and_reload(db, t)  # see flow.lock_report: a double submit enters the stage once
    if t.status not in EDITABLE:
        raise HTTPException(HTTPStatus.CONFLICT, "Only a draft or returned TTP report can be submitted")
    if not p.in_workspace(t.workspace_id):
        raise HTTPException(HTTPStatus.FORBIDDEN, "Only the workspace's hunters can submit")
    gaps = check(db, t)
    blockers = gate.blocking(gaps)
    if blockers:
        raise HTTPException(
            HTTPStatus.CONFLICT,
            {
                "message": "Fill or waive the required items before submitting",
                "gaps": [gate.gap_dict(g) for g in blockers],
            },
        )
    first = ensure_default_pipeline(db, org)[0]
    t.submitted_at = utcnow()
    t.returned_feedback = None
    enter_stage(db, org, t, first)
    origin_card(
        db,
        p,
        t,
        body=f"{key_for(db, t)} {t.attack_id or ''} submitted to {stage_label(org, first)}.",
        meta={"type": "status", "status": "submitted"},
    )
    waived = [g for g in gaps if g.waived and g.open]
    payload = {"ttp_report": ttp_payload(db, t), "waived_gaps": len(waived)}
    emit(db, org.id, "ttp_report.submitted", payload, workspace_id=t.workspace_id)
    audit(db, p, "ttp_report.submitted", target_type="ttp_report", target_id=t.id)


def _gap_of(db: Session, t: TTPReport, gap_id: str) -> ReviewGap:
    g = db.get(ReviewGap, gap_id)
    if not g or g.ttp_report_id != t.id:
        raise HTTPException(HTTPStatus.NOT_FOUND, "The gap was not found")
    return g


def _require_waivable(p: Principal, t: TTPReport, g: ReviewGap) -> None:
    if g.code in gate.UNWAIVABLE:
        message = (
            "Pick the technique: a TTP report cannot be submitted without one"
            if g.code == CORE_TECHNIQUE_GAP
            else "This item cannot be waived"
        )
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, message)
    if g.source == GapSource.VERSION and not p.is_intel_lead:
        raise HTTPException(HTTPStatus.FORBIDDEN, "Only the Intel lead can waive version-check items")
    if g.source != GapSource.VERSION and not p.in_workspace(t.workspace_id):
        raise HTTPException(HTTPStatus.FORBIDDEN, "Only the team can waive its gaps")


def waive_gap(db: Session, p: Principal, t: TTPReport, gap_id: str, *, reason: str) -> None:
    """Waive one of the report's gaps with a reason: the team its own gaps, the Intel lead the
    version check's.

    Raises:
        HTTPException: 404 for a gap of another report; 422 for an unwaivable item or an empty
            reason; 403 for the wrong person.
    """
    g = _gap_of(db, t, gap_id)
    _require_waivable(p, t, g)
    if not reason.strip():
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "A waiver needs a reason")
    g.waived = True
    g.waiver_reason = reason.strip()
    g.waived_by = p.id
    audit(db, p, "gap.waived", target_type="ttp_report", target_id=t.id, gap=g.code, reason=reason)
    notify(db, t, "gaps")


def unwaive_gap(db: Session, p: Principal, t: TTPReport, gap_id: str) -> None:
    """Withdraw a waiver; the gap counts again, and the change is audited. A version-check item's
    waiver is the Intel lead's, so only the Intel lead withdraws it.

    Raises:
        HTTPException: 404 for a gap of another report; 403 for a version-check waiver withdrawn by
            anyone but the Intel lead.
    """
    g = _gap_of(db, t, gap_id)
    if g.source == GapSource.VERSION and not p.is_intel_lead:
        raise HTTPException(HTTPStatus.FORBIDDEN, "Only the Intel lead can withdraw a waiver of a version-check item")
    if not g.waived:
        return
    g.waived = False
    g.waiver_reason = None
    audit(db, p, "gap.unwaived", target_type="ttp_report", target_id=t.id, gap=g.code)
    notify(db, t, "gaps")
