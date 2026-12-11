"""The cards that what came of a query or an action cites (SPEC 2.21): the evidence for a result, on the investigation
that works its technical question. The team and the Intel cell choose them. Nothing here commits."""

from __future__ import annotations

from collections.abc import Collection
from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..boards.models import Card
from ..core.audit import audit
from ..core.locks import lock
from ..core.models import Workspace
from ..core.principal import Principal
from ..core.scoping import not_found
from ..core.unique import insert_missing
from . import service
from .links import Change
from .row_boards import hold_with_board
from .row_models import PlanRow, PlanStep, PlanStepCard
from .rows import row_of

# The unique key of a card a result cites.
CITED_KEY: Final = ("step_id", "card_id")


def cite(db: Session, p: Principal, ws: Workspace, step: PlanStep, *, change: Change) -> PlanRow:
    """Cite cards as what came of a query or an action, and leave others out. One that is already so is left as it is,
    and so is a card to leave out that isn't cited, or has been deleted since.

    Returns:
        The technical question it is on.

    Raises:
        HTTPException: 403 for anyone but the team and the Intel cell; 404 when the query or its technical question is
            gone, and for a card to cite that is not on the investigation that works it, or is deleted; 409 when no
            investigation works it; 422 for a card that is named both ways.
    """
    service.require_worker(db, p, ws)
    if change.add & change.remove:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, "Choose whether to cite each card or to leave it out, and not both"
        )
    row = row_of(db, step)
    hold_with_board(db, ws, row)
    lock(db, step)
    if db.get(PlanStep, step.id, populate_existing=True) is None:
        raise not_found("The query or action was not found")
    _require_citable(db, row, change.add)
    added = [card_id for card_id in sorted(change.add) if _add(db, p, step, card_id)]
    removed = [card_id for card_id in sorted(change.remove) if _remove(db, step, card_id)]
    if added or removed:
        _record(db, p, ws, step, row=row, change=Change.of(added, removed))
    return row


def _require_citable(db: Session, row: PlanRow, card_ids: Collection[str]) -> None:
    """Refuse cards that aren't on the investigation that works a technical question."""
    if row.investigation_id is None:
        raise HTTPException(HTTPStatus.CONFLICT, "Say which investigation works it first")
    on_board = select(Card.id).where(
        Card.id.in_(card_ids), Card.investigation_id == row.investigation_id, Card.deleted_at.is_(None)
    )
    if len(db.scalars(on_board).all()) != len(card_ids):
        raise not_found("The card was not found")


def _add(db: Session, p: Principal, step: PlanStep, card_id: str) -> bool:
    """Cite a card; whether it wasn't cited already."""
    values = {**dict(zip(CITED_KEY, (step.id, card_id))), "org_id": p.org_id}
    return insert_missing(db, PlanStepCard, values, key=CITED_KEY)


def _remove(db: Session, step: PlanStep, card_id: str) -> bool:
    """Leave a card out; whether it was cited."""
    cited = PlanStepCard.step_id == step.id, PlanStepCard.card_id == card_id
    if db.scalar(select(PlanStepCard.card_id).where(*cited)) is None:
        return False
    db.execute(delete(PlanStepCard).where(*cited))
    return True


def _record(db: Session, p: Principal, ws: Workspace, step: PlanStep, *, row: PlanRow, change: Change) -> None:
    """Audit what a result cites now and no longer does, and tell those who read the plan."""
    audit(
        db,
        p,
        "plan.result_cited",
        target_type="plan_step",
        target_id=step.id,
        workspace_id=ws.id,
        row_id=row.id,
        investigation=row.investigation_id,
        added=sorted(change.add),
        removed=sorted(change.remove),
    )
    service.announce(db, ws.id)
