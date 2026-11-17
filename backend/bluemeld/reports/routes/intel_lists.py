"""The Intel console's lists: the review queue, every TTP report, every investigation, and the
Overview's counts. All are the Intel cell's only."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Final

from fastapi import APIRouter, Depends
from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session

from ...boards.models import Investigation
from ...boards.views import list_rows
from ...core.models import Workspace
from ...core.principal import Principal, current_principal
from ...db import get_db
from ...ttp.models import UNDER_REVIEW, TTPReport
from .. import console
from ..stages import UNDER_REVIEW_CODE
from .common import require_intel

router = APIRouter()

MAX_TTP_ROWS: Final = 1000
MAX_INVESTIGATION_ROWS: Final = 500


@router.get("/intel/queue")
def intel_queue(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    """TTP reports under review, oldest first; the UI groups them by workspace and actor."""
    require_intel(p)
    rows = db.scalars(
        select(TTPReport)
        .where(TTPReport.org_id == p.org_id, TTPReport.status.in_(UNDER_REVIEW))
        .order_by(TTPReport.submitted_at, TTPReport.id)
    ).all()
    return console.ttp_rows(db, list(rows))


@dataclass
class TTPReportFilters:
    """The report list's filters, all optional. `status` is a comma-separated list of statuses
    (`under_review` stands for every review status); `attack_id` matches the technique and its
    sub-techniques; `q` part of the title."""

    status: str | None = None
    workspace_id: str | None = None
    actor_id: str | None = None
    attack_id: str | None = None
    q: str | None = None


def _filter_reports(stmt: Select[tuple[TTPReport]], f: TTPReportFilters) -> Select[tuple[TTPReport]]:
    if f.status:
        codes = set(f.status.split(","))
        if UNDER_REVIEW_CODE in codes:
            codes |= set(UNDER_REVIEW)
        stmt = stmt.where(TTPReport.status.in_(codes))
    if f.workspace_id:
        stmt = stmt.where(TTPReport.workspace_id == f.workspace_id)
    if f.actor_id:
        stmt = stmt.where(TTPReport.threat_actor_id == f.actor_id)
    if f.attack_id:
        technique = f.attack_id.upper()
        stmt = stmt.where(
            or_(TTPReport.attack_id == technique, TTPReport.attack_id.startswith(f"{technique}.", autoescape=True))
        )
    if f.q:
        stmt = stmt.where(func.lower(TTPReport.title).contains(f.q.lower(), autoescape=True))
    return stmt


@router.get("/intel/ttp-reports")
def intel_ttp_reports(
    filters: TTPReportFilters = Depends(), p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    """Every TTP report of the organization, most recently updated first (at most 1000)."""
    require_intel(p)
    stmt = _filter_reports(select(TTPReport).where(TTPReport.org_id == p.org_id), filters)
    return console.ttp_rows(
        db, list(db.scalars(stmt.order_by(TTPReport.updated_at.desc(), TTPReport.id.desc()).limit(MAX_TTP_ROWS)).all())
    )


@router.get("/intel/investigations")
def intel_all(
    *,
    status: str | None = None,
    workspace_id: str | None = None,
    q: str | None = None,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    """Every investigation of the organization, most recently active first (at most 500), with
    its workspace's name. `status` is a comma-separated list; `q` matches part of the title."""
    require_intel(p)
    stmt = select(Investigation).where(Investigation.org_id == p.org_id)
    if status:
        stmt = stmt.where(Investigation.status.in_(status.split(",")))
    if workspace_id:
        stmt = stmt.where(Investigation.workspace_id == workspace_id)
    if q:
        stmt = stmt.where(func.lower(Investigation.title).contains(q.lower(), autoescape=True))
    invs = db.scalars(
        stmt.order_by(Investigation.last_activity_at.desc(), Investigation.id.desc()).limit(MAX_INVESTIGATION_ROWS)
    ).all()
    rows = list_rows(db, list(invs))
    ws = {w.id: w.name for w in db.scalars(select(Workspace).where(Workspace.org_id == p.org_id)).all()}
    for r in rows:
        r["workspace_name"] = ws.get(r["workspace_id"])
    return rows


@router.get("/intel/overview")
def intel_overview(
    p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, int | dict[str, int]]:
    """The Overview's counts: report statuses, the queue (waiting and held), open action
    requests (and urgent ones), bulletin drafts, IOC candidates, proposed actors, and open
    investigations."""
    require_intel(p)
    return console.overview_counts(db, p.org_id)
