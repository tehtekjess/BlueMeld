"""What the retention sweep (`worker.retention_sweep`) leaves of a closed board past its retention
(SPEC 3.6).

Everything on the board goes, except its TTP reports with an accepted version: an accepted version
is the record Management received, so it stays. A version cannot stand alone: it belongs to its
report, and the report to its board, by foreign keys that cascade. So a board holding such a report
keeps its row (closed, its own text cleared) and those reports, with all their versions, reviews and
gaps; its cards (with their edit history), events, evidence, observable links, members, hypotheses,
remediations, requests, links and other reports go. A board holding none is deleted whole, as before.

A technical question on the team's plan that the board worked is the plan's, and not part of the board: it stays, worked
in no investigation, and its results no longer cite the board's cards.

The coach's exchange log (`agent_messages`) names its board by id only, with no foreign key, so
neither the cascade nor `_board_columns` reaches it: `delete_unlinked` removes it in both cases. (The
map agent's rows name no board: they belong to an environment upload.)
"""

from __future__ import annotations

from collections.abc import Collection
from typing import Any, Final

from sqlalchemy import Column, ColumnElement, Delete, and_, delete, exists, select
from sqlalchemy.orm import Session

from .agents.models import AgentMessage
from .boards.models import Card, Investigation, InvestigationStatus
from .models import METADATA
from .plan import row_boards
from .plan.row_models import PlanRow
from .reports.models import Version, VersionState
from .ttp.models import TTPReport

# The foreign key that makes a row part of a board.
BOARD_KEY: Final = f"{Investigation.__tablename__}.id"
# Tables whose rows a kept board's emptying leaves, or leaves some of: its own, its reports (chosen by `kept_reports`),
# and the plan's technical questions.
NOT_SWEPT: Final = frozenset({Investigation.__tablename__, TTPReport.__tablename__, PlanRow.__tablename__})
# The board's own text, cleared on a board that is kept for its reports.
BOARD_TEXT: Final = ("summary", "management_summary", "assessment")


def kept_reports(db: Session, inv_id: str) -> list[str]:
    """The ids of the board's TTP reports that have an accepted version, in number order."""
    return list(
        db.scalars(
            select(TTPReport.id)
            .where(
                TTPReport.investigation_id == inv_id,
                TTPReport.id.in_(select(Version.ttp_report_id).where(Version.state == VersionState.ACCEPTED)),
            )
            .order_by(TTPReport.number)
        ).all()
    )


def emptied() -> ColumnElement[bool]:
    """WHERE clause: the boards a sweep has emptied and kept for their reports. They are the closed ones with no card:
    closing a board posts one, and only a sweep takes the cards of a closed board away."""
    return and_(
        Investigation.status == InvestigationStatus.CLOSED, ~exists().where(Card.investigation_id == Investigation.id)
    )


def _board_columns() -> list[Column[Any]]:
    """Every column that makes a row part of a board, in an order that deletes rows before the rows
    they point at (so no foreign key stops a deletion); what the tables in NOT_SWEPT hold is left to
    the caller."""
    return [
        column
        for table in reversed(METADATA.sorted_tables)
        if table.name not in NOT_SWEPT
        for column in table.columns
        if any(fk.target_fullname == BOARD_KEY for fk in column.foreign_keys)
    ]


def _deleted(db: Session, stmt: Delete) -> int:
    """Run the DELETE; returns how many rows it removed."""
    return int(db.execute(stmt).rowcount)  # type: ignore[attr-defined]  # a DELETE's result is a CursorResult


def delete_unlinked(db: Session, inv_id: str) -> int:
    """Delete the rows that name the board without a foreign key, which deleting the board would leave
    behind: its agent exchange log. Returns how many went."""
    return _deleted(db, delete(AgentMessage).where(AgentMessage.investigation_id == inv_id))


def _clear_text(inv: Investigation) -> int:
    """Clear the board's own text; returns how many fields had any."""
    had = [field for field in BOARD_TEXT if getattr(inv, field)]
    for field in had:
        setattr(inv, field, "")
    inv.assessment_confidence = None
    return len(had)


def empty_board(db: Session, inv: Investigation, *, keep: Collection[str]) -> int:
    """Delete everything that is part of the board except the reports in `keep`, take it off the plan's
    technical questions, and clear its own text; the board's row stays, closed. Evidence objects in
    storage are the caller's. Call it with the board's row held.

    Returns:
        How many rows went or were taken off it, and fields were cleared: 0 when an earlier sweep
        emptied the board and nothing has been added since.
    """
    worked = row_boards.clear(db, inv.id)
    others = delete(TTPReport).where(TTPReport.investigation_id == inv.id, TTPReport.id.not_in(list(keep)))
    removed = _deleted(db, others)
    removed += sum(_deleted(db, delete(column.table).where(column == inv.id)) for column in _board_columns())
    return worked + removed + delete_unlinked(db, inv.id) + _clear_text(inv)
