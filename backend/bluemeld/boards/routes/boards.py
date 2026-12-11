"""Board routes for one board as a whole: its header, editing it, closing and reopening it, its
legal hold, and the versions of the TTP reports it originated."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Depends
from pydantic import BaseModel, StrictBool
from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and FastAPI turns a route's
# return annotation into its response model.
from typing_extensions import TypedDict

from ...core.models import AccessMode
from ...core.principal import Principal, current_principal, refuse_while_archived, writable_when_archived
from ...core.scoping import get_investigation, reads_whole_board, require
from ...db import get_db
from ...plan import links as plan_links
from ...plan.access import get_board_of_team
from ...plan.link_fields import PlanLinksIn
from ...reports.models import Version, VersionState
from ...serialize import iso, names_for, ser_version
from ...ttp.models import TTPReport
from .. import holds, service
from ..views import BoardHeader, board_header

router = APIRouter()


@router.get("/investigations/{inv_id}")
def get_board(inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> BoardHeader:
    """The board page's header: the investigation, its team, links, latest hypothesis, TTP
    report counts, open requests, the caller's permissions and the coach's state."""
    inv = get_investigation(db, p, inv_id)
    return board_header(db, p, inv)


class PatchInvestigationIn(BaseModel):
    """Changes to a board; a missing field is left as it is."""

    title: str | None = None
    origin: str | None = None
    status: str | None = None  # draft -> open only
    summary: str | None = None
    management_summary: str | None = None
    assessment: str | None = None
    assessment_confidence: str | None = None


@router.patch("/investigations/{inv_id}")
def patch_investigation(
    inv_id: str, body: PatchInvestigationIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> BoardHeader:
    """Edit the board (the team). Its title, texts and assessment confidence are read-only once
    it is closed (409); `status: open` opens a draft; a null `assessment_confidence` clears it.
    Returns the board's header."""
    inv = get_investigation(db, p, inv_id, AccessMode.TEAM)
    service.update_investigation(db, p, inv, **body.model_dump(exclude_unset=True))
    service.touch(db, inv, "board")
    db.commit()
    return board_header(db, p, inv)


class CloseIn(BaseModel):
    """Why the board is closed, shown on its stream; and which questions on the team's plan it served, so it is linked
    to these and unlinked from those (left out: its links stay as they are)."""

    reason: str = ""
    plan_questions: PlanLinksIn | None = None


@router.post("/investigations/{inv_id}/close")
def close_investigation(
    inv_id: str,
    body: CloseIn = Body(default=CloseIn()),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> BoardHeader:
    """A lead closes the board; its TTP reports carry on (a return reopens it). It may say which questions on the
    team's plan the board served; one that can't be linked refuses the closing too."""
    inv = get_investigation(db, p, inv_id, AccessMode.LEAD)
    if body.plan_questions is not None:
        _, ws = get_board_of_team(db, p, inv_id)
        plan_links.change_for_board(db, p, ws, inv, change=body.plan_questions.change())
    service.close_investigation(db, p, inv, reason=body.reason)
    db.commit()
    return board_header(db, p, inv)


@router.post("/investigations/{inv_id}/reopen")
def reopen_investigation(
    inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> BoardHeader:
    """A lead reopens a closed board (409 for any other). Returns the board's header."""
    inv = get_investigation(db, p, inv_id, AccessMode.LEAD)
    service.reopen_investigation(db, p, inv)
    db.commit()
    return board_header(db, p, inv)


class LegalHoldIn(BaseModel):
    """Whether the board is to be on legal hold."""

    legal_hold: StrictBool


class LegalHoldOut(TypedDict):
    """A board's legal hold: whether it is on, who placed it and when (empty while it is off)."""

    id: str
    legal_hold: bool
    legal_hold_by_name: str | None
    legal_hold_at: str | None


@router.put("/investigations/{inv_id}/legal-hold")
@writable_when_archived
def put_legal_hold(
    inv_id: str, body: LegalHoldIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> LegalHoldOut:
    """Place the board on legal hold, or lift it: a lead of its team, or an admin. While it is on,
    retention keeps the board and its evidence can't be tombstoned. Audited; a merged board is 409.
    While the incident is archived only an admin may (anyone else: 409, as for any change)."""
    if not holds.holds_while_archived(p):
        refuse_while_archived(db, p)
    inv = holds.get_holdable(db, p, inv_id)
    holds.set_legal_hold(db, p, inv, on=body.legal_hold)
    db.commit()
    names = names_for(db, [inv.legal_hold_by])
    return {
        "id": inv.id,
        "legal_hold": inv.legal_hold,
        "legal_hold_by_name": names.get(inv.legal_hold_by or ""),
        "legal_hold_at": iso(inv.legal_hold_at),
    }


@router.get("/investigations/{inv_id}/versions")
def board_versions(
    inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    """Versions of the TTP reports that originate on this board. Gold and executors, who read a
    board only for a question or a task, get 403: they never see TTP reports or versions."""
    inv = get_investigation(db, p, inv_id)
    require(reads_whole_board(p, inv), "A board's versions are for its team and the Intel cell")
    rows = db.scalars(
        select(Version)
        .join(TTPReport, TTPReport.id == Version.ttp_report_id)
        .where(TTPReport.investigation_id == inv.id, Version.state != VersionState.SUPERSEDED)
        .order_by(Version.created_at.desc(), Version.id.desc())
    ).all()
    names = names_for(db, [v.created_by for v in rows] + [v.accepted_by for v in rows])
    return [ser_version(v, names) for v in rows]
