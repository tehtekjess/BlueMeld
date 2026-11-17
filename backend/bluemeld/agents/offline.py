"""The offline coach: when model policy is off, no model answers, or the asker's model allowance is used up, the
coach asks questions from the Intel cell's question bank that fit the question and the board (SPEC 5). It is
deterministic and writes no words of its own: every question is the bank's, its placeholders filled from the board.

`offline_signals.py` says what to ask about, each signal with a score and a reason; this picks the strongest, at
most one question per kind and two about gaps, never one the coach already asked on the board."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Card, CardKind, Investigation
from ..ttp.form import compute_gaps, form
from ..ttp.models import TTPReport
from .models import CoachTrigger, QuestionBankItem
from .offline_hosts import Hosts
from .offline_signals import (
    Board,
    Want,
    asked_values,
    board_wants,
    default_records,
    general_values,
    hosts_named,
    question_wants,
)
from .placeholders import fill_from

# Kinds to fall back on when nothing on the board or in the question fits the bank.
FALLBACK_KINDS: Final = ("report", "host", "ttp-discovery")
FALLBACK_REASON: Final = "nothing on the board pointed elsewhere"
# The coach asks at most this many questions, at most this many about gaps, and at most this many from the
# question itself, so the board always gets a turn.
MAX_ASKED: Final = 3
MAX_GAPS: Final = 2
MAX_FROM_QUESTION: Final = 2
GAP_PREFIX: Final = "gap:"
MAX_REVIEW_ITEMS: Final = 8
NOTHING_MISSING: Final = (
    "Rubric check: nothing obvious is missing. Before you submit, read the report once more as someone who was "
    "not here: does each claim follow from the events and evidence you cite?"
)
REVIEW_REASON: Final = "the report's open template items"
NOTHING_MISSING_REASON: Final = "the report has no open template items"
HOST: Final = "host"
LAST_RESORT: Final = "What does your latest evidence show, and what would you need to see to be sure?"
LAST_RESORT_REASON: Final = "the bank has no question left that fits"


@dataclass(frozen=True)
class Fill:
    """What fills a question besides its signal's own values: records whose values belong together (a question
    takes the things it names from one of them), and the values that pair with anything."""

    records: Sequence[Mapping[str, str]]
    general: Mapping[str, str]


@dataclass(frozen=True)
class OfflineAnswer:
    """What the offline coach says, and why it asked each question (one reason per question)."""

    text: str
    reasons: list[str]


def offline_questions(
    db: Session, inv: Investigation, trigger: str, ttp_id: str | None = None, *, message: str = ""
) -> OfflineAnswer:
    """One to three questions from the question bank that fit the question and the board, as a bulleted list
    (one last-resort question when none fits). For a TTP review (`ttp_id`), the report's open template items."""
    if trigger == CoachTrigger.REVIEW:
        return _rubric_check(db, ttp_id)
    board = Board.load(db, inv, also_hosts=hosts_named(message))
    asked = question_wants(message, bool(board.reports)) if message else []
    fills = Fill(
        [_with_host_event(asked_values(asked), board.hosts), *default_records(db, board)], general_values(db, board)
    )
    wants = [*asked, *board_wants(db, board, trigger == CoachTrigger.OPEN)]
    wants = [replace(w, values=_with_host_event(w.values, board.hosts)) for w in wants]
    bank, already = _bank_by_kind(db, inv), _asked_lines(db, inv)
    picked = _pick(bank, wants, fills, already)
    if not picked:
        picked = _pick(bank, [Want(kind, 0, FALLBACK_REASON) for kind in FALLBACK_KINDS], fills, already)
    if not picked:
        return OfflineAnswer(LAST_RESORT, [LAST_RESORT_REASON])
    return OfflineAnswer("\n".join(f"- {q}" for q, _ in picked), [reason for _, reason in picked])


def _rubric_check(db: Session, ttp_id: str | None) -> OfflineAnswer:
    t = db.get(TTPReport, ttp_id) if ttp_id else None
    gaps = compute_gaps(db, t, form(db, t)) if t else []
    if not gaps:
        return OfflineAnswer(NOTHING_MISSING, [NOTHING_MISSING_REASON])
    text = "Rubric check (question bank):\n" + "\n".join(f"- {g['text']}" for g in gaps[:MAX_REVIEW_ITEMS])
    return OfflineAnswer(text, [REVIEW_REASON])


def _with_host_event(values: Mapping[str, str], hosts: Hosts) -> dict[str, str]:
    """A signal's values, with the newest event with a time on its host when it is about a host and no event: a
    question may ask what else happened on that host around then."""
    host = values.get(HOST)
    if not host or values.get("event") or values.get("time"):
        return dict(values)
    return {**hosts.event_values(host), **values}


def _bank_by_kind(db: Session, inv: Investigation) -> dict[str, list[str]]:
    bank = db.scalars(
        select(QuestionBankItem)
        .where(QuestionBankItem.org_id == inv.org_id, QuestionBankItem.enabled.is_(True))
        .order_by(QuestionBankItem.id)  # the bank's own order, so the same board gets the same questions
    ).all()
    by_kind: dict[str, list[str]] = {}
    for q in bank:
        # one line, as the answer's bullet posts it, so it is found among the questions already asked
        by_kind.setdefault(q.trigger_kind.strip().lower(), []).append(" ".join(q.question.split()))
    return by_kind


def _asked_lines(db: Session, inv: Investigation) -> set[str]:
    """Every question the coach already posted on the board, one per line of its cards."""
    asked = {
        c.body
        for c in db.scalars(select(Card).where(Card.investigation_id == inv.id, Card.kind == CardKind.COACH)).all()
    }
    return {line.strip("- ").strip() for b in asked for line in b.splitlines()}


def _pick(
    bank: Mapping[str, Sequence[str]], wants: Sequence[Want], fills: Fill, asked: set[str]
) -> list[tuple[str, str]]:
    """The questions to ask, with why: the strongest wants first (in the order given where they tie), one
    question per kind, at most `MAX_GAPS` about gaps, `MAX_FROM_QUESTION` from the question, and `MAX_ASKED`
    in all."""
    picked: list[tuple[str, str]] = []
    kinds: set[str] = set()
    from_question = 0
    for want in sorted(wants, key=lambda w: w.score, reverse=True):
        if want.kind in kinds or _full(want, kinds, from_question):
            continue
        question = _first_new(bank.get(want.kind, []), want.values, fills, done={*asked, *(q for q, _ in picked)})
        if question is None:
            continue
        picked.append((question, want.reason))
        kinds.add(want.kind)
        from_question += want.asked
        if len(picked) >= MAX_ASKED:
            break
    return picked


def _full(want: Want, kinds: set[str], from_question: int) -> bool:
    """Whether the answer has room for no more of what `want` is: a gap, or something the question asked."""
    if want.kind.startswith(GAP_PREFIX) and sum(k.startswith(GAP_PREFIX) for k in kinds) >= MAX_GAPS:
        return True
    return want.asked and from_question >= MAX_FROM_QUESTION


def _first_new(questions: Sequence[str], own: Mapping[str, str], fills: Fill, *, done: set[str]) -> str | None:
    """The first question that the board can fill in for a signal (`own`, its values) and that, filled in, isn't
    in `done`: asked before, or already picked."""
    for question in questions:
        filled = fill_from(question, own, fills.records, fills.general)
        if filled is not None and filled not in done:
            return filled
    return None
