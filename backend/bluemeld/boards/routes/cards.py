"""Board routes for the stream's cards: listing, posting, editing, locking, deleting, a card's edit
history, and promoting a card's text to evidence."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from http import HTTPStatus
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and FastAPI turns a route's
# return annotation into its response model.
from typing_extensions import NotRequired

from ...agents.coach import detect_mention, request_coach
from ...core.models import AccessMode
from ...core.principal import Principal, current_principal
from ...core.scoping import get_card, get_investigation, readable_evidence, require
from ...db import UTCTime, get_db, utcnow
from ...realtime import publish
from ...reports.live_cards import withheld_card, withholds_text
from ...serialize import CardOut, EvidenceOut, OkOut, chips_for_cards, iso, names_for, ser_card, ser_evidence
from .. import service
from ..constants import PLATFORM_MAX_CHARS
from ..history import CardHistoryOut, card_history, forget_history, get_card_history
from ..models import TEAM_CARD_KINDS, Card, CardKind, Evidence, Investigation
from ..searches import Search, TimeSpan
from ..views import card_out

router = APIRouter()


@router.get("/investigations/{inv_id}/cards")
def list_cards(
    inv_id: str, since: datetime | None = None, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[CardOut]:
    """The board's live cards, oldest first, with their chips and evidence; with `since`, only
    those changed after it. A card that is text evidence the caller may not see comes without its
    text (Gold and executors: evidence no task of theirs cites)."""
    inv = get_investigation(db, p, inv_id)
    stmt = select(Card).where(Card.investigation_id == inv.id, Card.deleted_at.is_(None))
    if since:
        stmt = stmt.where(Card.updated_at > since)
    cards = db.scalars(stmt.order_by(Card.created_at, Card.id)).all()
    chips = chips_for_cards(db, inv.id, [c.id for c in cards])
    evs, unseen_text = _cards_evidence(db, p, inv, cards)
    names = names_for(db, [c.author_id for c in cards] + [c.locked_by for c in cards])
    now = utcnow()
    return [
        (
            withheld_card(c, names)
            if c.evidence_id in unseen_text
            else ser_card(c, chips.get(c.id, []), names, evs.get(c.evidence_id or ""), now=now)
        )
        for c in cards
    ]


def _cards_evidence(
    db: Session, p: Principal, inv: Investigation, cards: Sequence[Card]
) -> tuple[dict[str, Evidence], set[str]]:
    """The evidence the cards carry that the caller may see, by id, and the ids of the text evidence
    it may not (Gold and executors see only what their tasks cite)."""
    readable = readable_evidence(db, p, inv)
    ids = [c.evidence_id for c in cards if c.evidence_id]
    rows = db.scalars(select(Evidence).where(Evidence.id.in_(ids))).all()
    seen = {e.id: e for e in rows if readable is None or e.id in readable}
    return seen, {e.id for e in rows if e.id not in seen and withholds_text(e)}


class CardIn(BaseModel):
    """A new card. `kind` is note, excerpt or query; `ttp_report_id` anchors it to a report."""

    body: str = ""
    kind: str = "note"
    reply_to_id: str | None = None
    tags: list[str] = []
    meta: dict[str, Any] = {}  # a query card's {platform}
    ttp_report_id: str | None = None


class CardCreated(CardOut):
    """A new card, and why an @coach request in it did not run."""

    coach_skipped: NotRequired[str]


def _card_kind(p: Principal, inv: Investigation, requested: str) -> str:
    """The kind the caller's card is posted as: the team's choice (a note, excerpt or query; any
    other kind it asks for is posted as a note), or `intel` for the Intel cell.

    Raises:
        HTTPException: 403 for anyone else.
    """
    if p.in_workspace(inv.workspace_id):
        return requested if requested in TEAM_CARD_KINDS else CardKind.NOTE
    if p.is_intel:
        return CardKind.INTEL
    raise HTTPException(HTTPStatus.FORBIDDEN, "Only the team and the Intel cell post to a board")


def _query_meta(kind: str, meta: dict[str, Any]) -> dict[str, Any] | None:
    """A query card keeps the platform it was run on; other cards keep no meta."""
    if kind != CardKind.QUERY or not meta:
        return None
    return {"platform": str(meta.get("platform", ""))[:PLATFORM_MAX_CHARS]}


def _ask_coach_if_mentioned(db: Session, p: Principal, inv: Investigation, card: Card) -> str | None:
    """Ask the coach when the card mentions @coach; returns why the coach was skipped, if it was.

    The card always saves: a coach that is paused or rate limited is skipped, and the reply says
    why so the composer can tell the author.
    """
    if not detect_mention(card.body):
        return None
    try:
        request_coach(db, p, inv, "on_demand", message=card.body, extra={"reply_to_id": card.id})
    except HTTPException as e:
        return str(e.detail)
    return None


# response_model=None: FastAPI would validate the union against whichever shape fits first.
@router.post("/investigations/{inv_id}/cards", status_code=201, response_model=None)
def create_card(
    inv_id: str, body: CardIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CardOut | CardCreated:
    """Post a card. The team posts notes, excerpts and queries (and holds the new card's edit
    lock); the Intel cell posts intel cards. A team card that mentions @coach asks the coach;
    when the coach cannot answer, the card still saves and `coach_skipped` says why."""
    inv = get_investigation(db, p, inv_id)
    kind = _card_kind(p, inv, body.kind)
    card = service.post_card(
        db,
        p,
        inv,
        body.body,
        kind=kind,
        reply_to_id=body.reply_to_id,
        ttp_report_id=body.ttp_report_id,
        tags=body.tags,
        meta=_query_meta(kind, body.meta),
    )
    coach_skipped: str | None = None
    if p.in_workspace(inv.workspace_id):
        service.lock_posted_card(db, p, card)
        coach_skipped = _ask_coach_if_mentioned(db, p, inv, card)
    db.commit()
    out = card_out(db, card)
    if coach_skipped:
        return {**out, "coach_skipped": coach_skipped}
    return out


class SearchIn(BaseModel):
    """A query card's search details: the time span it searched (either end may be missing) and a
    link to the search (http or https; "" for none)."""

    span_from: UTCTime | None = None
    span_to: UTCTime | None = None
    link: str = ""  # its limit counts once it is trimmed (`searches.checked_link`)


class CardPatch(BaseModel):
    """Changes to a card; a missing field is left as it is. `search` replaces a query card's search
    details."""

    body: str | None = None
    pinned: bool | None = None
    tags: list[str] | None = None
    search: SearchIn | None = None


@router.patch("/cards/{card_id}")
def patch_card(
    card_id: str, body: CardPatch, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CardOut:
    """Edit a card: its author changes its text (and a query card's time span and link), the team
    pins and tags it (and the Intel author edits its intel card). A new body takes the edit lock
    (409 while someone else holds it); an evidence card's body cannot change (409)."""
    card, inv = get_card(db, p, card_id)
    if not (p.in_workspace(inv.workspace_id) or (p.is_intel and card.author_id == p.id)):
        raise HTTPException(HTTPStatus.FORBIDDEN, "You are not allowed to do this")
    search = Search(TimeSpan(body.search.span_from, body.search.span_to), body.search.link) if body.search else None
    service.update_card(db, p, inv, card, body=body.body, pinned=body.pinned, tags=body.tags, search=search)
    db.commit()
    return card_out(db, card)


class LockIn(BaseModel):
    """`writing`: the composer, still writing the card it posted, keeps its lock. The lock call of the
    card editor (no body) begins an editing session even on the lock taken when the card was posted."""

    writing: bool = False


@router.post("/cards/{card_id}/lock")
def lock_card(
    card_id: str,
    body: LockIn = Body(default=LockIn()),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, str | None]:
    """Take or renew the edit lock on a card (409 while someone else holds it): the card editor's
    call begins an editing session (SPEC 2.2), and the composer's (`writing`) keeps the lock of the
    card it is still writing. The board's viewers are told who is editing."""
    card, inv = get_card(db, p, card_id)
    require(p.in_workspace(inv.workspace_id) or card.author_id == p.id)
    if body.writing:
        service.keep_lock(db, p, card)
    else:
        service.lock_card(db, p, card)
    publish(db, f"inv:{inv.id}", "lock", card_id=card.id, user_id=p.id, name=p.name)
    db.commit()
    return {"locked_until": iso(card.locked_until)}


@router.delete("/cards/{card_id}/lock")
def unlock_card(
    card_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """Release the caller's edit lock on a card (whoever may lock it may unlock it); the board's
    viewers are told, unless someone else holds the lock, which stays."""
    card, inv = get_card(db, p, card_id)
    require(p.in_workspace(inv.workspace_id) or card.author_id == p.id)
    service.unlock_card(db, card, p)
    if card.locked_by is None:
        publish(db, f"inv:{inv.id}", "lock", card_id=card.id, user_id=None)
    db.commit()
    return {"ok": True}


@router.get("/cards/{card_id}/revisions")
def card_revisions(
    card_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CardHistoryOut:
    """A card's edit history: its text before each editing session, newest first, with who edited
    it and when, and its text now. Whoever reads the card's board reads it, a deleted card's too;
    Management, for a card its live view shows with its text. Not audited, as a version's earlier
    text is not."""
    card, inv = get_card_history(db, p, card_id)
    return card_history(db, p, inv, card)


@router.delete("/cards/{card_id}/revisions")
def forget_card_history(
    card_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Forget a card's edit history, a deleted card's too (a lead of its team; 403 for anyone else
    who reads it, 409 under legal hold); audited."""
    card, inv = get_card_history(db, p, card_id)
    forget_history(db, p, inv, card)
    db.commit()
    return {"ok": True}


@router.delete("/cards/{card_id}")
def delete_card(
    card_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """Delete a card: its author, or a lead for any card a team member wrote. Evidence cards cannot
    be deleted (409); tombstone the evidence instead."""
    card, inv = get_card(db, p, card_id)
    require(p.in_workspace(inv.workspace_id) or card.author_id == p.id)
    service.delete_card(db, p, inv, card)
    db.commit()
    return {"ok": True}


class PromoteIn(BaseModel):
    """The new evidence's caption."""

    caption: str = ""


@router.post("/cards/{card_id}/promote-evidence")
def promote(
    card_id: str,
    body: PromoteIn = Body(default=PromoteIn()),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> EvidenceOut:
    """Make a card's text evidence (the team); a card that already is evidence returns it."""
    card, inv = get_card(db, p, card_id, AccessMode.TEAM)
    ev = service.promote_evidence(db, p, inv, card, caption=body.caption)
    db.commit()
    return ser_evidence(ev)
