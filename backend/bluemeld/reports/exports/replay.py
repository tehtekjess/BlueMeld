"""The standalone HTML replay of a version: one self-contained page with the keyframes and the
bundled player script inline, locked down by its own Content Security Policy."""

from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any, Final

from ...core.models import Organization
from ..models import Version
from .marking import RESTRICTED

PLAYER_PATH = Path(__file__).resolve().parent.parent.parent / "static" / "replay" / "bluemeld-replay.js"
# The page runs only its inline script and style, and loads nothing.
REPLAY_CSP: Final = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:"
# The refusal of a standalone replay when the player was not built.
PLAYER_MISSING: Final = "The standalone replay player is not built; run the frontend build"


def player_available() -> bool:
    """Whether the replay player is built (the HTML export needs it)."""
    return PLAYER_PATH.exists()


def replay_withheld(tlp: str, org: Organization) -> bool:
    """Whether a version marked `tlp` is kept from a standalone replay. The page leaves BlueMeld's
    controls behind, so AMBER+STRICT and RED need an admin's opt-in (`allow_restricted_html_export`).
    The version export refuses such a replay; the close-out package gives the version as PDF only."""
    return tlp in RESTRICTED and not org.allow_restricted_html_export


def withheld_message(tlp: str) -> str:
    """The refusal of a standalone replay that `replay_withheld` keeps back."""
    return f"TLP:{tlp} versions export as standalone HTML only when an admin enables it"


# JSON escapes for the characters that mean something to the HTML parser inside a <script>: with
# none of them in the data, no text can close the block or put the parser in an escaped state.
_SCRIPT_DATA_ESCAPES: Final = str.maketrans({"<": "\\u003c", ">": "\\u003e", "&": "\\u0026"})


def _esc(s: str) -> str:
    return (s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def _script_json(value: Mapping[str, Any]) -> str:
    """`value` as JSON that is safe inside an HTML <script> element."""
    return json.dumps(value).translate(_SCRIPT_DATA_ESCAPES)


def replay_html(keyframes: Mapping[str, Any], *, title: str, tlp: str, org_name: str, number: int | str = "") -> bytes:
    """A standalone HTML page (UTF-8) that plays the keyframes with the bundled player."""
    js = PLAYER_PATH.read_text(encoding="utf-8")
    kf = _script_json(keyframes or {})
    mount = (
        f'<div id="bluemeld-replay" data-tlp="{_esc(tlp)}" data-title="{_esc(title)}" '
        f'data-version="{_esc(str(number))}" data-org="{_esc(org_name)}"></div>'
    )
    lines = [
        "<!doctype html>",
        '<html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">',
        f'<meta http-equiv="Content-Security-Policy" content="{REPLAY_CSP}">',
        f"<title>{_esc(title)} replay (TLP:{_esc(tlp)})</title></head>",
        "<body>",
        mount,
        f'<script id="bluemeld-keyframes" type="application/json">{kf}</script>',
        f"<script>{js}</script>",
        "</body></html>",
    ]
    return "\n".join(lines).encode()


def to_html(ver: Version, org_name: str) -> bytes:
    """The version's replay as a standalone HTML page."""
    return replay_html(ver.keyframes_json or {}, title=ver.title, tlp=ver.tlp, org_name=org_name, number=ver.number)
