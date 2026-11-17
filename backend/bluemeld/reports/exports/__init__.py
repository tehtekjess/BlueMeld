"""TTP report version exports: PDF, DOCX, STIX 2.1, MISP event JSON, JSON, standalone HTML
replay, PDF storyboard. Every export carries the version's TLP marking and renders only the
version's frozen snapshot. Only vetted IOCs (`ioc == "yes"`) become indicators.

Each format has its own module; this package exposes them together (`exports.to_pdf(...)`).
"""

from __future__ import annotations

from .document import report_sections, to_docx, to_pdf
from .marking import RESTRICTED, TLP2_MARKINGS, TLP_COLORS, tlp_file_label
from .misp import to_misp
from .replay import PLAYER_MISSING, player_available, replay_html, replay_withheld, to_html, withheld_message
from .stix import to_stix
from .storyboard import BAND_FILL, STATE_COLORS, storyboard_pdf, to_storyboard
from .version_json import to_json

__all__ = [
    "BAND_FILL",
    "PLAYER_MISSING",
    "RESTRICTED",
    "STATE_COLORS",
    "TLP2_MARKINGS",
    "TLP_COLORS",
    "player_available",
    "replay_html",
    "replay_withheld",
    "report_sections",
    "storyboard_pdf",
    "to_docx",
    "to_html",
    "to_json",
    "to_misp",
    "to_pdf",
    "to_stix",
    "tlp_file_label",
    "to_storyboard",
    "withheld_message",
]
