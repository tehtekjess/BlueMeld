"""Event suggestions: one proposed timeline event per record of a pasted log that has a time, and one
delivery event for a pasted email; also the (domain, ip) pairs a log line ties together.

Suggestions are only proposals: the team turns one into an event with one click.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from itertools import islice
from typing import Final

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and suggestions are returned
# by a route (boards/routes/events.py).
from typing_extensions import TypedDict

from ..observables.constants import BuiltinType
from ..observables.taxonomy import refang
from ..observables.validation import is_ip
from ..serialize import iso
from .constants import MAX_EVENT_VALUES
from .event_ends import RE_DST, ends
from .event_kinds import CONNECTION_RULE, guess_kind
from .extractor import Found, extract_observables, normalize
from .extractor_patterns import AT
from .grids import grid_rows
from .log_records import LogRecord, log_records
from .models import EventKind
from .pasted_json import json_records
from .timestamps import FoundTime, extract_times

DESCRIPTION_MAX_CHARS: Final = 500
# A machine account ends in a dollar sign (`FS-PORT-03$`).
MACHINE_ACCOUNT_SUFFIX: Final = "$"
MAX_RECIPIENTS_SHOWN: Final = 3

# Kinds that a line naming both ends is read as a connection instead of, when it looks like one.
_RECLASSIFIABLE: Final = frozenset({EventKind.EXECUTION, EventKind.PERSISTENCE, EventKind.DISCOVERY, EventKind.OTHER})
# Kinds that happen on one machine: a lone endpoint is where it happened (the target).
_ON_ONE_MACHINE: Final = frozenset(
    {EventKind.EXECUTION, EventKind.PERSISTENCE, EventKind.CREDENTIAL, EventKind.DISCOVERY}
)

RE_HEADER = re.compile(r"^([A-Za-z][A-Za-z-]{0,40}):[ \t]*(.*)$")
FOLD_CHARS: Final = " \t"  # a header's line that starts with one carries on the line before it
RE_RELAY_IP = re.compile(r"(?:\[|\(|\bip\s*=\s*|X-Originating-IP:\s*\[?)([0-9]{1,3}(?:\.[0-9]{1,3}){3})", re.I)
RE_HTTP_HOST_FIELD = re.compile(r"\b(?:host|sni|server_name|query)\s*[=:]", re.I)
# Where a relay's address is found, the first valid one wins: the header value as it is read.
_RELAY_HEADERS: Final = (("x-originating-ip", "x-originating-ip: {}"), ("received", "{}"))


@dataclass(frozen=True)
class _Names:
    """What the extractor is told about the workspace: its machine names, and its organization's
    internal DNS suffixes."""

    hosts: set[str] | None = None
    internal: Sequence[str] = ()

    def find(self, text: str) -> list[Found]:
        """The observables in the text."""
        return extract_observables(text, self.hosts, internal_domains=self.internal)


class EndpointRef(TypedDict):
    """An event's source or target as an observable."""

    type: str
    value: str


class ObservableRef(TypedDict):
    """An observable named in a suggested event."""

    type: str
    subtype: str | None
    value: str


class EventSuggestion(TypedDict):
    """An event the extractor proposes from one line of text (or one pasted email)."""

    occurred_at: str
    precision: str
    kind: str
    source: EndpointRef | None
    target: EndpointRef | None
    principal: ObservableRef | None
    description_analyst: str
    observables: list[ObservableRef]
    line_start: int


def _ref(f: Found | None) -> EndpointRef | None:
    return {"type": f.type, "value": f.value} if f else None


def _observable_ref(f: Found) -> ObservableRef:
    return {"type": f.type, "subtype": f.subtype, "value": f.value}


def _observable_refs(found: list[Found]) -> list[ObservableRef]:
    """The observables a suggested event names: the first `MAX_EVENT_VALUES` in reading order, so that
    saving the suggestion as it is never breaks the limit on one event."""
    return [_observable_ref(f) for f in found[:MAX_EVENT_VALUES]]


# ---- a pasted email -----------------------------------------------------------------------


def _email_lines(text: str) -> list[tuple[int, str]]:
    """The lines of a pasted email, stripped, each with the offset it starts at. A header folded over
    several lines (the ones right after it that start with a space or a tab, RFC 5322) is one line.
    `Logs:` in the mail's text, with nothing after it, is no header: an indented log can follow it."""
    lines: list[tuple[int, str]] = []
    in_header = False
    offset = 0
    for raw in text.splitlines(keepends=True):
        line = raw.strip()
        header = RE_HEADER.match(line)
        if in_header and line and not header and raw[0] in FOLD_CHARS:
            at, start = lines[-1]
            lines[-1] = (at, f"{start} {line}")
        else:
            in_header = bool(header and header.group(2))
            lines.append((offset, line))
        offset += len(raw)
    return lines


