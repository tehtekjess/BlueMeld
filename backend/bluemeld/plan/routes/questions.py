"""Plan routes: a team's questions, the order they are worked in, who owns each, and their answers (SPEC 2.21)."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...core.models import Workspace
from ...core.principal import Principal, current_principal
from ...db import get_db
from ...serialize import OkOut
from .. import question_answers, question_order, question_owners, questions
from ..access import get_plan_workspace, get_question
from ..models import PlanLevel, PlanQuestion
from ..question_owners import PlanOwnerOut
from ..question_parents import Parent
from ..question_views import PlanQuestionOut, ser_questions
from .fields import RowId

router = APIRouter()


@router.get("/workspaces/{ws_id}/plan/people")
def plan_people(
    ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[PlanOwnerOut]:
    """Who can own a question on the team's plan, by name: the team's members and the Intel cell."""
    return question_owners.people(db, get_plan_workspace(db, p, ws_id))


def _out(db: Session, p: Principal, ws: Workspace, q: PlanQuestion) -> PlanQuestionOut:
    return ser_questions(db, p, ws, [q])[0]


class PlanQuestionIn(BaseModel):
    """A question to add: its words, the one hypothesis or requirement it sits under, its priority, and the assumption
    it tests, if it is made from one."""

    text: str
    hypothesis_id: RowId | None = None
    requirement_id: RowId | None = None
    level: str = PlanLevel.MEDIUM
    known_id: RowId | None = None


@router.post("/workspaces/{ws_id}/plan/questions", status_code=201)
def add_plan_question(
    ws_id: str, body: PlanQuestionIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> PlanQuestionOut:
    """Add a question to the team's plan, at the end of its priority: Management and the Intel cell add it, anyone else
    on the team suggests it for them to approve. An assumption can be turned into one, once."""
    ws = get_plan_workspace(db, p, ws_id)
    parent = Parent(body.hypothesis_id, body.requirement_id)
    q = questions.add(db, p, ws, questions.NewQuestion(body.text, parent, body.level, body.known_id))
    db.commit()
    return _out(db, p, ws, q)


class PlanQuestionEditIn(BaseModel):
    """What to change of a question; what is left out, or null, stays as it is. Naming a hypothesis or a requirement
    moves it there."""

    text: str | None = None
    hypothesis_id: RowId | None = None
    requirement_id: RowId | None = None


@router.patch("/workspaces/{ws_id}/plan/questions/{pq_id}")
def edit_plan_question(
    ws_id: str,
    pq_id: str,
    body: PlanQuestionEditIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanQuestionOut:
    """Change a question's words, or what it sits under: Management and the Intel cell change it, anyone else on the
    team suggests a change for them to approve. Whoever suggested one that is still waiting changes their own, which a
    new one then replaces."""
    ws = get_plan_workspace(db, p, ws_id)
    wanted = questions.Edit(body.text, Parent(body.hypothesis_id, body.requirement_id))
    q = questions.edit(db, p, ws, get_question(db, ws, pq_id), wanted=wanted)
    db.commit()
    return _out(db, p, ws, q)


@router.delete("/workspaces/{ws_id}/plan/questions/{pq_id}")
def remove_plan_question(
    ws_id: str, pq_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Take a question off the team's plan, for good (Management and the Intel cell); a change waiting on it is
    declined."""
    ws = get_plan_workspace(db, p, ws_id)
    questions.remove(db, p, ws, get_question(db, ws, pq_id))
    db.commit()
    return {"ok": True}


