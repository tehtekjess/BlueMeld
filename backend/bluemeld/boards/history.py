"""A card's edit history (SPEC 2.2): the text each editing session replaced, the history as the card's
readers see it, and a lead forgetting it.

An editing session is an edit lock taken afresh (`card_locks.lock_card`, `card_locks.keep_lock`), or
the card editor's lock call on the lock its author took when posting the card. Its first change to the text
keeps the text before it (`record_revision`); its later saves add nothing. The session that posts a
card keeps nothing, since the composer goes on writing the new card (`card_locks.lock_posted_card`).

A deleted card keeps its history. The history moves with its card when boards merge (`merge`), goes
with its board (`retention`), goes with the card's text when its evidence is tombstoned
(`delete_history`), and goes when a lead forgets it (`forget_history`).
"""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and FastAPI turns a route's
# return annotation into its response model.
from typing_extensions import TypedDict

from ..core.audit import audit
from ..core.models import Organization
from ..core.principal import Principal
from ..core.scoping import can_read_investigation, management_investigation_visible, not_found, require
from ..reports.live_cards import hides_text, shows_text
from ..serialize import iso
from .guards import touch
from .models import Card, CardRevision, Investigation

CARD_NOT_FOUND: Final = "The card was not found"
ONLY_A_LEAD_FORGETS: Final = "Only a lead of the team can forget a card's history"
HISTORY_FORGOTTEN: Final = "card.history_forgotten"


class CardRevisionOut(TypedDict):
    """One editing session: the card's text before it, who edited the card and when."""

    id: str
    body: str
    edited_by: str | None
    edited_by_name: str
    edited_at: str


class CardHistoryOut(TypedDict):
    """A card's editing sessions, newest first, and its text now: each session's earlier text is
    followed by the next newer one's, and the newest by the text now. `can_forget`: the caller leads
    the card's team, so may forget the history."""

    card_id: str
    body: str
    deleted_at: str | None
    revisions: list[CardRevisionOut]
    can_forget: bool


def record_revision(db: Session, p: Principal, card: Card, *, body: str) -> None:
    """Before `p` changes the card's text to `body`: keep the text it has now, when this is the first
    change of its editing session (`Card.revision_due`)."""
    if not card.revision_due or body == card.body:
        return
    db.add(
        CardRevision(
            card_id=card.id,
            investigation_id=card.investigation_id,
            body=card.body,
            edited_by=p.id,
            edited_by_name=p.name,
        )
    )
    card.revision_due = False
    card.revision_count += 1


def delete_history(db: Session, card: Card) -> int:
    """Delete the card's history; returns how many earlier texts it held."""
    held = card.revision_count
    db.execute(delete(CardRevision).where(CardRevision.card_id == card.id))
    card.revision_count = 0
    return held


def forget_history(db: Session, p: Principal, inv: Investigation, card: Card) -> None:
    """A lead forgets a card's history (an earlier text that should never have been kept, such as
    personal data): a deleted card's too, and on a closed board too, as a tombstone removes
    evidence. Audited.

    Raises:
        HTTPException: 403 for anyone but a lead of the board's team; 409 under legal hold (the
            organization's or the board's).
    """
    require(p.is_lead(inv.workspace_id), ONLY_A_LEAD_FORGETS)
    org = db.get(Organization, inv.org_id)
    if (org and org.legal_hold) or inv.legal_hold:
        raise HTTPException(HTTPStatus.CONFLICT, "Legal hold is in effect; the card's history cannot be forgotten")
    forgotten = delete_history(db, card)
    audit(db, p, HISTORY_FORGOTTEN, target_type="card", target_id=card.id, investigation_id=inv.id, revisions=forgotten)
    touch(db, inv, "card", card_id=card.id)


def get_card_history(db: Session, p: Principal, card_id: str) -> tuple[Card, Investigation]:
    """A card, live or deleted, whose history the caller may read, and its board: whoever reads the
    board and the card's text, and Management for a card its read-only view of the board shows with
    its text.

    Raises:
        HTTPException: 404 for a card the caller may not read.
    """
    card = db.get(Card, card_id)
    inv = db.get(Investigation, card.investigation_id) if card is not None else None
    if card is None or inv is None:
        raise not_found(CARD_NOT_FOUND)
    if not (_board_reader_reads(db, p, card, inv) or _management_reads(db, p, card, inv)):
        raise not_found(CARD_NOT_FOUND)
    return card, inv


def _board_reader_reads(db: Session, p: Principal, card: Card, inv: Investigation) -> bool:
    """Whether a reader of the board reads the card's history: not Gold or an executor when the card
    is text evidence no task of theirs cites (SPEC 1.3 note 3)."""
    return can_read_investigation(db, p, inv) and not hides_text(db, p, inv, card)


def _management_reads(db: Session, p: Principal, card: Card, inv: Investigation) -> bool:
    """Whether Management reads the card's history: its live view of the board shows the card with
    its text (SPEC 3.12)."""
    return management_investigation_visible(db, p, inv) and shows_text(db, card)


def card_history(db: Session, p: Principal, inv: Investigation, card: Card) -> CardHistoryOut:
    """The card's history as the API serves it to `p` (one query for its revisions)."""
    rows = db.scalars(
        select(CardRevision)
        .where(CardRevision.card_id == card.id)
        .order_by(CardRevision.edited_at.desc(), CardRevision.id.desc())
    ).all()
    return {
        "card_id": card.id,
        "body": card.body,
        "deleted_at": iso(card.deleted_at),
        "revisions": [
            {
                "id": r.id,
                "body": r.body,
                "edited_by": r.edited_by,
                "edited_by_name": r.edited_by_name,
                "edited_at": iso(r.edited_at),
            }
            for r in rows
        ],
        "can_forget": p.is_lead(inv.workspace_id),
    }
