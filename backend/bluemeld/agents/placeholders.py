"""Placeholders in the question bank (SPEC 5): a question may name `{host}`, `{account}`, `{ip}`, … and the
offline coach fills each from the board, so "What else happened on {host}?" asks about WKS-FIN-07. A question
whose placeholders the board can't fill is not asked. The Intel cell's editor refuses a placeholder it doesn't
know (`unknown_placeholders`)."""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Final

from ..observables.constants import BuiltinType

# Each placeholder, and what fills it, as the bank editor explains them.
PLACEHOLDERS: Final[dict[str, str]] = {
    "host": "a host on the board",
    "account": "an account on the board",
    "ip": "an IP address on the board",
    "domain": "a domain on the board",
    "hash": "a file hash on the board",
    "url": "a URL on the board",
    "process": "a process on the board",
    "email": "an email address on the board",
    "event": "a timeline event, as 'the persistence event on WKS-FIN-07'",
    "time": "when that event happened (UTC)",
    "report": "a TTP report's key",
    "count": "how many items are open on that report",
    "data_source": "the platform and data source of a check that couldn't be run",
}
# The placeholder each observable type fills.
OBSERVABLE_PLACEHOLDERS: Final[dict[str, str]] = {
    BuiltinType.HOST: "host",
    BuiltinType.USER: "account",
    BuiltinType.IP: "ip",
    BuiltinType.DOMAIN: "domain",
    BuiltinType.HASH: "hash",
    BuiltinType.URL: "url",
    BuiltinType.PROCESS: "process",
    BuiltinType.EMAIL: "email",
}
# Anything in braces is a placeholder, so a misspelt one ({host2}, {data-source}) is refused when the bank is saved
# rather than posted with its braces.
PLACEHOLDER: Final = re.compile(r"\{([^{}\n]+)\}")
# The placeholders that each name one thing on the board. Two in one question say those things belong together
# ("which process on {host} connected to {ip}"), so a question takes them all from one record: a host is never
# paired with another host's event time, or with an address it never talked to.
LINKED: Final = frozenset({*OBSERVABLE_PLACEHOLDERS.values(), "event", "time"})
# The placeholder for an event's time.
TIME: Final = "time"
# How a time reads in a question: "21 Sep 14:03".
TIME_FORMAT: Final = "%d %b %H:%M"


def placeholders_in(question: str) -> list[str]:
    """The placeholders a question names, in order (each once)."""
    return list(dict.fromkeys(m.group(1) for m in PLACEHOLDER.finditer(question)))


def unknown_placeholders(question: str) -> list[str]:
    """The placeholders a question names that the coach can't fill."""
    return [name for name in placeholders_in(question) if name not in PLACEHOLDERS]


def fill(question: str, values: Mapping[str, str]) -> str | None:
    """The question with every placeholder filled from `values`; None when one can't be."""
    if any(not values.get(name) for name in placeholders_in(question)):
        return None
    return PLACEHOLDER.sub(lambda m: values[m.group(1)], question)


def fill_from(
    question: str, own: Mapping[str, str], records: Sequence[Mapping[str, str]], general: Mapping[str, str]
) -> str | None:
    """The question filled for a signal: its `own` values first. The things it names (`LINKED`) that the signal
    doesn't bring come from the first of `records` that has them all, and only when the signal brings none of its
    own: a signal about one host or event never borrows another's. `general` fills the rest ({report}, {count}).
    None when the question can't be filled."""
    names = placeholders_in(question)
    missing = [name for name in names if name in LINKED and not own.get(name)]
    record: Mapping[str, str] = {}
    if missing:
        if any(own.get(name) for name in LINKED):
            return None
        record = next((r for r in records if all(r.get(name) for name in missing)), {})
    return fill(question, {**general, **record, **own})


def time_words(at: datetime) -> str:
    """A time as a question says it ("21 Sep 14:03"), in UTC."""
    return at.strftime(TIME_FORMAT)


def event_words(kind: str, host: str | None) -> str:
    """An event as a question names it: "the persistence event on WKS-FIN-07", "the event"."""
    what = "the event" if kind in {"", "other"} else f"the {kind} event"
    return f"{what} on {host}" if host else what
