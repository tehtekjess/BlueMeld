"""Who reads and works on a team's plan (SPEC 2.21), and the lookups of what is on it. They live here, beside the plan,
as a requirement's loader lives with the requirements; `core/scoping.py` holds the board-wide rules."""

from __future__ import annotations

from typing import TypeVar

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.models import Workspace
from ..core.principal import Principal
from ..core.scoping import not_found
from .models import PlanHypothesis, PlanQuestion
from .row_models import PlanRow, PlanSource, PlanStep
from .suggested import SET_ASIDE_STATES, ItemState, SuggestedRow

RowT = TypeVar("RowT", bound=SuggestedRow)


def get_plan_workspace(db: Session, p: Principal, ws_id: str) -> Workspace:
    """A team whose plan the caller reads and works on: its members, and the Intel cell and Management, who read
    and change every team's plan in their organization. Nobody else sees it: 404 for another team, Gold, the
    admin and every service account."""
    ws = db.get(Workspace, ws_id)
    if ws is None or not _reads_plan(p, ws):
        raise not_found("The workspace was not found")
    return ws


def _reads_plan(p: Principal, ws: Workspace) -> bool:
    if ws.org_id != p.org_id or not p.is_user:
        return False
    return p.in_workspace(ws.id) or p.is_intel or p.is_management


def get_hypothesis(db: Session, ws: Workspace, hyp_id: str) -> PlanHypothesis:
    """A hypothesis of this team, or a change suggested to one (see `_get`)."""
    return _get(db, ws, PlanHypothesis, hyp_id)


def get_question(db: Session, ws: Workspace, pq_id: str) -> PlanQuestion:
    """A question of this team, or a change suggested to one (see `_get`)."""
    return _get(db, ws, PlanQuestion, pq_id)


def _get(db: Session, ws: Workspace, kind: type[RowT], row_id: str) -> RowT:
    """A row of this team's plan: on the plan, waiting, or approved. 404 for another team's, and for one that was
    declined, withdrawn or removed. What a route may do with it is for the rules in `suggested.py` to say
    (`require_current`, `require_waiting`)."""
    row = db.get(kind, row_id)
    if row is None or row.workspace_id != ws.id or row.state in SET_ASIDE_STATES:
        raise not_found(f"The {kind.noun} was not found")
    return row


def get_row(db: Session, ws: Workspace, row_id: str) -> PlanRow:
    """A technical question of one of the questions on this team's plan: 404 for another team's, and for one whose
    question is no longer on the plan."""
    row = db.get(PlanRow, row_id)
    if row is None or not _is_worked(db, ws, row):
        raise not_found("The technical question was not found")
    return row


def get_step(db: Session, ws: Workspace, step_id: str) -> PlanStep:
    """A query or an action on one of this team's technical questions (see `get_row`)."""
    found = db.execute(
        select(PlanStep, PlanRow)
        .join(PlanSource, PlanSource.id == PlanStep.source_id)
        .join(PlanRow, PlanRow.id == PlanSource.row_id)
        .where(PlanStep.id == step_id)
    ).first()
    if found is None or not _is_worked(db, ws, found.PlanRow):
        raise not_found("The query or action was not found")
    step: PlanStep = found.PlanStep
    return step


def _is_worked(db: Session, ws: Workspace, row: PlanRow) -> bool:
    """Whether a row's question is on this team's plan, as the database has it now."""
    on_plan = select(PlanQuestion.id).where(
        PlanQuestion.id == row.question_id,
        PlanQuestion.workspace_id == ws.id,
        PlanQuestion.state == ItemState.CURRENT,
    )
    return db.scalar(on_plan) is not None
