"""What every team edit to a TTP report shares: who may make it, and what it refreshes (the
report's timestamp, the gaps a Check stored, and the origin board's live view)."""

from __future__ import annotations

from typing import Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Investigation
from ..boards.service import require_postable, touch
from ..core.principal import Principal
from ..db import utcnow
from ..reports import gate
from ..reports.models import ReviewGap
from .constants import TEAM_GAP_SOURCES
from .form import compute_gaps, form
from .models import EDITABLE, TTPReport

UNDER_REVIEW_MESSAGE: Final = (
    "The report is under review or accepted; the team edits it when it is returned or reopened"
)


def require_team_edit(db: Session, p: Principal, t: TTPReport) -> None:
    """Refuse a team edit unless the caller is on the report's team, the report is a draft or
    returned, and its board is open.

    Raises:
        HTTPException: 403 for a caller outside the team; 409 when the report is under review
            or accepted, or its board is closed or merged.
    """
    if not p.in_workspace(t.workspace_id):
        raise HTTPException(403, "Only the workspace's hunters edit this report")
    if t.status not in EDITABLE:
        raise HTTPException(409, UNDER_REVIEW_MESSAGE)
    require_open_board(db, t)


def require_open_board(db: Session, t: TTPReport) -> None:
    """Refuse a team edit to a report whose board is closed or merged: the report is part of the
    board's content, which is read-only then (as on the board page).

    Raises:
        HTTPException: 409 when the board is closed or merged.
    """
    require_postable(db.get_one(Investigation, t.investigation_id))


def refresh_stored_gaps(db: Session, t: TTPReport) -> None:
    """Gaps stored by Check or a failed Submit close as soon as an edit fills them, so "Before
    you submit" never lists a satisfied item as blocking."""
    if t.status not in EDITABLE:
        return
    db.flush()
    open_gap = db.scalar(
        select(ReviewGap.id)
        .where(ReviewGap.ttp_report_id == t.id, ReviewGap.source.in_(TEAM_GAP_SOURCES), ReviewGap.open.is_(True))
        .limit(1)
    )
    if open_gap is None:
        return
    gate.close_satisfied(db, t, compute_gaps(db, t, form(db, t)), TEAM_GAP_SOURCES)


def touch_ttp(db: Session, t: TTPReport, what: str = "ttp") -> None:
    """Record an edit: bump the report's timestamp, close the stored gaps it fills, and touch the
    origin board (`what` changed) so its live view refreshes."""
    t.updated_at = utcnow()
    refresh_stored_gaps(db, t)
    inv = db.get(Investigation, t.investigation_id)
    if inv:
        touch(db, inv, what, ttp_report_id=t.id)
