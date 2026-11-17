"""State checks and live-update notices that every board operation shares.

The board services call these after `core.scoping` has resolved and authorized the objects.
"""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..core.principal import Principal
from ..core.unique import insert_missing
from ..db import utcnow
from ..realtime import publish
from .models import EDITABLE_STATUSES, READ_ONLY_STATUSES, AuthorRole, Investigation, InvestigationMember

STRUCTURE_LOCKED_MSG: Final = "The board is closed; reopen it to change it"
BOARD_CLOSED_MSG: Final = "The board is closed"
# The unique key of a board's members.
MEMBER_KEY: Final = ("investigation_id", "user_id")


def require_editable(inv: Investigation) -> None:
    """Refuse a structural change unless the board is a draft or open.

    Raises:
        HTTPException: 409 when the board is closed or merged.
    """
    if inv.status not in EDITABLE_STATUSES:
        raise HTTPException(HTTPStatus.CONFLICT, STRUCTURE_LOCKED_MSG)


def is_read_only(inv: Investigation) -> bool:
    """Whether the board's content is read-only: it is merged or closed."""
    return inv.status in READ_ONLY_STATUSES


def require_postable(inv: Investigation) -> None:
    """Refuse a change to the board's content (cards, events, observables, evidence).

    Raises:
        HTTPException: 409 when the board is merged or closed.
    """
    if is_read_only(inv):
        raise HTTPException(HTTPStatus.CONFLICT, BOARD_CLOSED_MSG)


def touch(db: Session, inv: Investigation, what: str = "board", **data: object) -> None:
    """Record activity on the board and tell its viewers (`inv:` topic, event `what`) and its
    workspace that it changed (`ws:` topic, event `investigation`, naming the change as `what`:
    pages open on the workspace's other boards skip a card post, which changes nothing they show)."""
    inv.last_activity_at = utcnow()
    publish(db, f"inv:{inv.id}", what, investigation_id=inv.id, **data)
    publish(db, f"ws:{inv.workspace_id}", "investigation", investigation_id=inv.id, what=what)


def ensure_member(db: Session, inv: Investigation, p: Principal) -> None:
    """Add a team member who works on the board to its members, once (also when they post twice at
    the same instant)."""
    if p.is_user and p.in_workspace(inv.workspace_id) and not db.get(InvestigationMember, (inv.id, p.id)):
        add_board_member(db, inv.id, p.id)


def add_board_member(db: Session, inv_id: str, user_id: str) -> None:
    """Make someone a member of a board unless they are one, as one statement, so two requests
    adding them at the same instant add them once (`core.unique`)."""
    insert_missing(db, InvestigationMember, {"investigation_id": inv_id, "user_id": user_id}, key=MEMBER_KEY)


def author_role(p: Principal, inv: Investigation) -> AuthorRole:
    """In what capacity `p` writes on this board; the stream labels the card by it."""
    if p.is_client:
        return AuthorRole.INTEGRATION
    if p.in_workspace(inv.workspace_id):
        return AuthorRole.INVESTIGATOR
    if p.is_intel:
        return AuthorRole.INTEL
    if p.is_gold:
        return AuthorRole.GOLD
    if p.is_management:
        return AuthorRole.MANAGEMENT
    return AuthorRole.SYSTEM
