"""The cards a result cites, as a question's investigation plan names them (SPEC 2.21): a few words of each, for those
who may read the card where it is."""

from __future__ import annotations

from collections.abc import Collection
from textwrap import shorten
from typing import Final

from sqlalchemy import ColumnElement, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import TypedDict

from ..boards.models import Card, Evidence, Investigation
from ..core.models import Workspace
from ..core.principal import Principal
from ..reports.live_cards import listed_cards, withholds_text
from .access import links_investigations, readable_boards
from .row_models import PlanRow, PlanSource, PlanStep, PlanStepCard

# How much of a card its label repeats.
LABEL_CHARS: Final = 80
CUT: Final = "…"
# What stands for a card that has no words a reader may see.
EVIDENCE_LABEL: Final = "Evidence"
NO_WORDS_LABEL: Final = "A card with no text"


class PlanCardOut(TypedDict):
    """A card that a result cites."""

    id: str
    label: str  # a few words of it


def cited(db: Session, p: Principal, ws: Workspace, row_ids: Collection[str]) -> dict[str, list[PlanCardOut]]:
    """The cards that the results on these technical questions cite, by the query's id and the oldest first; a result
    that cites none is left out, and so are the cards the reader may not see."""
    found = (
        db.execute(
            select(PlanStepCard.step_id, Card, Evidence)
            .join(PlanStep, PlanStep.id == PlanStepCard.step_id)
            .join(PlanSource, PlanSource.id == PlanStep.source_id)
            .join(PlanRow, PlanRow.id == PlanSource.row_id)
            .join(Card, Card.id == PlanStepCard.card_id)
            .join(Investigation, Investigation.id == PlanRow.investigation_id)
            .outerjoin(Evidence, Evidence.id == Card.evidence_id)
            .where(
                PlanRow.id.in_(row_ids),
                Card.investigation_id == Investigation.id,
                readable_boards(db, p, ws),
                _readable_cards(p, ws),
            )
            .order_by(Card.created_at, Card.id)
        )
        .tuples()
        .all()
    )
    reads_all = links_investigations(p, ws)
    out: dict[str, list[PlanCardOut]] = {}
    for step_id, card, evidence in found:
        label = _label(card, evidence, withheld=not reads_all and withholds_text(evidence))
        out.setdefault(step_id, []).append({"id": card.id, "label": label})
    return out


def _readable_cards(p: Principal, ws: Workspace) -> ColumnElement[bool]:
    """WHERE clause: the cards a reader of the plan sees on an investigation they may open. The team and the Intel cell
    see every one that isn't deleted; Management those its own view of the investigation lists."""
    return Card.deleted_at.is_(None) if links_investigations(p, ws) else listed_cards()


def _label(card: Card, evidence: Evidence | None, *, withheld: bool) -> str:
    """A few words of a card: what its evidence is said to be, or its text, unless that is raw evidence the reader may
    not read (`withheld`), or its file's name."""
    caption, filename = (evidence.caption, evidence.filename) if evidence else (None, None)
    said = next((each for each in (caption, "" if withheld else card.body, filename) if each and each.strip()), None)
    if said is None:
        return EVIDENCE_LABEL if evidence else NO_WORDS_LABEL
    label = shorten(said, LABEL_CHARS, placeholder=CUT)
    # `shorten` cuts between words: of one long word first, such as a log line's, it would leave nothing
    return said.strip()[: LABEL_CHARS - 1] + CUT if label == CUT else label
