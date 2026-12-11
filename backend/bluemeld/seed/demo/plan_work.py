"""Which of Blue team 1's investigations work its technical questions, and the cards their results cite (SPEC 2.21): the
beaconing board works four of them, two with a result that cites its cards, and the scheduled task's board one. The
rest are worked in none."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ...boards.models import Card, Investigation
from ...plan import row_cards, row_work, rows
from ...plan.links import Change
from ...plan.models import PlanQuestion
from ...plan.row_models import PlanRow
from .common import Demo, found
from .plan_links import BEACONING, TASK, titled


@dataclass(frozen=True)
class _Work:
    """A technical question and the investigation that works it, with words that only the cards its first query's result
    cites have: who said so."""

    who: str
    question: str
    investigation: str
    cites: Sequence[str] = ()


_WORK: Final[Sequence[_Work]] = (
    _Work("alice", "Which hosts connect out at a fixed interval?", BEACONING, ("uri=/beacon",)),
    _Work("alice", "Does anything else talk to 203.0.113.44?", BEACONING),
    _Work(
        "lee",
        "Were archives or large folders created on those shares since 21 September?",
        BEACONING,
        ("FS-01\\ADMIN$ logon", "7z a -p"),
    ),
    _Work("alice", "Which machines has j.moreno signed in to since 21 September?", BEACONING),
    _Work("lee", "Which scheduled tasks were created on workstations since 21 September?", TASK),
)


def seed_plan_work(db: Session, demo: Demo) -> None:
    """Say which investigations work Blue team 1's technical questions, and cite their cards."""
    for work in _WORK:
        _seed(db, demo, work)


def _seed(db: Session, demo: Demo, work: _Work) -> None:
    p, ws = demo.people[work.who], demo.ws["blue-1"]
    asked = select(PlanRow).join(PlanQuestion, PlanQuestion.id == PlanRow.question_id)
    row = found(
        db.scalars(asked.where(PlanQuestion.workspace_id == ws.id, PlanRow.text == work.question)).first(),
        f"the technical question “{work.question}”",
    )
    inv = titled(db, ws, work.investigation)
    row_work.work_in(db, p, ws, row, inv_id=inv.id)
    if work.cites:
        first, *_ = rows.parts_of(db, [row]).all_steps()
        cards = [_card(db, inv, words).id for words in work.cites]
        row_cards.cite(db, p, ws, first, change=Change.of(add=cards))


def _card(db: Session, inv: Investigation, words: str) -> Card:
    """The first card on an investigation with these words."""
    said = select(Card).where(Card.investigation_id == inv.id, Card.body.contains(words, autoescape=True))
    return found(db.scalars(said.order_by(Card.created_at, Card.id)).first(), f"the card with “{words}”")
