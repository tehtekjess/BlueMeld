"""Board routes between boards: links, consolidation (merge), and adjacency."""

from __future__ import annotations

from http import HTTPStatus

from fastapi import APIRouter, Depends, HTTPException, Path
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and FastAPI turns a route's
# return annotation into its response model.
from typing_extensions import TypedDict

from ...core.models import ApiScope
from ...core.principal import Principal, current_principal
from ...core.scoping import get_investigation, not_found, require, require_scope
from ...db import MAX_INTEGER, get_db
from .. import adjacency, service
from ..models import Investigation, InvestigationLink, LinkRelation
from ..views import ADJACENT_LIMIT

router = APIRouter()


class BoardLinkIn(BaseModel):
    """The board to link to, by id or by number in the same workspace, and how they relate."""

    to_id: str | None = None
    to_number: int | None = Field(None, ge=1, le=MAX_INTEGER)
    relation: str = "related"
    note: str = ""


def _linking_board(db: Session, p: Principal, inv_id: str) -> Investigation:
    """The board a link starts from: the team's or Intel's, or a client's with `links:write`."""
    if p.is_client:
        require_scope(p, ApiScope.LINKS_WRITE)
        return get_investigation(db, p, inv_id)
    inv = get_investigation(db, p, inv_id)
    require(p.in_workspace(inv.workspace_id) or p.is_intel, "Only the team or Intel can link boards")
    return inv


def _board_named(db: Session, p: Principal, inv: Investigation, body: BoardLinkIn) -> Investigation:
    if body.to_id:
        return get_investigation(db, p, body.to_id)
    if body.to_number is None:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, "Give the board to link to: its id (to_id) or its number (to_number)"
        )
    other = db.scalar(
        select(Investigation).where(
            Investigation.workspace_id == inv.workspace_id, Investigation.number == body.to_number
        )
    )
    if not other:
        raise not_found("There is no board with that number")
    return other


def _link_target(db: Session, p: Principal, inv: Investigation, body: BoardLinkIn) -> Investigation:
    """The board to link to. People outside Intel link only within their workspace; a board
    elsewhere is not found."""
    other = _board_named(db, p, inv, body)
    if p.is_user and not p.is_intel and other.workspace_id != inv.workspace_id:
        raise not_found("The investigation was not found")
    return other


@router.post("/investigations/{inv_id}/links", status_code=201)
def add_link(
    inv_id: str, body: BoardLinkIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool | int | str]:
    """Link the board to another one (the team, Intel, or a client with `links:write`). A
    `duplicate_of` link consolidates this board into the other one instead."""
    inv = _linking_board(db, p, inv_id)
    other = _link_target(db, p, inv, body)
    if body.relation == LinkRelation.DUPLICATE_OF:
        service.merge_into(db, p, inv, other, note=body.note)
        db.commit()
        return {"ok": True, "merged": True}
    link = service.add_link(db, p, inv, other, relation=body.relation, note=body.note)
    db.commit()
    return {"id": link.id, "relation": link.relation, "to_id": other.id}


@router.delete("/links/{link_id}")
def delete_link(
    link_id: int = Path(ge=1, le=MAX_INTEGER), p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """Remove a link (the team or Intel). A merge's link cannot be removed (409)."""
    link = db.get(InvestigationLink, link_id)
    if not link:
        raise not_found("The link was not found")
    inv = get_investigation(db, p, link.from_id)
    require(p.in_workspace(inv.workspace_id) or p.is_intel)
    service.delete_link(db, p, inv, link)
    db.commit()
    return {"ok": True}


class MergeIn(BaseModel):
    """The board that survives the merge, and a note for the link."""

    into_id: str
    note: str = ""


class MergeOut(TypedDict):
    """The board merged into, and what moved with the duplicate's TTP reports."""

    ok: bool
    into: str
    ttp_reports_moved: int
    likely_duplicate_ttps: list[str]


@router.post("/investigations/{inv_id}/merge")
def merge(
    inv_id: str, body: MergeIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> MergeOut:
    """Consolidate this board into `into_id` (a lead or Intel): everything on it moves, and it
    keeps a pointer and a permanent link."""
    inv = get_investigation(db, p, inv_id)
    require(p.is_lead(inv.workspace_id) or p.is_intel, "Only a lead or Intel can merge")
    other = get_investigation(db, p, body.into_id)
    out = service.merge_into(db, p, inv, other, note=body.note)
    db.commit()
    return {"ok": True, "into": other.id, **out}


@router.get("/investigations/{inv_id}/adjacent")
def adjacent(
    inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[adjacency.Adjacent]:
    """Boards in this workspace sharing a system or a meaningful observable, best first."""
    inv = get_investigation(db, p, inv_id)
    require(p.in_workspace(inv.workspace_id) or p.is_intel, "Adjacency is for the team and Intel")
    return adjacency.adjacent(db, inv, limit=ADJACENT_LIMIT)


@router.get("/investigations/{inv_id}/adjacent/{other_id}/peek")
def peek(
    inv_id: str, other_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> service.Peek:
    """Only the overlap with another board: its events on the shared systems, its cards that
    mention the shared observables, and its TTP reports there."""
    inv = get_investigation(db, p, inv_id)
    require(p.in_workspace(inv.workspace_id) or p.is_intel, "Adjacency is for the team and Intel")
    other = get_investigation(db, p, other_id)
    if other.workspace_id != inv.workspace_id:
        raise not_found("The investigation was not found")
    return service.peek(db, inv, other)