def _email_headers(lines: Iterable[tuple[int, str]]) -> dict[str, list[str]] | None:
    """The header lines of a pasted email (From: plus To: or Subject:), or None."""
    headers: dict[str, list[str]] = {}
    for _, line in lines:
        m = RE_HEADER.match(line)
        if m:
            headers.setdefault(m.group(1).lower(), []).append(m.group(2))
    if headers.get("from") and (headers.get("to") or headers.get("subject")):
        return headers
    return None


@dataclass(frozen=True)
class _Email:
    """What a pasted email's delivery event says, whichever header line carries its time."""

    source: EndpointRef | None
    description: str
    observables: list[ObservableRef]


def _addresses(values: list[str], names: _Names) -> list[str]:
    return [f.value for f in names.find(" ".join(values)) if f.type == BuiltinType.EMAIL]


def _relay(headers: Mapping[str, list[str]]) -> str | None:
    """The address the mail was relayed from, as the headers name it: the first that is a valid
    IP (`999.1.1.1` is none, and an event can't be from it)."""
    for name, template in _RELAY_HEADERS:
        for v in headers.get(name, []):
            found = (m.group(1) for m in RE_RELAY_IP.finditer(template.format(v)))
            relay = next((ip for ip in found if is_ip(ip)), None)
            if relay:
                return relay
    return None


def _email_source(relay: str | None, senders: list[str]) -> EndpointRef | None:
    """The relay's address, else the sender's domain."""
    if relay:
        return {"type": BuiltinType.IP, "value": relay}
    if senders:
        return {"type": BuiltinType.DOMAIN, "value": senders[0].split(AT, 1)[1]}
    return None


def _email_description(senders: list[str], recipients: list[str], subject: str, found: list[Found]) -> str:
    """Sender, recipients, subject, and what the mail carried."""
    desc = f"Email from {senders[0] if senders else 'an unknown sender'}"
    if recipients:
        desc += f" to {', '.join(recipients[:MAX_RECIPIENTS_SHOWN])}"
    if subject:
        desc += f': "{subject}"'
    return desc + _carried(found)


def _carried(found: list[Found]) -> str:
    """What the mail links to and has attached: the first of each."""
    url = next((f.value for f in found if f.type == BuiltinType.URL), None)
    file = next((f.value for f in found if f.type == BuiltinType.FILE), None)
    return (f", linking to {url}" if url else "") + (f", with {file} attached" if file else "")


def _email(text: str, headers: Mapping[str, list[str]], names: _Names) -> _Email:
    """One delivery event for a pasted email: from the relay address the headers name, or the
    sender's domain, described as sender, recipients, subject, and what it carried."""
    found = names.find(text)
    senders = _addresses(headers.get("from", []), names)
    recipients = _addresses(headers.get("to", []) + headers.get("cc", []), names)
    subject = (headers.get("subject") or [""])[0].strip()
    return _Email(
        source=_email_source(_relay(headers), senders),
        description=_email_description(senders, recipients, subject, found)[:DESCRIPTION_MAX_CHARS],
        observables=_observable_refs(found),
    )


def _delivery(email: _Email, t: FoundTime, line_start: int) -> EventSuggestion:
    return {
        "occurred_at": iso(t.at),
        "precision": t.precision,
        "kind": EventKind.DELIVERY,
        "source": email.source,
        "target": None,
        "principal": None,
        "description_analyst": email.description,
        "observables": email.observables,
        "line_start": line_start,
    }


# ---- a log line ---------------------------------------------------------------------------


def _line_kind(line: str, kind: str, src: Found | None, dst: Found | None) -> str:
    """The line's event kind; a line naming both ends that looks like a connection is one."""
    if src and dst and kind in _RECLASSIFIABLE and CONNECTION_RULE.search(line):
        return EventKind.CONNECTION
    return kind


def _principal(found: list[Found]) -> Found | None:
    """Who acted: the first user named (a person before a machine account, `FS-PORT-03$`), else the
    first process."""
    users = [f for f in found if f.type == BuiltinType.USER]
    person = next((f for f in users if not f.value.endswith(MACHINE_ACCOUNT_SUFFIX)), None)
    return person or next(iter(users), None) or next((f for f in found if f.type == BuiltinType.PROCESS), None)


def _line_event(
    line: str, t: FoundTime, names: _Names, line_start: int, *, fields: str | None = None
) -> EventSuggestion:
    """The event one timestamped log line describes; a pasted table's row is read from `fields`,
    its cells as `key="value"` under their column names (`grids`)."""
    read = fields or line
    found = names.find(read)
    read_as = guess_kind(read)
    src, dst = ends(read, found, read_as)
    kind = _line_kind(read, read_as, src, dst)
    if kind in _ON_ONE_MACHINE and src and dst is None:
        dst, src = src, None  # it happened on the one machine named
    principal = _principal(found)
    return {
        "occurred_at": iso(t.at),
        "precision": t.precision,
        "kind": kind,
        "source": _ref(src),
        "target": _ref(dst),
        "principal": _observable_ref(principal) if principal else None,
        "description_analyst": line[:DESCRIPTION_MAX_CHARS],
        "observables": _observable_refs(found),
        "line_start": line_start,
    }


