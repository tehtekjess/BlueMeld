"""Plan routes: what a team's plan lists under its top, and its hypotheses (SPEC 2.21)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ...core.principal import Principal, current_principal
from ...db import get_db
from ...requirements.service import get_requirement
from ...serialize import OkOut
from .. import hypotheses
from ..access import get_hypothesis, get_plan_workspace
from ..hypothesis_views import PlanHypothesisOut, ser_hypotheses
from ..models import PlanHypothesis
from ..plan_list import PlanListOut, ser_plan_list

router = APIRouter()

# The id of a row, as a list in a request names it.
RowId = Annotated[str, Field(min_length=1)]


@router.get("/workspaces/{ws_id}/plan/list")
def plan_list(ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> PlanListOut:
    """What the team's plan lists under its top: the hypotheses on it and those suggested, and every ATT&CK tactic with
    how many of the team's TTP reports fall under it."""
    ws = get_plan_workspace(db, p, ws_id)
    return ser_plan_list(db, p, ws)


def _out(db: Session, h: PlanHypothesis) -> PlanHypothesisOut:
    return ser_hypotheses(db, [h])[0]


class PlanHypothesisIn(BaseModel):
    """A hypothesis to add: its tactic (by its ATT&CK shortname), its words, why, and the requirements it supports."""

    tactic: str
    text: str
    why: str = ""
    requirement_ids: list[RowId] = []


@router.post("/workspaces/{ws_id}/plan/hypotheses", status_code=201)
def add_hypothesis(
    ws_id: str, body: PlanHypothesisIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> PlanHypothesisOut:
    """Add a hypothesis to the team's plan: Management and the Intel cell add it, anyone else on the team suggests it
    for them to approve."""
    ws = get_plan_workspace(db, p, ws_id)
    h = hypotheses.add(db, p, ws, hypotheses.NewHypothesis(**body.model_dump()))
    db.commit()
    return _out(db, h)


class PlanHypothesisEditIn(BaseModel):
    """What to change of a hypothesis; what is left out, or null, stays as it is."""

    tactic: str | None = None
    text: str | None = None
    why: str | None = None
    verdict: str | None = None
    requirement_ids: list[RowId] | None = None


@router.patch("/workspaces/{ws_id}/plan/hypotheses/{hyp_id}")
def edit_hypothesis(
    ws_id: str,
    hyp_id: str,
    body: PlanHypothesisEditIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanHypothesisOut:
    """Change a hypothesis: Management and the Intel cell change it, anyone else on the team suggests a change for them
    to approve. Whoever suggested one that is still waiting changes their own, which a new one then replaces."""
    ws = get_plan_workspace(db, p, ws_id)
    h = hypotheses.edit(db, p, ws, get_hypothesis(db, ws, hyp_id), wanted=hypotheses.Edit(**body.model_dump()))
    db.commit()
    return _out(db, h)


@router.delete("/workspaces/{ws_id}/plan/hypotheses/{hyp_id}")
def remove_hypothesis(
    ws_id: str, hyp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Take a hypothesis off the team's plan (Management and the Intel cell); a change waiting on it is declined."""
    ws = get_plan_workspace(db, p, ws_id)
    hypotheses.remove(db, p, ws, get_hypothesis(db, ws, hyp_id))
    db.commit()
    return {"ok": True}


@router.post("/workspaces/{ws_id}/plan/hypotheses/{hyp_id}/approve")
def approve_hypothesis(
    ws_id: str, hyp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> PlanHypothesisOut:
    """Approve a suggested hypothesis, which goes on the plan, or a change suggested to one, which is made to it
    (Management and the Intel cell). Returns the hypothesis that is on the plan."""
    ws = get_plan_workspace(db, p, ws_id)
    h = hypotheses.approve(db, p, ws, get_hypothesis(db, ws, hyp_id))
    db.commit()
    return _out(db, h)


@router.post("/workspaces/{ws_id}/plan/hypotheses/{hyp_id}/decline")
def decline_hypothesis(
    ws_id: str, hyp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Decline a suggested hypothesis, or a change suggested to one (Management and the Intel cell); the plan stays as
    it is."""
    ws = get_plan_workspace(db, p, ws_id)
    hypotheses.decline(db, p, ws, get_hypothesis(db, ws, hyp_id))
    db.commit()
    return {"ok": True}


@router.post("/workspaces/{ws_id}/plan/hypotheses/{hyp_id}/withdraw")
def withdraw_hypothesis(
    ws_id: str, hyp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Withdraw a hypothesis you suggested, or a change you suggested to one, while it waits."""
    ws = get_plan_workspace(db, p, ws_id)
    hypotheses.withdraw(db, p, ws, get_hypothesis(db, ws, hyp_id))
    db.commit()
    return {"ok": True}


class SupportingIn(BaseModel):
    """The team's hypotheses that support a requirement: these, and no others."""

    hypothesis_ids: list[RowId]


@router.put("/workspaces/{ws_id}/plan/requirements/{req_id}/hypotheses")
def set_requirement_hypotheses(
    ws_id: str,
    req_id: str,
    body: SupportingIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> OkOut:
    """Choose which of the team's hypotheses support a requirement (Management and the Intel cell)."""
    ws = get_plan_workspace(db, p, ws_id)
    r = get_requirement(db, p, req_id)
    hypotheses.set_supporting(db, p, ws, r.id, hyp_ids=body.hypothesis_ids)
    db.commit()
    return {"ok": True}
