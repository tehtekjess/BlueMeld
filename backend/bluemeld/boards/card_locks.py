"""Card edit locks: whoever edits a card holds it for `CARD_LOCK_SECONDS`, renewed by each lock call
or save. Taking the lock afresh begins an editing session, whose first change to the text keeps the
text before it (`history`); the lock a card's author takes when posting it begins none (SPEC 2.2).
"""

from __future__ import annotations

from datetime import timedelta
from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..core.locks import lock_and_reload
from ..core.models import User
from ..core.principal import Principal
from ..db import utcnow
from .models import Card

CARD_LOCK_SECONDS: Final = 30


def lock_card(db: Session, p: Principal, card: Card) -> None:
    """Take (or renew) the caller's edit lock on a card for `CARD_LOCK_SECONDS`, to edit it (the card
    editor). A lock taken afresh begins an editing session, and so does this call on the lock its
    author took when posting the card: the session's first change to the text keeps the text before
    it (`history`).

    Two people taking it at the same instant: the card is held (`core.locks`) while the first
    takes it, so the second finds the first's lock.

    Raises:
        HTTPException: 409, naming the holder, when someone else holds a live lock.
    """
    if _take_lock(db, p, card) or card.posting_lock:
        _begin_session(card)


def keep_lock(db: Session, p: Principal, card: Card) -> None:
    """Take or renew the caller's edit lock as a save does: a lock taken afresh begins an editing
    session; renewing it continues the session it has, the posting one included, so the composer's
    saves and renewals while it writes a new card are not edits.

    Raises:
        HTTPException: 409, naming the holder, when someone else holds a live lock.
    """
    if _take_lock(db, p, card):
        _begin_session(card)


def lock_posted_card(db: Session, p: Principal, card: Card) -> None:
    """Take the edit lock on a card the caller has just posted, which the composer goes on writing:
    the session that posts a card keeps no earlier text, so its saves are not edits, until the lock
    lapses or the card editor takes it (`lock_card`)."""
    _take_lock(db, p, card)
    card.posting_lock = True


def _begin_session(card: Card) -> None:
    """An editing session begins: its first change to the text keeps the text before it."""
    card.revision_due = True
    card.posting_lock = False


def _take_lock(db: Session, p: Principal, card: Card) -> bool:
    """Take or renew the caller's lock; returns whether it was taken afresh (the caller held no live
    lock).

    Raises:
        HTTPException: 409, naming the holder, when someone else holds a live lock.
    """
    lock_and_reload(db, card)
    now = utcnow()
    live = bool(card.locked_by and card.locked_until and card.locked_until > now)
    if live and card.locked_by != p.id:
        holder = db.get(User, card.locked_by)
        raise HTTPException(HTTPStatus.CONFLICT, f"{holder.display_name if holder else 'Someone'} is editing this card")
    card.locked_by = p.id
    card.locked_until = now + timedelta(seconds=CARD_LOCK_SECONDS)
    return not live


def unlock_card(db: Session, card: Card, p: Principal) -> None:
    """Release the caller's edit lock; someone else's lock (taken since this request read the
    card, too) is left alone."""
    lock_and_reload(db, card)
    if card.locked_by == p.id:
        card.locked_by = None
        card.locked_until = None
        card.posting_lock = False
