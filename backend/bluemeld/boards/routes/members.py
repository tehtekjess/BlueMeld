"""Board routes for the people on a board: its members, and who has it open right now."""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...core.models import AccessMode
from ...core.principal import Principal, current_principal, writable_when_archived
from ...core.scoping import get_investigation
from ...db import get_db
from ...realtime import publish
from .. import service
from ..views import Member, board_header

router = APIRouter()


@router.get("/investigations/{inv_id}/members")
def list_members(inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[Member]:
    """The people working on the board."""
    inv = get_investigation(db, p, inv_id)
    return board_header(db, p, inv)["members"]


class MemberIn(BaseModel):
    """Someone from the board's workspace."""

    user_id: str


@router.post("/investigations/{inv_id}/members")
def add_member(
    inv_id: str, body: MemberIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """A lead adds someone from the workspace to the board (422 for anyone else)."""
    inv = get_investigation(db, p, inv_id, AccessMode.LEAD)
    service.add_member(db, inv, body.user_id)
    db.commit()
    return {"ok": True}


@router.delete("/investigations/{inv_id}/members/{user_id}")
def remove_member(
    inv_id: str, user_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """A lead takes someone off the board."""
    inv = get_investigation(db, p, inv_id, AccessMode.LEAD)
    service.remove_member(db, inv, user_id)
    db.commit()
    return {"ok": True}


# ---- presence (card-level locking lives on cards) -----------------------------------------


class PresenceIn(BaseModel):
    """The card the caller is on, if any."""

    card_id: str | None = None


@router.post("/investigations/{inv_id}/presence")
@writable_when_archived  # it stores nothing: who is on the board lives in memory
def presence(
    inv_id: str,
    body: PresenceIn = Body(default=PresenceIn()),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> list[service.Presence]:
    """The board page's heartbeat: the caller is on the board (on `card_id`). Returns everyone
    there; the board's viewers are told when that changes."""
    inv = get_investigation(db, p, inv_id)
    people, changed = service.heartbeat(inv.id, p, body.card_id)
    if changed:
        publish(db, f"inv:{inv.id}", "presence", people=people)
        db.commit()
    return people


@router.get("/investigations/{inv_id}/presence")
def get_presence(
    inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[service.Presence]:
    """Everyone who has the board open, and the card each is on."""
    inv = get_investigation(db, p, inv_id)
    return service.present(inv.id)
