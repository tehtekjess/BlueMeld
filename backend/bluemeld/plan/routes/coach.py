"""Plan routes: the coach on a team's plan, for each person who reads it (SPEC 5). It reviews the plan, or answers a
question about it, and changes nothing on it: no audit entry, no live update (the panel asks again while a run of the
person's is queued)."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any, Final

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...agents import plan_coach
from ...agents.plan_runs import PlanCoachOut, PlanCoachRunOut, plan_coach_view, ser_run
from ...api_errors import error
from ...core.principal import Principal, current_principal
from ...db import get_db
from ..access import get_plan_workspace

router = APIRouter()

# Asking the coach: refused at the plan's rate limit, or once the person's model allowance is used up (a question).
COACH_ERRORS: Final[dict[int | str, dict[str, Any]]] = {
    HTTPStatus.TOO_MANY_REQUESTS.value: error("The coach is rate limited on this plan, or the model allowance is used")
}


@router.get("/workspaces/{ws_id}/plan/coach")
def plan_coach_state(
    ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> PlanCoachOut:
    """The person's coach on the team's plan: its mode, whether a model may answer them, whether it is paused or still
    answering their last question, their model allowance, and their own runs on this plan from the last day."""
    plan_coach.require_person(p)
    ws = get_plan_workspace(db, p, ws_id)
    return plan_coach_view(db, p, ws)


@router.post("/workspaces/{ws_id}/plan/coach/review", status_code=201, responses=COACH_ERRORS)
def review_plan(
    ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> PlanCoachRunOut:
    """Review the team's plan: the checks at once, which need no model, and a model's observations and one other
    reading of the facts once it has answered (the run is `queued` meanwhile), when one may answer the person."""
    plan_coach.require_person(p)
    ws = get_plan_workspace(db, p, ws_id)
    run = plan_coach.request_review(db, p, ws)
    db.commit()
    return ser_run(run)


class PlanAskIn(BaseModel):
    """A question for the coach about the team's plan."""

    question: str = ""


@router.post("/workspaces/{ws_id}/plan/coach/ask", status_code=201, responses=COACH_ERRORS)
def ask_about_plan(
    ws_id: str, body: PlanAskIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> PlanCoachRunOut:
    """Ask the coach a question about the team's plan, for a model to answer; the run is `queued` until it has."""
    plan_coach.require_person(p)
    ws = get_plan_workspace(db, p, ws_id)
    run = plan_coach.request_ask(db, p, ws, body.question)
    db.commit()
    return ser_run(run)