@router.post("/workspaces/{ws_id}/plan/questions/{pq_id}/approve")
def approve_plan_question(
    ws_id: str, pq_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> PlanQuestionOut:
    """Approve a suggested question, which goes on the plan, or a change suggested to one, which is made to it
    (Management and the Intel cell). Returns the question that is on the plan."""
    ws = get_plan_workspace(db, p, ws_id)
    q = questions.approve(db, p, ws, get_question(db, ws, pq_id))
    db.commit()
    return _out(db, p, ws, q)


@router.post("/workspaces/{ws_id}/plan/questions/{pq_id}/decline")
def decline_plan_question(
    ws_id: str, pq_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Decline a suggested question, or a change suggested to one (Management and the Intel cell); the plan stays as
    it is."""
    ws = get_plan_workspace(db, p, ws_id)
    questions.decline(db, p, ws, get_question(db, ws, pq_id))
    db.commit()
    return {"ok": True}


@router.post("/workspaces/{ws_id}/plan/questions/{pq_id}/withdraw")
def withdraw_plan_question(
    ws_id: str, pq_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Withdraw a question you suggested, or a change you suggested to one, while it waits."""
    ws = get_plan_workspace(db, p, ws_id)
    questions.withdraw(db, p, ws, get_question(db, ws, pq_id))
    db.commit()
    return {"ok": True}


# ---- its place, its owner, its answer ---------------------------------------------------------------------


class MoveIn(BaseModel):
    """Which way a question moves in the order of work: `up` or `down` one place, or to the `top` or the `bottom` of
    its priority."""

    direction: str


@router.post("/workspaces/{ws_id}/plan/questions/{pq_id}/move")
def move_plan_question(
    ws_id: str,
    pq_id: str,
    body: MoveIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanQuestionOut:
    """Move a question one place up or down in the order of work, into the next priority at the edge of its own, or to
    the top or the bottom of its priority (Management, the Intel cell and the team's lead)."""
    ws = get_plan_workspace(db, p, ws_id)
    q = get_question(db, ws, pq_id)
    question_order.move(db, p, ws, q, direction=body.direction)
    db.commit()
    return _out(db, p, ws, q)


class LevelIn(BaseModel):
    """A question's priority: `high`, `medium` or `low`."""

    level: str


@router.put("/workspaces/{ws_id}/plan/questions/{pq_id}/level")
def set_plan_question_level(
    ws_id: str,
    pq_id: str,
    body: LevelIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanQuestionOut:
    """Give a question a priority, at the end of those that have it (Management, the Intel cell and the team's
    lead)."""
    ws = get_plan_workspace(db, p, ws_id)
    q = get_question(db, ws, pq_id)
    question_order.set_level(db, p, ws, q, level=body.level)
    db.commit()
    return _out(db, p, ws, q)


class OwnerIn(BaseModel):
    """Who owns a question; null for nobody."""

    user_id: RowId | None


@router.put("/workspaces/{ws_id}/plan/questions/{pq_id}/owner")
def set_plan_question_owner(
    ws_id: str,
    pq_id: str,
    body: OwnerIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanQuestionOut:
    """Choose who owns a question, or nobody (Management, the Intel cell and the team's lead)."""
    ws = get_plan_workspace(db, p, ws_id)
    q = get_question(db, ws, pq_id)
    question_owners.set_owner(db, p, ws, q, user_id=body.user_id)
    db.commit()
    return _out(db, p, ws, q)


class PlanAnswerIn(BaseModel):
    """An answer to a question."""

    text: str


@router.post("/workspaces/{ws_id}/plan/questions/{pq_id}/answer")
def answer_plan_question(
    ws_id: str,
    pq_id: str,
    body: PlanAnswerIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanQuestionOut:
    """Answer a question, or answer it again (Management and the Intel cell)."""
    ws = get_plan_workspace(db, p, ws_id)
    q = get_question(db, ws, pq_id)
    question_answers.answer(db, p, q, body.text)
    db.commit()
    return _out(db, p, ws, q)


class ReopenIn(BaseModel):
    """Why a question is not actually answered."""

    why: str


@router.post("/workspaces/{ws_id}/plan/questions/{pq_id}/reopen")
def reopen_plan_question(
    ws_id: str,
    pq_id: str,
    body: ReopenIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanQuestionOut:
    """Say that an answered question is not actually answered, and why."""
    ws = get_plan_workspace(db, p, ws_id)
    q = get_question(db, ws, pq_id)
    question_answers.reopen(db, p, ws, q, why=body.why)
    db.commit()
    return _out(db, p, ws, q)
