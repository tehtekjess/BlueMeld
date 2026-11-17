"""The Intel cell's views of observables across the organization: the IOC vetting queue and the
values confirmed in more than one workspace."""

from __future__ import annotations

from typing import Any, Final

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...boards.adjacency import Overlap, overlaps_across_workspaces
from ...core.models import Workspace
from ...core.principal import Principal, current_principal
from ...core.scoping import require
from ...db import get_db
from .. import views
from ..models import Observable

router = APIRouter()

IOC_QUEUE_LIMIT: Final = 1000


@router.get("/intel/iocs")
def intel_iocs(
    state: str = "candidate", p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    """IOC vetting queue: hunters' candidates (or any state) across the organization."""
    require(p.is_intel, "Only the Intel cell can do this")
    ws = {w.id: w.name for w in db.scalars(select(Workspace).where(Workspace.org_id == p.org_id)).all()}
    rows = db.scalars(
        select(Observable)
        .where(Observable.workspace_id.in_(list(ws)), Observable.ioc.in_(state.split(",")))
        .order_by(Observable.ioc_at.desc().nulls_last(), Observable.id.desc())
        .limit(IOC_QUEUE_LIMIT)
    ).all()
    counts = views.investigation_counts(db, [r.id for r in rows])
    return [
        views.ser(
            o,
            {
                "workspace_id": o.workspace_id,
                "workspace_name": ws.get(o.workspace_id),
                "investigations": counts.get(o.id, 0),
            },
        )
        for o in rows
    ]


@router.get("/intel/overlaps")
def intel_overlaps(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[Overlap]:
    """Values confirmed on boards in more than one workspace. The teams never see these matches."""
    require(p.is_intel, "Only the Intel cell can do this")
    return overlaps_across_workspaces(db, p.org_id)
