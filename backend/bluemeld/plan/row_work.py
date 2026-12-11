"""Saying which investigation works a technical question (SPEC 2.21): one of those linked to its question, a new one
started from it, or none. The team and the Intel cell say so. `row_boards.py` holds the rows and records it. Nothing
here commits."""

from __future__ import annotations

from http import HTTPStatus

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Investigation
from ..core.models import Workspace
from ..core.principal import Principal
from ..core.scoping import not_found
from . import links, row_boards, service
from .access import get_row
from .models import PlanQuestionInvestigation
from .row_models import PlanRow


def work_in(db: Session, p: Principal, ws: Workspace, row: PlanRow, *, inv_id: str | None) -> None:
    """Say which investigation works a technical question, or that none does.

    Raises:
        HTTPException: 403 for anyone but the team and the Intel cell; 404 when the technical question is gone, and for
            an investigation that is not the team's; 409 for one that isn't linked to the question.
    """
    service.require_worker(db, p, ws)
    row_boards.hold_with_board(db, ws, row, also=_named(inv_id))
    before = row.investigation_id
    if inv_id == before:
        return
    if inv_id is not None:
        _require_linked(db, ws, row, inv_id)
    row_boards.put_in(db, p, ws, row, inv_id=inv_id)
    service.announce(db, ws.id)
    links.tell_boards(db, _named(before, inv_id))


def _require_linked(db: Session, ws: Workspace, row: PlanRow, inv_id: str) -> None:
    """Refuse an investigation that doesn't work the question. Call it with the investigation's row held."""
    of_team = select(Investigation.id).where(Investigation.id == inv_id, Investigation.workspace_id == ws.id)
    if db.scalar(of_team) is None:
        raise not_found("The investigation was not found")
    link = select(PlanQuestionInvestigation.question_id).where(
        PlanQuestionInvestigation.question_id == row.question_id, PlanQuestionInvestigation.investigation_id == inv_id
    )
    if db.scalar(link) is None:
        raise HTTPException(HTTPStatus.CONFLICT, "Link the investigation to the question first")


def _named(*ids: str | None) -> list[str]:
    """The ids among these, where some name nothing."""
    return [each for each in ids if each]


def start_from(
    db: Session, p: Principal, ws: Workspace, inv: Investigation, *, question_id: str | None, row_id: str | None
) -> None:
    """Link a new investigation to what on the plan it was started from: a question, or a technical question, which it
    works from then on and whose question it is linked to as well.

    Raises:
        HTTPException: 404 when either is not on the team's plan.
    """
    row = get_row(db, ws, row_id) if row_id else None
    questions = _named(question_id, row.question_id if row else None)
    if questions:
        links.change_for_board(db, p, ws, inv, change=links.Change.of(add=questions))
    if row is not None:
        work_in(db, p, ws, row, inv_id=inv.id)
