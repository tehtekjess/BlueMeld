"""Cards shown without their text. A card that is text evidence carries the evidence in its body, so a
reader who may not read that evidence gets the card without it:
- Management's read-only live view (SPEC 3.12) never shows such a card's text, as in a version
  snapshot: one rule for the live view (`portal.live_investigation`) and for the cards' edit
  histories, which Management reads only for a card the view shows with its text (`boards.history`);
- Gold and executors, who read a board for a task or a question, see only the evidence their tasks
  cite (SPEC 1.3 note 3): the board's cards come without the text of other text evidence, and
  those cards' edit histories are 404 to them.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Final

from sqlalchemy import ColumnElement, and_, select
from sqlalchemy.orm import Session

from ..boards.models import Card, CardKind, Evidence, EvidenceKind, Investigation
from ..core.principal import Principal
from ..core.scoping import readable_evidence
from ..serialize import CardOut, ser_card

# A card shown without its text says so here, with an empty body.
TEXT_WITHHELD_KEY: Final = "text_withheld"
# What such a card's meta leaves out too: a query's link to its search usually carries the query itself.
WITHHELD_META_KEYS: Final = frozenset({"link"})


def listed_cards() -> ColumnElement[bool]:
    """The cards the live view lists: none deleted, and none of the coach's."""
    return and_(Card.deleted_at.is_(None), Card.kind != CardKind.COACH)


def withholds_text(evidence: Evidence | None) -> bool:
    """Whether a card carrying `evidence` goes without its text to a reader who may not read the
    evidence: the card is text evidence (not tombstoned), so its body is the raw evidence."""
    return evidence is not None and evidence.kind == EvidenceKind.TEXT and evidence.tombstoned_at is None


def shows_text(db: Session, card: Card) -> bool:
    """Whether the live view lists the card and shows its text."""
    if db.scalar(select(Card.id).where(Card.id == card.id, listed_cards())) is None:
        return False
    return not withholds_text(db.get(Evidence, card.evidence_id) if card.evidence_id else None)


def hides_text(db: Session, p: Principal, inv: Investigation, card: Card) -> bool:
    """Whether a caller who reads the board may not read the card's text: it is text evidence the
    caller may not see (Gold and executors: evidence no task of theirs cites)."""
    if not card.evidence_id:
        return False
    readable = readable_evidence(db, p, inv)
    if readable is None or card.evidence_id in readable:
        return False
    return withholds_text(db.get(Evidence, card.evidence_id))


def withheld_card(card: Card, names: Mapping[str, str]) -> CardOut:
    """The card without its text: no body, no chips (they are found in the text), no count of
    earlier texts, and no meta that repeats the text."""
    out = ser_card(card, [], names)
    out["body"] = ""
    out["meta"] = _withheld_meta(card)
    out["revision_count"] = 0
    out["text_withheld"] = True
    return out


def _withheld_meta(card: Card) -> dict[str, Any]:
    return {k: v for k, v in (card.meta or {}).items() if k not in WITHHELD_META_KEYS}
