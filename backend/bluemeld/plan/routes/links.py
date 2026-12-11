"""Plan routes: the links between a team's questions and the investigations that work them, from either side
(SPEC 2.21)."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ...core.principal import Principal, current_principal
from ...db import get_db
from .. import links
from ..access import get_board_of_team, get_plan_workspace, get_question
from ..board_views import BoardPlanOut, ser_board_plan
from ..link_fields import PlanLinksIn
from ..link_views import PlanInvestigationOut, ser_investigation
from ..question_views import PlanQuestionOut, ser_questions

router = APIRouter()


@router.get("/workspaces/{ws_id}/plan/investigations")
def plan_investigations(
    ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[PlanInvestigationOut]:
    """The team's investigations that a question on its plan can be linked to, the newest first (the team and the
    Intel cell): all but those merged into another, and those that retention has emptied."""
    ws = get_plan_workspace(db, p, ws_id)
    return [ser_investigation(inv) for inv in links.linkable_boards(db, p, ws)]


@router.put("/workspaces/{ws_id}/plan/questions/{pq_id}/investigations")
def link_plan_question(
    ws_id: str,
    pq_id: str,
    body: PlanLinksIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanQuestionOut:
    """Link a question on the plan to the team's investigations that work it, and unlink others (the team and the
    Intel cell). Returns the question as the plan lists it."""
    ws = get_plan_workspace(db, p, ws_id)
    q = get_question(db, ws, pq_id)
    links.change_for_question(db, p, ws, q, change=body.change())
    db.commit()
    return ser_questions(db, p, ws, [q])[0]


@router.get("/investigations/{inv_id}/plan")
def board_plan(inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> BoardPlanOut:
    """The questions on its team's plan that an investigation serves, in the order they are worked (the team and the
    Intel cell; 404 for anyone else, whether or not they may open the investigation)."""
    inv, ws = get_board_of_team(db, p, inv_id)
    return ser_board_plan(db, p, ws, inv)


@router.put("/investigations/{inv_id}/plan")
def link_board(
    inv_id: str, body: PlanLinksIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> BoardPlanOut:
    """Link an investigation to the questions on its team's plan that it serves, and unlink it from others (the team
    and the Intel cell). Returns what it serves now."""
    inv, ws = get_board_of_team(db, p, inv_id)
    links.change_for_board(db, p, ws, inv, change=body.change())
    db.commit()
    return ser_board_plan(db, p, ws, inv)
