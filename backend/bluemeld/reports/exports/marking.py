"""What every export of a version shares: its TLP marking (colours, the STIX marking definitions and
the label in file names), stable identifiers, Latin-1 text for the PDF fonts, and the frozen snapshot it
renders."""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from typing import Any, Final

from sqlalchemy.orm import object_session

from ...core.models import DEFAULT_LABELS, TLP, Organization
from ...observables.models import IocState
from ..models import Version

# The namespace of every stable (UUIDv5) identifier the exports mint.
NS: Final = uuid.UUID("7b0c4e59-0f4a-4d8e-9f1e-2b1f4c9a6d11")

# RGB of each TLP 2.0 marking as the PDF and DOCX headers print it.
TLP_COLORS: Final[Mapping[str, tuple[int, int, int]]] = {
    TLP.CLEAR: (255, 255, 255),
    TLP.GREEN: (51, 255, 0),
    TLP.AMBER: (255, 192, 0),
    TLP.AMBER_STRICT: (255, 192, 0),
    TLP.RED: (255, 43, 43),
}
# An unknown marking prints as AMBER.
DEFAULT_TLP_COLOR: Final = TLP_COLORS[TLP.AMBER]
# OASIS TLP 2.0 marking definitions (STIX extension-definition--60a3c5c5-0d10-413e-aab3-9e08dde9e88d)
TLP2_MARKINGS: Final[Mapping[str, str]] = {
    TLP.CLEAR: "marking-definition--94868c89-83c2-464b-929b-a1a8aa3c8487",
    TLP.GREEN: "marking-definition--bab4a63c-aed9-4cf5-a766-dfca5abac2bb",
    TLP.AMBER: "marking-definition--55d920b0-5e8b-4f79-9ee9-91f868d9b421",
    TLP.AMBER_STRICT: "marking-definition--939a9414-2ddd-4d32-a0cd-375ea402b003",
    TLP.RED: "marking-definition--e828b379-4e03-4974-9ac4-e53a884c97c1",
}
# Markings whose standalone HTML replay needs an admin's opt-in.
RESTRICTED: Final = (TLP.AMBER_STRICT, TLP.RED)

# Typography the PDF's Latin-1 core fonts cannot print, and what they print instead.
_LATIN1_REPLACEMENTS: Final = {
    "\u2018": "'",  # left single quotation mark
    "\u2019": "'",  # right single quotation mark
    "\u201c": '"',  # left double quotation mark
    "\u201d": '"',  # right double quotation mark
    "\u2013": "-",  # en dash
    "\u2014": "-",  # em dash
    "\u2026": "...",  # ellipsis
    "\u2192": "->",  # rightwards arrow
    "\u00a0": " ",  # no-break space
    "\u2022": "*",  # bullet
    "\u2264": "<=",
    "\u2265": ">=",
}


def tlp_file_label(tlp: str) -> str:
    """A marking as file names carry it: `TLP-AMBER-STRICT` (a `+` is not safe everywhere)."""
    return f"TLP-{tlp.replace('+', '-')}"


def stable_id(kind: str, *parts: str) -> str:
    """A STIX identifier of `kind` that is the same every time it is minted from the same parts."""
    return f"{kind}--{uuid.uuid5(NS, '|'.join(parts))}"


def latin1(s: str | None) -> str:
    """The text as the PDF's core fonts can print it: typography replaced, anything else `?`."""
    s = s or ""
    for a, b in _LATIN1_REPLACEMENTS.items():
        s = s.replace(a, b)
    return s.encode("latin-1", "replace").decode("latin-1")


def snapshot_of(ver: Version) -> dict[str, Any]:
    """The version's frozen snapshot (empty for a version without one)."""
    return ver.snapshot_json or {}


def intel_cell_label(ver: Version) -> str:
    """The organization's display label for the Intel cell, so exports use the org's wording."""
    s = object_session(ver)
    org = s.get(Organization, ver.org_id) if s is not None else None
    return org.labels()["intel_cell"] if org else DEFAULT_LABELS["intel_cell"]


def vetted_iocs(snap: Mapping[str, Any]) -> list[dict[str, Any]]:
    """The snapshot's observables someone vetted as IOCs; only these become indicators."""
    return [o for o in snap.get("observables", []) if o.get("ioc") == IocState.YES]
