"""The JSON export of a version: the API's full version document, with its keyframes and its TLP
marking spelled out."""

from __future__ import annotations

import json

from ...environment.mapping import served_map_document
from ...serialize import ser_version
from ..models import Version


def to_json(ver: Version) -> bytes:
    """The version as UTF-8 JSON."""
    doc = ser_version(ver, full=True)
    doc["keyframes"] = served_map_document(ver.keyframes_json)
    doc["tlp_marking"] = f"TLP:{ver.tlp}"
    return json.dumps(doc, indent=2, default=str).encode()
