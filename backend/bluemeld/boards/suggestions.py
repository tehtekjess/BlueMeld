"""Event suggestions: one proposed timeline event per timestamped line of text, and one delivery
event for a pasted email; also the (domain, ip) pairs a log line ties together.

Suggestions are only proposals: the team turns one into an event with one click.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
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
from .extractor import Found, extract_observables, normalize
from .extractor_patterns import AT
from .grids import grid_rows
from .models import EventKind
from .pasted_json import JsonRecord, json_records
from .timestamps import FoundTime, extract_times

DESCRIPTION_MAX_CHARS: Final = 500
# A machine account ends in a dollar sign (`FS-PORT-03$`).
MACHINE_ACCOUNT_SUFFIX: Final = "$"
MAX_RECIPIENTS_SHOWN: Final = 3

_KIND_RULES: Final[list[tuple[EventKind, re.Pattern[str]]]] = [
    # A system cut off the network. A connection a firewall blocked is a connection, and a container none.
    (EventKind.CONTAINMENT, re.compile(r"\b(isolat\w*|containment|contained|quarantin\w*)\b", re.I)),
    (
        EventKind.EXFIL,
        re.compile(r"\b(exfil|rclone|mega\.nz|upload(ed)? to|bytes_out=\d{7,}|staged .* archive)", re.I),
    ),
    (
        EventKind.MOVEMENT,
        re.compile(
            r"\b(psexec|wmic? .*/node|winrm|rdp|remote desktop|lateral|smbexec|remote service|4648)\b"
            r"|\b(admin|c|ipc)\$",
            re.I,
        ),
    ),
    (
        EventKind.PERSISTENCE,
        re.compile(
            r"\b(schtasks|scheduled task|service install|7045|4698|run ?key|currentversion\\run|startup folder"
            r"|crontab|systemd unit|wmi subscription)",
            re.I,
        ),
    ),
    (
        EventKind.AUTH,
        re.compile(
            r"\b(logon|log-on|login|logged on|authenticat|4624|4625|4768|4769|4771|kerberos|ntlm"
            r"|accepted password|failed password|sign-?in)",
            re.I,
        ),
    ),
    (
        EventKind.DISCOVERY,
        re.compile(
            r"\b(whoami|net (user|group|view)|nltest|ipconfig|systeminfo|adfind|bloodhound|sharphound|nmap|scan"
            r"|enumerat|discovery)\b",
            re.I,
        ),
    ),
    (
        EventKind.DELIVERY,
        re.compile(r"\b(accepted message|delivered|attachment=|mail from|rcpt to|smtp|message-id)", re.I),
    ),
    (
        EventKind.EXECUTION,
        re.compile(
            r"\b(process ?create|spawn|executed|4688|sysmon.*(event ?id|eid)[ =:]*1\b|command ?line|cmdline"
            r"|powershell|cmd\.exe|rundll32|regsvr32|mshta|wscript|cscript|image=|parent)",
            re.I,
        ),
    ),
    (
        EventKind.CONNECTION,
        re.compile(
            r"(\b(connect\w*|conn|dst_?port|dest_port|dport|dpt|proxy|firewall|outbound|inbound|https?|tls|ssl|dns"
            r"|query|beacon\w*|sni|ja3|flow|bytes_(?:in|out))\b|get /|post /|->)",
            re.I,
        ),
    ),
]
_CONNECTION_RULE: Final = _KIND_RULES[-1][1]
# Kinds that a line naming both ends is read as a connection instead of, when it looks like one.
_RECLASSIFIABLE: Final = frozenset({EventKind.EXECUTION, EventKind.PERSISTENCE, EventKind.DISCOVERY, EventKind.OTHER})
# Kinds that happen on one machine: a lone endpoint is where it happened (the target).
_ON_ONE_MACHINE: Final = frozenset({EventKind.EXECUTION, EventKind.PERSISTENCE, EventKind.DISCOVERY})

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


def guess_kind(line: str) -> str:
    """The event kind a line reads as: the first kind whose words it uses, else `other`."""
    return next((kind for kind, rx in _KIND_RULES if rx.search(line)), EventKind.OTHER)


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
    if src and dst and kind in _RECLASSIFIABLE and _CONNECTION_RULE.search(line):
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


def _lines(text: str) -> Iterator[tuple[int, str]]:
    """Each line, stripped, with the offset it starts at in the text."""
    offset = 0
    for line in text.splitlines(keepends=True):
        yield offset, line.strip()
        offset += len(line)


def suggest_events(
    text: str,
    known_hosts: set[str] | None = None,
    default_year: int | None = None,
    limit: int = 50,
    *,
    internal_domains: Sequence[str] = (),
) -> list[EventSuggestion]:
    """One suggestion per line that carries a timestamp; a pasted email is one delivery; pasted JSON
    (one object, an array, or one object per line) is one suggestion per object with a time.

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
    return _line_events(text, names, default_year, limit)


def _record_events(
    records: list[JsonRecord], names: _Names, default_year: int | None, limit: int
) -> list[EventSuggestion]:
    """One event per JSON record with a time, read from its own fields (its first time field)."""
    suggestions: list[EventSuggestion] = []
    for r in records:
        if len(suggestions) >= limit:
            break
        times = extract_times(r.time_text, default_year) or extract_times(r.line, default_year)
        if times:
            suggestions.append(_line_event(r.line, times[0], names, r.offset))
    return suggestions


def _line_events(text: str, names: _Names, default_year: int | None, limit: int) -> list[EventSuggestion]:
    """One event per timestamped line, the header lines of a pasted email being its one delivery,
    and a pasted table's rows read by their columns."""
    suggestions: list[EventSuggestion] = []
    email_lines = _email_lines(text)
    headers = _email_headers(email_lines)
    email_done = False
    grid = {row.offset: row.as_fields() for row in grid_rows(text)}
    for offset, line in email_lines if headers else _lines(text):
        if len(suggestions) >= limit:
            break
        times = extract_times(line, default_year)
        if not times:
            continue
        if headers and RE_HEADER.match(line):
            # header lines (Date:, Received:) belong to the one delivery event
            if not email_done:
                suggestions.append(_delivery(_email(text, headers, names), times[0], offset))
                email_done = True
            continue
        suggestions.append(_line_event(line, times[0], names, offset, fields=grid.get(offset)))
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
