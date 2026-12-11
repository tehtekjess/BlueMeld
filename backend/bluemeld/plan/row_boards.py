"""The investigation each technical question is worked in (SPEC 2.21), as the investigations change: one that is
unlinked from a question leaves its technical questions, one that retention empties leaves all it works, and a merge
takes them to the investigation that survives.

A technical question that leaves an investigation, for another or for none, takes back the cards its results cite
there; one that goes into another investigation with the one it is in keeps them, as the cards go too. `row_work.py`
says which investigation works one.

The team's row is held, then the investigations, then the technical questions, each kind by id (the order in
`suggested.py`). Nothing here commits, and nobody is told: whoever calls it does that."""

from __future__ import annotations

from collections.abc import Collection, Sequence

from sqlalchemy import ColumnElement, delete, select, tuple_, update
from sqlalchemy.orm import Session

from ..boards.models import Investigation
from ..core.audit import audit
from ..core.locks import lock
from ..core.models import Workspace
from ..core.principal import Principal
from . import suggested
from .row_models import PlanRow, PlanSource, PlanStep, PlanStepCard
from .rows import hold_row

# A question and an investigation, by id.
Pair = tuple[str, str]


def hold_with_board(db: Session, ws: Workspace, row: PlanRow, *, also: Collection[str] = ()) -> None:
    """Take the team's row, then the investigation a technical question is worked in and the ones in `also`, then the
    technical question, and read it again: 404 when it has left the plan. The one it is in is held as well as one it is
    to move to, so whoever takes either of them waits before it takes the technical question."""
    suggested.hold(db, ws)
    db.flush()  # what this request changed already is kept, and not read over
    works = db.scalar(select(PlanRow.investigation_id).where(PlanRow.id == row.id))
    wanted = {inv_id for inv_id in (works, *also) if inv_id is not None}
    of_team = select(Investigation).where(Investigation.id.in_(wanted), Investigation.workspace_id == ws.id)
    for inv in db.scalars(of_team.order_by(Investigation.id)).all():
        lock(db, inv)
    hold_row(db, ws, row)


def put_in(db: Session, p: Principal, ws: Workspace, row: PlanRow, *, inv_id: str | None) -> None:
    """Record which investigation works a technical question, which no longer cites the cards of the one before. Call
    it with the technical question held, and when that changes."""
    row.investigation_id = inv_id
    steps = select(PlanStep.id).join(PlanSource, PlanSource.id == PlanStep.source_id).where(PlanSource.row_id == row.id)
    db.execute(delete(PlanStepCard).where(PlanStepCard.step_id.in_(steps)))
    db.flush()  # written while its rows are held, and not at the commit (`suggested.hold`)
    audit(
        db,
        p,
        "plan.row_worked_in",
        target_type="plan_row",
        target_id=row.id,
        workspace_id=ws.id,
        question_id=row.question_id,
        investigation=inv_id,
    )


def _held(db: Session, which: ColumnElement[bool]) -> Sequence[PlanRow]:
    """These technical questions, taken by id and read as they are now. Call it with their investigations held."""
    rows = select(PlanRow).where(which).order_by(PlanRow.id)
    for row in db.scalars(rows).all():
        lock(db, row)
    return db.scalars(rows.execution_options(populate_existing=True)).all()


def take_off(db: Session, p: Principal, ws: Workspace, pairs: Collection[Pair]) -> None:
    """Take investigations off the technical questions of the questions they are unlinked from. Call it with the
    team's row and the investigations' held."""
    unlinked = tuple_(PlanRow.question_id, PlanRow.investigation_id).in_(pairs)
    for row in _held(db, unlinked):
        put_in(db, p, ws, row, inv_id=None)


def move(db: Session, dup: Investigation, survivor: Investigation) -> None:
    """Take the technical questions a duplicate works to the investigation that survives its merge. Call it with both
    investigations' rows held."""
    _send(db, dup.id, survivor.id)


def clear(db: Session, inv_id: str) -> int:
    """Take an investigation that retention empties off every technical question it works; how many those were. Call it
    with the investigation's row held."""
    return _send(db, inv_id, None)


def _send(db: Session, inv_id: str, to: str | None) -> int:
    """Take every technical question from an investigation to another, or to none; how many those were."""
    ids = [row.id for row in _held(db, PlanRow.investigation_id == inv_id)]
    db.execute(update(PlanRow).where(PlanRow.id.in_(ids)).values(investigation_id=to))
    return len(ids)
