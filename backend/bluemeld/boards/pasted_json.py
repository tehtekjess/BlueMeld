"""Pasted JSON read as records: one object, an array of objects (Kibana's documents, pretty-printed
over many lines), or objects one after another (one per line, NDJSON, or pretty-printed back to
back). Each record is one event suggestion (`suggestions.suggest_events`), read from its own fields
rather than line by line.

A record is written on one line with its nested keys dotted (`{"source": {"ip": …}}` becomes
`"source.ip": …`), the way ECS names its fields, so the extractor and the suggestion rules read its
time, source, destination and user as they read any key-value line.
"""

from __future__ import annotations

import json
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from typing import Any, Final

from .timestamps import TIME_KEYS

# The fields a record's time is read from, the first one it has: the time keys, then ECS's event
# times; a record with none of them is read for any time in it.
RECORD_TIME_KEYS: Final = (*TIME_KEYS, "event.created", "event.start")
# Between a nested object's key and its fields' (`source.ip`), as ECS names them.
KEY_SEP: Final = "."
# Objects nested deeper than this are kept whole rather than dotted.
MAX_DOTTED_DEPTH: Final = 16
_OPENERS: Final = "{["
_ARRAY_END: Final = "]"
_BETWEEN_ITEMS: Final = " \t\r\n,"


@dataclass(frozen=True)
class JsonRecord:
    """One object of pasted JSON: where it starts in the text, the object on one line with dotted
    keys, and the text its time is read from (its first time field, else the whole line)."""

    offset: int
    line: str
    time_text: str


def json_records(text: str) -> list[JsonRecord] | None:
    """The records of pasted JSON, in order; None when the text is not one object, an array of
    objects, or objects one after another."""
    objects = _objects(text)
    if objects is None:
        return None
    return [_record(offset, obj) for offset, obj in objects]


def _objects(text: str) -> list[tuple[int, dict[str, Any]]] | None:
    start = len(text) - len(text.lstrip())
    if start >= len(text) or text[start] not in _OPENERS:
        return None
    try:
        whole = json.loads(text)
    except (ValueError, RecursionError):
        return _stream(text, start)
    if isinstance(whole, dict):
        return [(start, whole)]
    if isinstance(whole, list) and whole and all(isinstance(o, dict) for o in whole):
        return list(_array_items(text, start + 1))
    return None


def _array_items(text: str, pos: int) -> Iterator[tuple[int, dict[str, Any]]]:
    """The objects of the array whose items start at `pos`, with where each starts."""
    decoder = json.JSONDecoder()
    while True:
        while pos < len(text) and text[pos] in _BETWEEN_ITEMS:
            pos += 1
        if pos >= len(text) or text[pos] == _ARRAY_END:
            return
        obj, pos_after = decoder.raw_decode(text, pos)
        yield pos, obj
        pos = pos_after


def _stream(text: str, pos: int) -> list[tuple[int, dict[str, Any]]] | None:
    """Objects written one after another from `pos`, whitespace between them: one per line
    (NDJSON), or pretty-printed documents back to back as Kibana's Discover copies them. None as
    soon as anything else comes."""
    decoder = json.JSONDecoder()
    out: list[tuple[int, dict[str, Any]]] = []
    while pos < len(text):
        try:
            obj, pos_after = decoder.raw_decode(text, pos)
        except (ValueError, RecursionError):
            return None
        if not isinstance(obj, dict):
            return None
        out.append((pos, obj))
        pos = pos_after + len(text[pos_after:]) - len(text[pos_after:].lstrip())
    return out or None


def _dotted(obj: Mapping[str, Any], prefix: str = "", depth: int = 0) -> dict[str, Any]:
    """The object's fields with nested objects' keys joined by dots: {"source": {"ip": x}} is
    {"source.ip": x}."""
    out: dict[str, Any] = {}
    for k, v in obj.items():
        key = f"{prefix}{k}"
        if isinstance(v, dict) and depth < MAX_DOTTED_DEPTH:
            out.update(_dotted(v, f"{key}{KEY_SEP}", depth + 1))
        else:
            out[key] = v
    return out


def _record(offset: int, obj: Mapping[str, Any]) -> JsonRecord:
    fields = _dotted(obj)
    line = json.dumps(fields, ensure_ascii=False, default=str)
    time_key = next((k for k in RECORD_TIME_KEYS if k in fields), None)
    time_text = json.dumps({time_key: fields[time_key]}, default=str) if time_key else line
    return JsonRecord(offset=offset, line=line, time_text=time_text)