def suggest_events(
    text: str,
    known_hosts: set[str] | None = None,
    default_year: int | None = None,
    limit: int = 50,
    *,
    internal_domains: Sequence[str] = (),
) -> list[EventSuggestion]:
    """One suggestion per record with a time: a line, a Windows event as XML, a detection's fields
    (`log_records`), or an object of pasted JSON (`pasted_json`). A pasted email is one delivery.

    Args:
        text: The text, often a pasted log or email.
        known_hosts: The workspace's machine names.
        default_year: The year of syslog times, which carry none (this year when not given).
        limit: At most this many suggestions, the delivery included.
        internal_domains: The organization's internal DNS suffixes: a name under one is a machine.
    """
    names = _Names(known_hosts, tuple(internal_domains))
    records = json_records(text)
    if records is not None:
        return _record_events(records, names, default_year, limit)
    lines = _email_lines(text)
    headers = _email_headers(lines)
    if headers:
        return _email_events(_Mail(text, lines, headers), names, default_year, limit)
    grid = {row.offset: row.as_fields() for row in grid_rows(text)}
    return _record_events(log_records(text), names, default_year, limit, grid=grid)


def _record_time(record: LogRecord, default_year: int | None) -> FoundTime | None:
    """The first time of the record: of the field that gives it, else of the whole record."""
    texts = dict.fromkeys((record.time_text, record.line))
    return next((times[0] for t in texts if (times := extract_times(t, default_year))), None)


def _record_events(
    records: Iterable[LogRecord],
    names: _Names,
    default_year: int | None,
    limit: int,
    *,
    grid: Mapping[int, str] | None = None,
) -> list[EventSuggestion]:
    """One event per record with a time; a pasted table's row, by where it starts in `grid`, is read by
    its columns."""
    fields = grid or {}
    timed = ((r, t) for r in records if (t := _record_time(r, default_year)) is not None)
    return [_line_event(r.line, t, names, r.offset, fields=fields.get(r.offset)) for r, t in islice(timed, limit)]


@dataclass(frozen=True)
class _Mail:
    """A pasted email: its text, its lines, each with where it starts, and its headers."""

    text: str
    lines: list[tuple[int, str]]
    headers: Mapping[str, list[str]]


def log_descriptions(text: str) -> frozenset[str]:
    """What an event is described by when it only repeats the log it was read from: each record and each
    line of the text, cut as a description is. (An email's delivery is described in words.)"""
    records = json_records(text)
    written = [r.line for r in (log_records(text) if records is None else records)]
    return frozenset(t.strip()[:DESCRIPTION_MAX_CHARS].strip() for t in [*written, *text.splitlines()])


def _email_events(mail: _Mail, names: _Names, default_year: int | None, limit: int) -> list[EventSuggestion]:
    """The email's one delivery, at the first time its headers give, and one event per other line with a
    time, such as a log in the mail's text."""
    suggestions: list[EventSuggestion] = []
    delivered = False
    for offset, line in mail.lines:
        if len(suggestions) >= limit:
            break
        times = extract_times(line, default_year)
        if not times:
            continue
        if not RE_HEADER.match(line):
            suggestions.append(_line_event(line, times[0], names, offset))
        elif not delivered:  # the other header lines (Date:, Received:) belong to the one delivery
            suggestions.append(_delivery(_email(mail.text, mail.headers, names), times[0], offset))
            delivered = True
    return suggestions


# ---- one machine, two names ---------------------------------------------------------------


def _line_pairs(line: str, names: _Names) -> list[tuple[tuple[str, str], tuple[str, str]]]:
    domains = [f for f in names.find(line) if f.type == BuiltinType.DOMAIN]
    md = RE_DST.search(line)
    if not domains or not md:
        return []
    ip = refang(md.group(1))
    if not is_ip(ip):
        return []
    return [((BuiltinType.DOMAIN, d.value), (BuiltinType.IP, normalize(BuiltinType.IP, ip))) for d in domains]


def colocated_pairs(
    text: str, known_hosts: set[str] | None = None, *, internal_domains: Sequence[str] = ()
) -> list[tuple[tuple[str, str], tuple[str, str]]]:
    """(domain, ip) pairs named on one log line as the HTTP host and the destination address:
    evidence that two map systems may be one machine (a merge suggestion, never a merge)."""
    names = _Names(known_hosts, tuple(internal_domains))
    return [pair for line in text.splitlines() if RE_HTTP_HOST_FIELD.search(line) for pair in _line_pairs(line, names)]
