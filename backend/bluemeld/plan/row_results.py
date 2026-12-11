"""What working an investigation plan leaves on it (SPEC 2.21): what came of a query or an action, and the answer to a
technical question. The team and the Intel cell record both, holding the row alone; a result raises the row's version,
so an editor opened before it can't be saved over it. Nothing here commits."""

from __future__ import annotations

from typing import Final

from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.locks import lock
from ..core.models import Workspace
from ..core.principal import Principal
from ..core.scoping import not_found
from ..core.written_text import checked_text
from ..db import utcnow
from . import service
from .row_content import checked_note, checked_outcome
from .row_models import PlanRow, PlanStep
from .rows import hold_row, row_of, set_result

MAX_ANSWER_CHARS: Final = 4000


def answer(db: Session, p: Principal, ws: Workspace, row: PlanRow, *, text: str) -> None:
    """Answer a technical question, or with no text, take its answer back.

    Raises:
        HTTPException: 403 for anyone but the team and the Intel cell; 404 when the row is gone; 422 for a long answer.
    """
    service.require_worker(db, p, ws)
    text = checked_text(text, limit=MAX_ANSWER_CHARS, empty=None, what="the answer")
    hold_row(db, ws, row)
    if text == row.answer:
        return
    row.answer = text
    row.answered_by, row.answered_at = (p.id, utcnow()) if text else (None, None)
    audit(
        db,
        p,
        "plan.row_answered",
        target_type="plan_row",
        target_id=row.id,
        workspace_id=ws.id,
        question_id=row.question_id,
        answered=bool(text),
    )
    service.announce(db, ws.id)


def record(
    db: Session, p: Principal, ws: Workspace, step: PlanStep, *, outcome: str | None, note: str | None
) -> PlanRow:
    """Record what came of a query or an action: its outcome, a note, or both; None leaves one as it is. Who and when
    are recorded with it.

    Returns:
        The row it is on.

    Raises:
        HTTPException: 403 for anyone but the team and the Intel cell; 404 when the query or its row is gone; 422 for
            an unknown outcome, or a long note.
    """
    service.require_worker(db, p, ws)
    outcome = None if outcome is None else checked_outcome(outcome)
    note = None if note is None else checked_note(note)
    row = row_of(db, step)
    hold_row(db, ws, row)
    lock(db, step)
    if db.get(PlanStep, step.id, populate_existing=True) is None:
        raise not_found("The query or action was not found")
    if not set_result(
        p, step, outcome=step.outcome if outcome is None else outcome, note=step.note if note is None else note
    ):
        return row
    row.version += 1
    audit(
        db,
        p,
        "plan.step_result",
        target_type="plan_step",
        target_id=step.id,
        workspace_id=ws.id,
        row_id=row.id,
        outcome=step.outcome,
    )
    service.announce(db, ws.id)
    return row
