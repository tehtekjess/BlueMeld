"""What a technical question says, as it is sent and as it is stored (SPEC 2.21): its words, why it is asked, its TTPs,
and its sources with their queries or actions. Compared, the two tell whether saving it changes anything."""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from http import HTTPStatus
from textwrap import shorten
from typing import Final

from fastapi import HTTPException

from ..core.written_text import checked_text
from .row_models import OUTCOMES, PlanRow, PlanSource, PlanStep

MAX_TEXT_CHARS: Final = 1000
MAX_WHY_CHARS: Final = 2000
MAX_TTPS: Final = 20
MAX_SOURCES: Final = 20
MAX_SOURCE_CHARS: Final = 200
MAX_GAP_CHARS: Final = 500
MAX_STEPS: Final = 20
# a query is pasted text, and may be long; so may be what came back
MAX_STEP_CHARS: Final = 4000

# A technique or a sub-technique of ATT&CK: T1059, T1059.001.
TECHNIQUE_ID: Final = re.compile(r"T[0-9]{4}(\.[0-9]{3})?")
# How much of something that isn't one a message repeats.
SHOWN_CHARS: Final = 40


@dataclass(frozen=True)
class StepContent:
    """A query or an action. `outcome` and `note` count on a new one alone: after that a result has a request of its
    own, so saving the row never sets one (None here)."""

    what: str
    looking_for: str = ""
    id: str | None = None  # None: a new one
    outcome: str | None = None
    note: str | None = None


@dataclass(frozen=True)
class SourceContent:
    """A source, with its queries and actions in order."""

    name: str
    gap: str = ""
    steps: tuple[StepContent, ...] = ()
    id: str | None = None  # None: a new one


@dataclass(frozen=True)
class RowContent:
    """A technical question whole, its sources in order."""

    text: str
    why: str = ""
    ttps: tuple[str, ...] = ()
    sources: tuple[SourceContent, ...] = ()


# ---- as it is sent, checked --------------------------------------------------------------------------------


def checked(sent: RowContent) -> RowContent:
    """What was sent, trimmed, with its TTPs written the way ATT&CK writes them and each once.

    Raises:
        HTTPException: 422 for words that are missing or long, a TTP that isn't a technique, too many of anything, or
            the same source, query or action twice.
    """
    _at_most(sent.ttps, MAX_TTPS, "TTPs")
    _at_most(sent.sources, MAX_SOURCES, "sources")
    content = RowContent(
        text=checked_text(
            sent.text, limit=MAX_TEXT_CHARS, empty="Write the technical question", what="the technical question"
        ),
        why=checked_text(sent.why, limit=MAX_WHY_CHARS, empty=None, what="why it is asked"),
        ttps=tuple(dict.fromkeys(_checked_technique(ttp) for ttp in sent.ttps)),
        sources=tuple(_checked_source(source) for source in sent.sources),
    )
    _check_each_once(content)
    return content


def _at_most(items: Sequence[object], most: int, nouns: str, *, where: str = "a technical question") -> None:
    if len(items) > most:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, f"Keep {where} to {most} {nouns}")


def _checked_technique(ttp: str) -> str:
    technique = ttp.strip().upper()
    if not TECHNIQUE_ID.fullmatch(technique):
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY,
            "Write a TTP as a technique's ID, such as T1059 or T1059.001, and not "
            f"“{shorten(ttp, SHOWN_CHARS, placeholder='…')}”",
        )
    return technique


def _checked_source(sent: SourceContent) -> SourceContent:
    _at_most(sent.steps, MAX_STEPS, "queries or actions", where="a source")
    return replace(
        sent,
        name=checked_text(sent.name, limit=MAX_SOURCE_CHARS, empty="Name the source", what="the source"),
        gap=checked_text(sent.gap, limit=MAX_GAP_CHARS, empty=None, what="what is missing from a source"),
        steps=tuple(_checked_step(step) for step in sent.steps),
    )


def _checked_step(sent: StepContent) -> StepContent:
    """A step as it is sent: a new one with its result, when it has one; one that is stored without."""
    is_new = sent.id is None
    return replace(
        sent,
        what=checked_query(sent.what),
        looking_for=checked_text(
            sent.looking_for, limit=MAX_STEP_CHARS, empty=None, what="what a query or action looks for"
        ),
        outcome=checked_outcome(sent.outcome) if is_new and sent.outcome is not None else None,
        note=checked_note(sent.note) if is_new and sent.note is not None else None,
    )


def checked_query(what: str) -> str:
    """A query or an action: 422 for none, or a long one."""
    return checked_text(what, limit=MAX_STEP_CHARS, empty="Write the query or action", what="a query or action")


def checked_outcome(outcome: str) -> str:
    """How a query or an action came out: 422 for anything else."""
    if outcome not in OUTCOMES:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Choose one of the results a query or action can have")
    return outcome


def checked_note(note: str) -> str:
    """The note on a result: 422 for a long one."""
    return checked_text(note, limit=MAX_STEP_CHARS, empty=None, what="the note on a result")


def _check_each_once(content: RowContent) -> None:
    ids = [source.id for source in content.sources] + [step.id for s in content.sources for step in s.steps]
    named = [each for each in ids if each is not None]
    if len(named) != len(set(named)):
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Send each source, query and action once")


# ---- as it is stored ---------------------------------------------------------------------------------------


def stored(row: PlanRow, sources: Sequence[PlanSource], steps: Mapping[str, Sequence[PlanStep]]) -> RowContent:
    """What a stored row says, in the form saving it is sent in. `steps` are by their source's id."""
    return RowContent(
        text=row.text,
        why=row.why,
        ttps=tuple(row.ttps),
        sources=tuple(
            SourceContent(
                id=source.id,
                name=source.name,
                gap=source.gap,
                steps=tuple(StepContent(k.what, k.looking_for, id=k.id) for k in steps.get(source.id, ())),
            )
            for source in sources
        ),
    )
