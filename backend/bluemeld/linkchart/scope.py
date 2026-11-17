"""What the link chart covers: a workspace's open and closed boards, now or as they stood at a
moment in the past. Every part of the chart (`connections`, `groups`, `board_entries`) works
within one scope."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Investigation, InvestigationStatus
from ..core.models import Workspace


def existed_at(when: datetime | None, at: datetime | None) -> bool:
    """Whether something stamped `when` was already there at `at` (None: now, when everything is)."""
    return at is None or (when is not None and when <= at)


@dataclass(frozen=True)
class ChartScope:
    """The boards on a workspace's chart, at `at` (None: now)."""

    ws: Workspace
    at: datetime | None
    boards: Sequence[Investigation]
    board_ids: list[str]
    by_id: Mapping[str, Investigation]

    def existed(self, when: datetime | None) -> bool:
        """Whether something stamped `when` was already there at the chart's moment."""
        return existed_at(when, self.at)


def load_scope(db: Session, ws: Workspace, at: datetime | None = None) -> ChartScope:
    """The workspace's open and closed boards that were opened by `at`."""
    rows = db.scalars(
        select(Investigation)
        .where(
            Investigation.workspace_id == ws.id,
            Investigation.status.in_((InvestigationStatus.OPEN, InvestigationStatus.CLOSED)),
        )
        .order_by(Investigation.number)
    ).all()
    boards = [i for i in rows if existed_at(i.opened_at, at)]
    return ChartScope(ws=ws, at=at, boards=boards, board_ids=[i.id for i in boards], by_id={i.id: i for i in boards})
