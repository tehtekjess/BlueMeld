"""Checks: what the team looked for and found nothing, or couldn't look for (SPEC 2.2, 4.24).

A check is a card of its own kind (`CardKind.CHECK`). What was checked is its text; the rest is kept
in its `meta`, as a query card keeps its platform there (`CheckMeta`): the platform, the query, the
time span searched, the data source, and the outcome (nothing found, or couldn't check and why).
It is the team's work, like the other cards the team writes, and never evidence. Log a check and Add
findings' "I found nothing" both post one (`log_check`); the board's Summary tab, Management's live
view and the coach read them.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Final

from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ..core.principal import Principal
from ..core.request_errors import InputError
from .cards import NO_CHECK_TEXT, post_card
from .guards import require_postable
from .models import Card, CardKind, CheckOutcome, CheckReason, Investigation
from .searches import TimeSpan, span_meta

WHAT_MAX_CHARS: Final = 2_000
DATA_SOURCE_MAX_CHARS: Final = 120
REASON_MAX_CHARS: Final = 300
NO_PLATFORM: Final = "Say where you checked"
NO_REASON: Final = "Say why the check couldn't be run"
NO_REASON_TEXT: Final = "Say what stopped the check"
NO_REASON_NEEDED: Final = "Only a check that couldn't be run has a reason"
# What a check is not: the source of events (Make events, an event made from a card), or a TTP report's citation.
CHECK_HOLDS_NO_EVENTS: Final = "A check records a search that found nothing, so no events are made from it"
CHECK_NOT_CITED: Final = "A TTP report can't cite a check: it records a search that found nothing"
# A check's outcome, and why it couldn't be run, in words (the coach reads them).
NOTHING_FOUND_WORDS: Final = "nothing found"
COULD_NOT_CHECK_WORDS: Final = "couldn't check"
REASON_WORDS: Final[Mapping[str, str]] = {
    CheckReason.NO_DATA: "no data",
    CheckReason.NO_TELEMETRY: "no telemetry",
    CheckReason.NO_ACCESS: "no access",
    CheckReason.OTHER: "another reason",
}
NO_REASON_WORDS: Final = "no reason recorded"


class CheckMeta(TypedDict):
    """A check's details, as its card's meta keeps them. The query, data source and reason text are
    "" when not given; the reason is None for a check that found nothing."""

    platform: str
    query: str
    span_from: str | None
    span_to: str | None
    data_source: str
    outcome: str
    reason: str | None
    reason_text: str


@dataclass(frozen=True)
class Check:
    """What `log_check` posts: what was checked (the card's text), where and how, and what came of it.
    `reason_text` says what stopped a check for the reason `other`, and may add to any other reason."""

    what: str
    platform: str
    outcome: CheckOutcome
    query: str = ""
    span: TimeSpan = TimeSpan()
    data_source: str = ""
    reason: CheckReason | None = None
    reason_text: str = ""


def log_check(db: Session, p: Principal, inv: Investigation, check: Check) -> Card:
    """Post a check on the board, as the team posts a card (the caller commits).

    Raises:
        HTTPException: 409 when the board is merged or closed.
        InputError: No text or no platform; a reason for a check that found nothing, or none (or no
            words for `other`) for one that couldn't be run; a bad time span (422).
    """
    require_postable(inv)
    meta = check_meta(check)
    return post_card(db, p, inv, check.what.strip(), kind=CardKind.CHECK, meta=dict(meta))


def check_meta(check: Check) -> CheckMeta:
    """The check's details as its card keeps them.

    Raises:
        InputError: as `log_check` says.
    """
    if not check.what.strip():
        raise InputError(NO_CHECK_TEXT)
    platform = check.platform.strip()
    if not platform:
        raise InputError(NO_PLATFORM)
    reason = _reason(check)
    span = span_meta(check.span)
    return {
        "platform": platform,
        "query": check.query if check.query.strip() else "",
        "span_from": span["span_from"],
        "span_to": span["span_to"],
        "data_source": check.data_source.strip(),
        "outcome": check.outcome,
        "reason": reason,
        "reason_text": check.reason_text.strip() if reason else "",
    }


def _reason(check: Check) -> str | None:
    """Why the check couldn't be run; None for one that found nothing.

    Raises:
        InputError: A reason (or its words) for a check that found nothing; no reason, or no words
            for `other`, for one that couldn't be run.
    """
    if check.outcome == CheckOutcome.NOTHING_FOUND:
        if check.reason is not None or check.reason_text.strip():
            raise InputError(NO_REASON_NEEDED)
        return None
    if check.reason is None:
        raise InputError(NO_REASON)
    if check.reason == CheckReason.OTHER and not check.reason_text.strip():
        raise InputError(NO_REASON_TEXT)
    return check.reason


def outcome_words(meta: Mapping[str, Any]) -> str:
    """A check's outcome in words of BlueMeld's own, never the team's: "nothing found", "couldn't
    check: no telemetry", "couldn't check: another reason" (the words given for it are `reason_text`)."""
    if meta.get("outcome") != CheckOutcome.COULD_NOT_CHECK:
        return NOTHING_FOUND_WORDS
    return f"{COULD_NOT_CHECK_WORDS}: {REASON_WORDS.get(str(meta.get('reason')), NO_REASON_WORDS)}"


def span_words(meta: Mapping[str, Any]) -> str:
    """The time span a check or a query covered, to the minute in UTC ("2026-10-01 10:00 to
    2026-10-02 09:00 UTC", "from 2026-10-01 10:00 UTC", "until …"); "" for none."""
    start, end = (_minute(meta.get(key)) for key in ("span_from", "span_to"))
    if start and end:
        return f"{start} to {end} UTC"
    if start:
        return f"from {start} UTC"
    return f"until {end} UTC" if end else ""


def _minute(at: object) -> str:
    """A stored ISO time as "2026-10-01 10:00"; "" for none."""
    return f"{at[:10]} {at[11:16]}" if isinstance(at, str) and at else ""
