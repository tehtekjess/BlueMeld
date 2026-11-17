"""An investigation's observables: the tag menu's confirm, editing a confirmed observable's link,
and untagging."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...boards import service as board_service
from ...boards.models import Card, Evidence, Investigation
from ...core.principal import Principal, current_principal
from ...core.scoping import get_investigation, not_found
from ...db import get_db
from .. import service, views
from ..models import MARKS, InvestigationObservable, Observable

router = APIRouter()


class TagIn(BaseModel):
    """An observable to confirm on the board; with a card and a span, the text tagged on that card."""

    type: str
    value: str
    subtype: str | None = None
    mark: str | None = "observed"
    evidence_ids: list[str] = []
    ioc: bool = False
    note: str | None = None
    card_id: str | None = None
    start: int | None = None
    end: int | None = None
    text: str | None = None  # the selected text, when tagging a span of a card


class LinkPatch(BaseModel):
    """Changes to a confirmed observable: how it got onto the board, its evidence, note, subtype."""

    mark: str | None = None
    evidence_ids: list[str] | None = None
    note: str | None = None
    subtype: str | None = None


def _check_evidence(db: Session, inv: Investigation, ids: list[str]) -> list[str]:
    for i in ids:
        e = db.get(Evidence, i)
        if not e or e.investigation_id != inv.id:
            raise HTTPException(422, f"Evidence {i} is not on this board")
    return ids


def _one(db: Session, p: Principal, inv: Investigation, obs_id: str) -> dict[str, Any]:
    return next((o for o in views.for_investigation(db, p, inv.id) if o["id"] == obs_id), None) or {}


def _tagged_span(db: Session, inv: Investigation, body: TagIn) -> tuple[tuple[int, int] | None, str | None]:
    """The span tagged on the body's card, and the card's text there; (None, body.text) without
    one. 422 for a card not on the board or a span outside it."""
    if not body.card_id:
        return None, body.text
    card = db.get(Card, body.card_id)
    if not card or card.investigation_id != inv.id or card.deleted_at:
        raise HTTPException(422, "That card is not on this board")
    if body.start is None or body.end is None:
        return None, body.text
    text = board_service.card_text(db, card)
    if not 0 <= body.start < body.end <= len(text):
        raise HTTPException(422, "The span is outside the card")
    return (body.start, body.end), text[body.start : body.end]


def _apply_link_patch(db: Session, inv: Investigation, link: InvestigationObservable, body: LinkPatch) -> None:
    if body.mark is not None and body.mark in MARKS:
        link.mark = body.mark
    if body.evidence_ids is not None:
        link.evidence_ids = _check_evidence(db, inv, body.evidence_ids)
    if body.note is not None:
        link.note = body.note
    if body.subtype is not None:
        o = db.get(Observable, link.observable_id)
        assert o is not None  # nosec B101  # the board's link to it exists, and links cascade with the observable
        service.set_subtype(db, inv, o, body.subtype)


@router.get("/investigations/{inv_id}/observables")
def list_observables(
    inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    """The board's confirmed observables, in the order they were added."""
    inv = get_investigation(db, p, inv_id, scope="observables:read")
    return views.for_investigation(db, p, inv.id)


@router.post("/investigations/{inv_id}/observables")
def tag_observable(
    inv_id: str, body: TagIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Confirm an observable on the board. With a card span this is the tag menu: the span
    becomes a manual chip that survives edits and re-extraction."""
    inv = get_investigation(db, p, inv_id, "team")
    _check_evidence(db, inv, body.evidence_ids)
    span, text = _tagged_span(db, inv, body)
    link = board_service.confirm_observable(
        db,
        p,
        inv,
        type_=body.type,
        value=body.value,
        subtype=body.subtype,
        mark=body.mark,
        evidence_ids=body.evidence_ids,
        ioc=body.ioc,
        card_id=body.card_id,
        span=span,
        text=text,
        note=body.note,
    )
    db.commit()
    return _one(db, p, inv, link.observable_id)


@router.patch("/investigations/{inv_id}/observables/{obs_id}")
def patch_link(
    inv_id: str,
    obs_id: str,
    *,
    body: LinkPatch,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Change how a confirmed observable got onto the board, its evidence, its note, or its
    subtype (which also retypes its chips on this board's cards)."""
    inv = get_investigation(db, p, inv_id, "team")
    board_service.require_postable(inv)
    link = service.find_link(db, inv.id, obs_id)
    if not link:
        raise not_found("That observable is not on this board")
    _apply_link_patch(db, inv, link, body)
    board_service.touch(db, inv, "observables")
    db.commit()
    return _one(db, p, inv, obs_id)


@router.delete("/investigations/{inv_id}/observables/{obs_id}")
def untag(
    inv_id: str, obs_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """Take an observable off the board, with the chips tagged by hand for it."""
    inv = get_investigation(db, p, inv_id, "team")
    board_service.remove_observable(db, inv, obs_id)
    db.commit()
    return {"ok": True}
