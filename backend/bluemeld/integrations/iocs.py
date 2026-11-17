"""Indicator files: CSV, a STIX 2.1 bundle, or a MISP event, read into (type, value, note) rows.

Used by the IOC import on a workspace and by Intel's bulletin import.
"""

from __future__ import annotations

import csv
import io
import json
from collections.abc import Mapping
from typing import Any, Final

from ..boards.extractor import extract_observables

# One indicator: (observable type, value, note).
Ioc = tuple[str, str, str]

JSON_STARTS: Final = ("{", "[")
STIX_BUNDLE: Final = "bundle"
STIX_INDICATOR: Final = "indicator"
STIX_FILE: Final = "file"
# STIX cyber-observable types that carry one `value`, and the observable type each becomes.
STIX_VALUE_TYPES: Final = {
    "ipv4-addr": "ip",
    "ipv6-addr": "ip",
    "domain-name": "domain",
    "url": "url",
    "email-addr": "email",
}
# MISP attribute types BlueMeld reads, and the observable type each becomes.
MISP_TYPES: Final = {
    "ip-dst": "ip",
    "ip-src": "ip",
    "domain": "domain",
    "hostname": "domain",
    "url": "url",
    "md5": "hash",
    "sha1": "hash",
    "sha256": "hash",
    "sha512": "hash",
    "imphash": "hash",
    "ja3-fingerprint-md5": "hash",
    "jarm-fingerprint": "hash",
    "ssdeep": "hash",
    "tlsh": "hash",
    "email-src": "email",
    "email-dst": "email",
    "email-subject": "email_subject",
    "user-agent": "user_agent",
    "regkey": "registry",
    "filename": "file",
    "mac-address": "mac",
    "AS": "asn",
    "vulnerability": "cve",
}
# A CSV row whose first cell is one of these is the header.
CSV_HEADER_CELLS: Final = frozenset({"kind", "type"})


def parse_iocs(text: str) -> list[Ioc]:
    """CSV (type,value[,note]), STIX 2.1 bundle, or MISP event JSON -> [(type, value, note)].

    A CSV row with a single cell is searched for observables. Unknown STIX objects and MISP
    attribute types are skipped.

    Raises:
        json.JSONDecodeError: The text looks like JSON but is not.
    """
    if text.lstrip().startswith(JSON_STARTS):
        return _from_json(json.loads(text))
    return _from_csv(text)


def _from_json(data: object) -> list[Ioc]:
    """The rows of a STIX bundle or a MISP event. The JSON is untyped: a part of the wrong JSON
    type counts as missing, and an item without what it needs is skipped."""
    if isinstance(data, dict) and data.get("type") == STIX_BUNDLE:
        return _from_stix(data)
    event = data.get("Event", data) if isinstance(data, dict) else {}
    return _from_misp(event) if isinstance(event, Mapping) else []


def _items(value: object) -> list[Mapping[str, Any]]:
    """The JSON objects in a list value; anything else (not a list, an item not an object) is skipped."""
    return [v for v in value if isinstance(v, Mapping)] if isinstance(value, list) else []


def _text(o: Mapping[str, Any], key: str) -> str:
    """The object's string property `key`; "" when it is missing or not a string."""
    value = o.get(key)
    return value if isinstance(value, str) else ""


def _from_stix(bundle: Mapping[str, Any]) -> list[Ioc]:
    out: list[Ioc] = []
    for o in _items(bundle.get("objects")):
        out += _stix_object(o)
    return out


def _stix_object(o: Mapping[str, Any]) -> list[Ioc]:
    """The values in one STIX object: an indicator's pattern, a cyber-observable, or a file's hashes."""
    kind = _text(o, "type")
    if kind == STIX_INDICATOR:
        return _stix_indicator(o)
    if kind in STIX_VALUE_TYPES:
        return _stix_value(o, STIX_VALUE_TYPES[kind])
    if kind == STIX_FILE:
        return _stix_file_hashes(o)
    return []


def _stix_indicator(o: Mapping[str, Any]) -> list[Ioc]:
    pattern = _text(o, "pattern")
    return [(f.type, f.value, _text(o, "name")) for f in extract_observables(pattern)] if pattern else []


def _stix_value(o: Mapping[str, Any], kind: str) -> list[Ioc]:
    value = _text(o, "value")
    return [(kind, value, "")] if value else []


def _stix_file_hashes(o: Mapping[str, Any]) -> list[Ioc]:
    hashes = o.get("hashes")
    values = hashes.values() if isinstance(hashes, Mapping) else []
    return [("hash", v, _text(o, "name")) for v in values if isinstance(v, str) and v]


def _from_misp(event: Mapping[str, Any]) -> list[Ioc]:
    out: list[Ioc] = []
    for a in _items(event.get("Attribute")):
        kind = MISP_TYPES.get(_text(a, "type"))
        value = _text(a, "value")
        if kind and value:
            out.append((kind, value, _text(a, "comment")))
    return out


def _from_csv(text: str) -> list[Ioc]:
    out: list[Ioc] = []
    for row in csv.reader(io.StringIO(text)):
        out += _csv_row(row)
    return out


def _csv_row(row: list[str]) -> list[Ioc]:
    if not row or row[0].strip().lower() in CSV_HEADER_CELLS:
        return []
    kind, *rest = row
    if not rest:
        return [(f.type, f.value, "") for f in extract_observables(kind)]
    value, *notes = rest
    return [(kind.strip().lower(), value.strip(), notes[0].strip() if notes else "")]
