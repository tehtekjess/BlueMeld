"""The question that tests an assumption on a team's plan (SPEC 2.21).

An assumption that isn't ruled out can be turned into a question; it keeps that question's id, whatever becomes of it
later. The question counts while it is on the plan or waiting for approval: once it was declined, withdrawn or removed
the assumption is untested again, and can be turned into another. Ruling the assumption out, or removing it, leaves
the question alone. Call what changes something with the team's row held; nothing here commits."""

from __future__ import annotations

from collections.abc import Sequence
from http import HTTPStatus

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.models import Workspace
from . import service
from .models import KnownKind, PlanKnown, PlanQuestion
from .suggested import SHOWN_STATES


def tested_by(db: Session, items: Sequence[PlanKnown]) -> dict[str, PlanQuestion]:
    """The question that tests each of these that has one on the plan or waiting for approval, by the item's id."""
    asked = {item.question_id for item in items if item.question_id}
    if not asked:
        return {}
    rows = db.scalars(select(PlanQuestion).where(PlanQuestion.id.in_(asked), PlanQuestion.state.in_(SHOWN_STATES)))
    shown = {q.id: q for q in rows.all()}
    return {item.id: shown[q_id] for item in items if (q_id := item.question_id) and q_id in shown}


def untested(db: Session, ws: Workspace, known_id: str) -> PlanKnown:
    """An assumption of this team that can be turned into a question, as it is now.

    Raises:
        HTTPException: 404 when the team's plan has no such item; 422 for a fact; 409 for one that is ruled out, or
            that a question on the plan or waiting for approval tests already.
    """
    item = service.get_known(db, ws, known_id)
    if item.kind != KnownKind.ASSUMPTION:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Only an assumption is turned into a question")
    if item.ruled_out_at is not None:
        raise HTTPException(HTTPStatus.CONFLICT, "The assumption has been ruled out")
    if tested_by(db, [item]):
        raise HTTPException(HTTPStatus.CONFLICT, "A question already tests the assumption")
    return item


def test_with(db: Session, item: PlanKnown, q: PlanQuestion) -> None:
    """Record that a stored question tests an assumption."""
    item.question_id = q.id
    db.flush()  # written while the team's row is held, and not at the commit (`suggested.hold`)


def follow(db: Session, old: PlanQuestion, new: PlanQuestion) -> None:
    """Carry an assumption over from a suggested question to the one that took its place."""
    for item in db.scalars(select(PlanKnown).where(PlanKnown.question_id == old.id)).all():
        test_with(db, item, new)
