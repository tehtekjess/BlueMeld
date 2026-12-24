"""A pasted log read as records, each of them one event suggestion (`suggestions.suggest_events`): a line,
or the lines that belong together, so that the machine a record names on one line and the time it gives
on another make one event:

- a Windows event exported as XML (`<Event>` to `</Event>`), its fields written as Splunk writes them:
  `Provider=… EventID=4769 Computer=DC01 TargetUserName=…`;
- the fields of a detection, or of PowerShell's `Format-List`: lines that each start with a field
  (`Host: WKS-07`), of which one gives a time. Where two do, nothing says which is the event's, and each
  line is a record.
"""

from __future__ import annotations

import html
import re
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from typing import Final

from .timestamps import extract_times

XML_END: Final = "</Event>"
NEWLINE: Final = "\n"
QUOTE: Final = '"'
SPACE: Final = " "
# What Windows writes in a field with no value.
NO_VALUE: Final = frozenset({"", "-"})
# Between a detection's lines once they are one, as tools part the fields they write on one line.
FIELD_GAP: Final = "  "
RE_XML_START = re.compile(r"<Event(?=[\s>])")
RE_XML_TIME = re.compile(r"<TimeCreated\s+SystemTime=[\"']([^\"'<>]{1,64})[\"']")
RE_XML_ID = re.compile(r"<EventID[^<>]{0,64}>\s*(\d{1,6})\s*</EventID>")
RE_XML_PROVIDER = re.compile(r"<Provider\s+Name=[\"']([^\"'<>]{1,256})[\"']")
RE_XML_COMPUTER = re.compile(r"<Computer>([^<>]{1,256})</Computer>")
RE_XML_DATA = re.compile(r"<Data\s+Name=[\"']([^\"'<>]{1,128})[\"']\s*>([^<]*)</Data>")
# The field a line starts with, with a value after it: `Host: WKS-07`, `TimeCreated  : 2026-…`. A time
# (`08:41`), a drive (`C:\`) and a link have no space after their colon.
RE_FIELD_LINE = re.compile(r"([A-Za-z][\w./()-]{0,30}(?: [\w./()-]{1,30}){0,5})\s{0,20}:\s+\S")


@dataclass(frozen=True)
class LogRecord:
    """One record of a pasted log: where its first line starts in the text, the record on one line, and
    the text its time is read from."""

    offset: int
    line: str
    time_text: str


def log_records(text: str) -> Iterator[LogRecord]:
    """The records of a pasted log, in order. Every line is in one."""
    at = 0
    for start, end in _xml_events(text):
        line_start = text.rfind(NEWLINE, 0, start) + 1
        record = _windows_event(text[start:end], line_start)
        if record is not None:
            yield from _by_fields(text[at:line_start], at)
            yield record
            at = end
    yield from _by_fields(text[at:], at)


# ---- a Windows event as XML ---------------------------------------------------------------


def _xml_events(text: str) -> Iterator[tuple[int, int]]:
    """Where each `<Event>` starts and ends, one inside another left out."""
    event = RE_XML_START.search(text)
    while event is not None:
        close = text.find(XML_END, event.end())
        if close < 0:
            return
        end = close + len(XML_END)
        yield event.start(), end
        event = RE_XML_START.search(text, end)


def _windows_event(xml: str, offset: int) -> LogRecord | None:
    """The record of one `<Event>`; None for another tool's, which has no event ID."""
    event_id = RE_XML_ID.search(xml)
    if event_id is None:
        return None
    provider, computer, time = (rx.search(xml) for rx in (RE_XML_PROVIDER, RE_XML_COMPUTER, RE_XML_TIME))
    fields = [
        ("Provider", provider.group(1) if provider else ""),
        ("EventID", event_id.group(1)),
        ("Computer", computer.group(1) if computer else ""),
        *RE_XML_DATA.findall(xml),
    ]
    written = (_field(name, value) for name, value in fields)
    return LogRecord(offset, SPACE.join(f for f in written if f), time.group(1) if time else xml)


def _field(name: str, value: str) -> str:
    """`Name=value`, a value with spaces in quotes; empty for a field with no value."""
    v = SPACE.join(html.unescape(value).split())
    if v in NO_VALUE:
        return ""
    return f'{name}="{v}"' if SPACE in v and QUOTE not in v else f"{name}={v}"


# ---- a detection's fields -----------------------------------------------------------------


def _by_fields(text: str, start: int) -> Iterator[LogRecord]:
    """The records of the text from `start`: lines in a row that each start with a field are one, up to
    the line that starts with the same field as the first (the next record); any other line is its own."""
    run: list[LogRecord] = []
    first_field = ""
    offset = start
    for raw in text.splitlines(keepends=True):
        line = LogRecord(offset, raw.strip(), raw.strip())
        offset += len(raw)
        field = RE_FIELD_LINE.match(line.line)
        if field is None or field.group(1) == first_field:
            yield from _joined(run)
            run = []
        if field is None:
            yield line
            continue
        first_field = field.group(1) if not run else first_field
        run.append(line)
    yield from _joined(run)


def _joined(run: Sequence[LogRecord]) -> Sequence[LogRecord]:
    """The run's lines as one record if one of them gives a time, else as they are."""
    timed = [line for line in run if extract_times(line.line)]
    if len(timed) != 1:
        return run
    return [LogRecord(run[0].offset, FIELD_GAP.join(line.line for line in run), timed[0].line)]
