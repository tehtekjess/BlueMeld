"""What a search covered: the time span searched and a link to the search, as a query card and a
check keep them in their `meta` (SPEC 2.2).

Add findings sets them on the query card it saves, the query card's author changes them
(`cards.update_card`), and a check records its span (`checks`). Each end of a span is optional;
neither may be in the future (beyond `db.CLOCK_SKEW`), and the end may not come before the start.
A link must be an http or https address, so that the stream can open it.
"""

from __future__ import annotations

import unicodedata
from dataclasses import dataclass
from datetime import datetime
from typing import Final
from urllib.parse import urlsplit

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ..core.request_errors import InputError
from ..db import CLOCK_SKEW, utcnow
from ..serialize import iso

LINK_MAX_CHARS: Final = 2_000
LINK_SCHEMES: Final = frozenset({"http", "https"})
# The Unicode category of control characters (a tab, a line break, NUL, …), which no link holds.
CONTROL: Final = "Cc"
# The search details a query card keeps in its meta, beside its platform.
SEARCH_KEYS: Final = ("span_from", "span_to", "link")
START_IN_FUTURE: Final = "The time span searched can't start in the future"
END_IN_FUTURE: Final = "The time span searched can't end in the future"
SPAN_BACKWARDS: Final = "The time span searched ends before it starts"
BAD_LINK: Final = "The link to the search must be an http or https address"
LONG_LINK: Final = f"The link to the search can have at most {LINK_MAX_CHARS:,} characters"


@dataclass(frozen=True)
class TimeSpan:
    """The time a search covered, in UTC; either end may be missing."""

    start: datetime | None = None
    end: datetime | None = None


@dataclass(frozen=True)
class Search:
    """A query card's search details: the time span searched and the link to the search ("" for none)."""

    span: TimeSpan = TimeSpan()
    link: str = ""


class SpanMeta(TypedDict):
    """A time span as a card's meta keeps it: each end in UTC, None for an end not given."""

    span_from: str | None
    span_to: str | None


def span_meta(span: TimeSpan) -> SpanMeta:
    """The span as a card keeps it.

    Raises:
        InputError: An end in the future, or an end before the start (422).
    """
    latest = utcnow() + CLOCK_SKEW
    if span.start is not None and span.start > latest:
        raise InputError(START_IN_FUTURE)
    if span.end is not None and span.end > latest:
        raise InputError(END_IN_FUTURE)
    if span.start is not None and span.end is not None and span.end < span.start:
        raise InputError(SPAN_BACKWARDS)
    return {"span_from": iso(span.start), "span_to": iso(span.end)}


def checked_link(link: str) -> str:
    """The link to a search, trimmed; "" for none.

    Raises:
        InputError: A link longer than `LINK_MAX_CHARS` once trimmed, or anything but an http or
            https address with a host and no control characters (422).
    """
    link = link.strip()
    if not link:
        return ""
    if len(link) > LINK_MAX_CHARS:
        raise InputError(LONG_LINK)
    if any(unicodedata.category(ch) == CONTROL for ch in link):
        raise InputError(BAD_LINK)
    try:
        parts = urlsplit(link)
        host = parts.hostname
    except ValueError as e:  # a malformed address, such as an unclosed IPv6 bracket
        raise InputError(BAD_LINK) from e
    if parts.scheme.lower() not in LINK_SCHEMES or not host:
        raise InputError(BAD_LINK)
    return link


def search_meta(search: Search) -> dict[str, str]:
    """A query card's search details as its meta keeps them: only the ones given, as a query card
    from before they existed has none.

    Raises:
        InputError: A bad time span or link (422).
    """
    span = span_meta(search.span)
    given = {"span_from": span["span_from"], "span_to": span["span_to"], "link": checked_link(search.link)}
    return {k: v for k, v in given.items() if v}
