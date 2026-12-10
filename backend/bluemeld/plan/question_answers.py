"""The answers to a team's questions (SPEC 2.21). Management and the Intel cell answer one, and answer it again; every
answer is kept. Anyone who reads the plan may say that an answered one is not actually answered, and why."""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.locks import lock_and_reload
from ..core.models import Workspace
from ..core.principal import Principal
from ..core.written_text import checked_text
from ..db import utcnow
from . import service, suggested
from .models import PlanQuestion, PlanQuestionAnswer, PlanQuestionStatus

MAX_ANSWER_CHARS: Final = 8000
MAX_WHY_CHARS: Final = 500


def answer(db: Session, p: Principal, q: PlanQuestion, text: str) -> PlanQuestionAnswer:
    """Answer a question on the plan. The answer replaces the one it has, and takes back that it wasn't answered. Only
    the question's own row is held: an answer depends on nothing else.

    Returns:
        The answer, as it is kept.

    Raises:
        HTTPException: 403 for anyone but Management and the Intel cell; 404 when the question is not on the plan; 409
            for a suggestion; 422 for an empty or long answer.
    """
    service.require_decider(db, p, "answer a question on a plan")
    text = checked_text(text, limit=MAX_ANSWER_CHARS, empty="Write the answer", what="the answer")
    lock_and_reload(db, q)
    suggested.require_current(q)
    given = PlanQuestionAnswer(org_id=q.org_id, question_id=q.id, text=text, answered_by=p.id, answered_at=utcnow())
    db.add(given)
    q.answer, q.answered_by, q.answered_at = text, p.id, given.answered_at
    q.status, q.updated_at = PlanQuestionStatus.ANSWERED, given.answered_at
    q.reopened_why, q.reopened_by, q.reopened_at = "", None, None
    audit(db, p, "plan.question_answered", target_type="plan_question", target_id=q.id, workspace_id=q.workspace_id)
    service.announce(db, q.workspace_id)
    return given


def reopen(db: Session, p: Principal, ws: Workspace, q: PlanQuestion, *, why: str) -> None:
    """Say that a question is not actually answered, and why. Its answer stays, as the earlier one.

    Raises:
        HTTPException: 404 when the question is not on the plan; 409 for a suggestion, one that is not answered, or one
            answered again while this request was under way; 422 for no reason, or a long one.
    """
    why = checked_text(why, limit=MAX_WHY_CHARS, empty="Say why it is not actually answered", what="the reason")
    seen = q.answered_at
    suggested.hold_current(db, ws, q)
    if q.status != PlanQuestionStatus.ANSWERED:
        raise HTTPException(HTTPStatus.CONFLICT, "Only an answered question is marked as not actually answered")
    if q.answered_at != seen:
        raise HTTPException(HTTPStatus.CONFLICT, "The question has just been answered. Read the new answer first")
    now = utcnow()
    q.status, q.updated_at = PlanQuestionStatus.REOPENED, now
    q.reopened_why, q.reopened_by, q.reopened_at = why, p.id, now
    audit(db, p, "plan.question_reopened", target_type="plan_question", target_id=q.id, workspace_id=ws.id)
    service.announce(db, ws.id)
