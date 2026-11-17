"""Tables pasted from a search tool (Splunk's `| table` and `| stats`, Kibana's Discover grid): a
header row of field names, then rows whose cells line up under it. Each cell is read as its column's
field, `key=value`, so the extractor and the event suggestions read a grid as they read a log line.

A header is a line of whitespace-separated names, at least two of them fields BlueMeld knows. A row
belongs to the grid while each column start falls after a space in it (or past its end); cells may
hold spaces (a user agent), so they are sliced by the header's column starts, never split on spaces.
A blank line, a comment (`#`) or a row that doesn't line up ends the grid.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Final

# The columns whose cells the extractor types (`extractor_patterns.grid_kind`): a user agent, an
# account, or a machine.
UA_COLUMNS: Final = frozenset({"http_user_agent", "useragent", "user_agent", "user_agent.original"})
ACCOUNT_COLUMNS: Final = frozenset({"user", "user.name", "account_name", "target_user_name", "src_user"})
MACHINE_COLUMNS: Final = frozenset({"host", "host.name", "computername", "workstation", "workstation_name"})
# The field names a header must name at least two of (lower case): the columns above, and times, ends,
# events, web requests and processes as Splunk's and Kibana's Windows and web data name them.
KNOWN_COLUMNS: Final = (
    UA_COLUMNS
    | ACCOUNT_COLUMNS
    | MACHINE_COLUMNS
    | frozenset(
        {
            "_time",
            "@timestamp",
            "timestamp",
            "time",
            "src",
            "src_ip",
            "src_host",
            "source",
            "source.ip",
            "source_address",
            "source_network_address",
            "client_address",
            "dest",
            "dest_ip",
            "dest_host",
            "dst",
            "destination.ip",
            "eventcode",
            "event.code",
            "uri_path",
            "url",
            "process.name",
            "process",
            "action",
        }
    )
)
MIN_KNOWN_COLUMNS: Final = 2
COMMENT: Final = "#"
SPACE: Final = " "
RE_HEADER_TOKEN = re.compile(r"\S+")
# Characters of a field name: a header token with anything else is no field (a sentence).
RE_FIELD_NAME = re.compile(r"[@A-Za-z_][\w.@()-]*")


@dataclass(frozen=True)
class GridCell:
    """One cell: its column's field name (lower case), where its value starts and ends in the text,
    and the value."""

    key: str
    start: int
    end: int
    value: str


@dataclass(frozen=True)
class GridRow:
    """One row: where its line starts in the text, and its cells."""

    offset: int
    cells: tuple[GridCell, ...]

    def as_fields(self) -> str:
        """The row as key=value fields (`host="FS-ENG-01" Source_Address="10.88.10.17"`)."""
        return " ".join(f'{c.key}="{c.value}"' for c in self.cells if c.value)


def _columns(line: str) -> list[tuple[int, str]] | None:
    """The header's column starts and field names (lower case); None when the line is no header."""
    tokens = [(m.start(), m.group(0)) for m in RE_HEADER_TOKEN.finditer(line)]
    if not all(RE_FIELD_NAME.fullmatch(t) for _, t in tokens):
        return None
    known = sum(1 for _, t in tokens if t.lower() in KNOWN_COLUMNS)
    return [(start, t.lower()) for start, t in tokens] if known >= MIN_KNOWN_COLUMNS else None


def _lines_up(line: str, columns: list[tuple[int, str]]) -> bool:
    """Whether every column start after the first falls after a space in the row, or past its end."""
    return all(start >= len(line) or line[start - 1] == SPACE for start, _ in columns[1:])


def _cells(line: str, offset: int, columns: list[tuple[int, str]]) -> tuple[GridCell, ...]:
    """The row's cells, sliced by the column starts, each trimmed."""
    out: list[GridCell] = []
    for i, (start, key) in enumerate(columns):
        end = columns[i + 1][0] if i + 1 < len(columns) else len(line)
        raw = line[start:end]
        value = raw.strip()
        lead = len(raw) - len(raw.lstrip())
        out.append(GridCell(key, offset + start + lead, offset + start + lead + len(value), value))
    return tuple(out)


def grid_rows(text: str) -> list[GridRow]:
    """The rows of every grid in the text, in order."""
    rows: list[GridRow] = []
    columns: list[tuple[int, str]] | None = None
    offset = 0
    for raw in text.splitlines(keepends=True):
        line = raw.rstrip("\r\n")
        if not line.strip() or line.lstrip().startswith(COMMENT):
            columns = None
        elif columns is not None and _lines_up(line, columns):
            rows.append(GridRow(offset, _cells(line, offset, columns)))
        else:
            columns = _columns(line)
        offset += len(raw)
    return rows
