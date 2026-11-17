"""A TTP report's way through review, from the team's side: check it against its template,
submit it, waive gaps, withdraw or reopen it, and read its versions and its replay."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core.models import AccessMode
from ...core.principal import Principal, current_principal, org_of
from ...core.scoping import get_ttp_report, require
from ...db import get_db
from ...reports import gate, pipeline
from ...reports.constants import Audience as ReplayAudience
from ...reports.gate import GapOut
from ...reports.keyframes import workspace_keyframes
from ...reports.models import GapSource, ReviewGap, Version, VersionState
from ...serialize import names_for, ser_version
from ..assemble import items_from_snapshot, report_for, snapshot
from ..models import TTPStatus

router = APIRouter(prefix="/v1", tags=["ttp"])


@router.post("/ttp-reports/{ttp_id}/check")
def check(ttp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    """Compute and store the template gaps (keeping waivers) without submitting."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.TEAM)
    pipeline.check(db, t)
    db.commit()
    return report_for(db, p, t)


def _keep_gaps_if_refused(db: Session, e: HTTPException) -> None:
    """A submit the gate refuses (409) still stores the gaps it just computed, so the team can
    fill or waive them."""
    if e.status_code == HTTPStatus.CONFLICT:
        db.commit()


@router.post("/ttp-reports/{ttp_id}/submit")
def submit(ttp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    """Submit a draft or returned report into review. Open required gaps refuse it (409) and stay
    stored, so the team can fill or waive them."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.TEAM)
    try:
        pipeline.submit(db, p, org_of(db, p), t)
    except HTTPException as e:
        _keep_gaps_if_refused(db, e)
        raise
    db.commit()
    return report_for(db, p, t)


class WaiveIn(BaseModel):
    """Why a gap is waived."""

    reason: str


@router.post("/ttp-reports/{ttp_id}/gaps/{gap_id}/waive")
def waive(
    ttp_id: str,
    gap_id: str,
    *,
    body: WaiveIn,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    """Waive a gap with a reason: the team its own gaps, the Intel lead the version check's."""
    t = get_ttp_report(db, p, ttp_id)
    pipeline.waive_gap(db, p, t, gap_id, reason=body.reason)
    db.commit()
    return {"ok": True}


@router.delete("/ttp-reports/{ttp_id}/gaps/{gap_id}/waive")
def unwaive(
    ttp_id: str, gap_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """Withdraw a waiver (the team or the Intel lead; a version-check item's, the Intel lead alone);
    the gap counts again."""
    t = get_ttp_report(db, p, ttp_id)
    require(p.in_workspace(t.workspace_id) or p.is_intel_lead)
    pipeline.unwaive_gap(db, p, t, gap_id)
    db.commit()
    return {"ok": True}


@router.get("/ttp-reports/{ttp_id}/gaps")
def list_gaps(ttp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[GapOut]:
    """The report's open stored gaps; the version check's are the Intel cell's alone."""
    t = get_ttp_report(db, p, ttp_id)
    rows = db.scalars(
        select(ReviewGap)
        .where(ReviewGap.ttp_report_id == t.id, ReviewGap.open.is_(True))
        .order_by(ReviewGap.created_at, ReviewGap.id)
    ).all()
    if not p.is_intel:
        rows = [g for g in rows if g.source != GapSource.VERSION]
    return [gate.gap_dict(g) for g in rows]


class ReasonIn(BaseModel):
    """Why the report is withdrawn."""

    reason: str = ""


@router.post("/ttp-reports/{ttp_id}/withdraw")
def withdraw(
    ttp_id: str, body: ReasonIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Retire a report that is not under review (a duplicate, say), with a reason."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.TEAM)
    pipeline.withdraw(db, p, t, body.reason)
    db.commit()
    return report_for(db, p, t)


@router.post("/ttp-reports/{ttp_id}/reopen")
def reopen(ttp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    """A lead reopens an accepted or withdrawn report to update it."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.LEAD)
    pipeline.reopen(db, p, t)
    db.commit()
    return report_for(db, p, t)


@router.get("/ttp-reports/{ttp_id}/versions")
def ttp_versions(
    ttp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    """The report's versions, newest first (superseded ones left out)."""
    t = get_ttp_report(db, p, ttp_id)
    rows = db.scalars(
        select(Version)
        .where(Version.ttp_report_id == t.id, Version.state != VersionState.SUPERSEDED)
        .order_by(Version.number.desc())
    ).all()
    names = names_for(db, [v.created_by for v in rows] + [v.accepted_by for v in rows])
    return [ser_version(v, names) for v in rows]


@router.get("/ttp-reports/{ttp_id}/replay")
def ttp_replay(ttp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    """The report in context: its events on the workspace map (a draft replay while live)."""
    t = get_ttp_report(db, p, ttp_id)
    org = org_of(db, p)
    snap = snapshot(db, t)
    return workspace_keyframes(
        db,
        t.workspace_id,
        items_from_snapshot(snap, draft=t.status != TTPStatus.ACCEPTED),
        scope={"kind": "ttp_report", "id": t.id},
        tlp=t.tlp,
        cluster_window_s=org.setting("replay_cluster_window_s"),
        draft=True,
        audience=ReplayAudience.TEAM,
    )
