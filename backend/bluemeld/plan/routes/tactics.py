"""Plan routes: the ATT&CK tactics a team expects to find nothing under (SPEC 2.21)."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...core.principal import Principal, current_principal
from ...db import get_db
from ...serialize import OkOut
from .. import tactics
from ..access import get_plan_workspace

router = APIRouter()


class NotExpectedIn(BaseModel):
    """Why the team expects to find nothing under a tactic."""

    reason: str


@router.put("/workspaces/{ws_id}/plan/tactics/{tactic}/not-expected")
def mark_tactic_not_expected(
    ws_id: str,
    tactic: str,
    body: NotExpectedIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> OkOut:
    """Mark a tactic (by its ATT&CK shortname) that has no hypothesis on the plan as not expected, or change the
    reason (Management and the Intel cell)."""
    ws = get_plan_workspace(db, p, ws_id)
    tactics.mark_not_expected(db, p, ws, tactic, reason=body.reason)
    db.commit()
    return {"ok": True}


@router.delete("/workspaces/{ws_id}/plan/tactics/{tactic}/not-expected")
def mark_tactic_expected(
    ws_id: str, tactic: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Take the mark off a tactic marked as not expected (Management and the Intel cell)."""
    ws = get_plan_workspace(db, p, ws_id)
    tactics.mark_expected(db, p, ws, tactic)
    db.commit()
    return {"ok": True}
