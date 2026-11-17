"""The document exports of a version, PDF and DOCX: the same sections, under a header that
carries the TLP marking on every page."""

from __future__ import annotations

import io
from collections.abc import Callable, Mapping
from typing import Any, Final

from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor
from docx.text.paragraph import Paragraph
from docx.text.run import Run
from fpdf import FPDF

from ...core.models import TLP
from ...observables.models import IocState
from ...ttp.constants import FieldKind
from ..assemble import management_evidence_items
from ..models import Version
from .marking import DEFAULT_TLP_COLOR, TLP_COLORS, intel_cell_label, latin1, snapshot_of

FONT: Final = "Helvetica"
FOOTER_POINTS: Final = 8
PAGE_BREAK_MARGIN_MM: Final = 16
# Text colours (RGB).
INK: Final = (0, 0, 0)
MUTED_GREY: Final = (90, 90, 90)
SUBTITLE_GREY: Final = (80, 80, 80)
NONE_TEXT: Final = "-"

Section = tuple[str, list[str]]


class MarkedPDF(FPDF):
    """An A4 PDF whose header carries the TLP marking on black and whose footer names the version."""

    def __init__(self, tlp: str, footer_text: str) -> None:
        super().__init__(format="A4")
        self._tlp = tlp
        self._footer_text = footer_text

    def header(self) -> None:
        r, g, b = TLP_COLORS.get(self._tlp, DEFAULT_TLP_COLOR)
        self.set_fill_color(*INK)
        self.set_text_color(r, g, b)
        self.set_font(FONT, "B", 9)
        self.cell(0, 6, f"TLP:{self._tlp}", align="R", fill=True, new_x="LMARGIN", new_y="NEXT")
        self.set_text_color(*INK)
        self.ln(2)

    def footer(self) -> None:
        self.set_y(-12)
        self.set_font(FONT, "", 8)
        self.set_text_color(*MUTED_GREY)
        self.cell(0, 6, latin1(f"{self._footer_text} - page {self.page_no()}"), align="C")

    def multi_cell(self, *args: Any, **kwargs: Any) -> FPDF.MultiCellResult:
        """`FPDF.multi_cell`, but each block starts on a new line, left-aligned.

        fpdf2 leaves the cursor at the right edge after a multi_cell, and justified text
        stretches hashes and ids badly.
        """
        kwargs.setdefault("new_x", "LMARGIN")
        kwargs.setdefault("new_y", "NEXT")
        kwargs.setdefault("align", "L")
        return super().multi_cell(*args, **kwargs)


def new_pdf(ver: Version, org_name: str) -> MarkedPDF:
    """An empty PDF marked with the version's TLP, with automatic page breaks."""
    pdf = MarkedPDF(ver.tlp, f"{org_name} - {ver.title} v{ver.number} - TLP:{ver.tlp}")
    pdf.set_auto_page_break(True, PAGE_BREAK_MARGIN_MM)
    return pdf


# ---- the sections -------------------------------------------------------------------------


def _field_values(f: Mapping[str, Any]) -> str:
    vals = [(v.get("value") or v.get("label") or "") if isinstance(v, dict) else str(v) for v in f.get("values", [])]
    return ", ".join(x for x in vals if x) or ("(filled)" if f.get("satisfied") else NONE_TEXT)


def _technique(s: Mapping[str, Any]) -> list[str]:
    tech = s.get("technique") or {}
    tactic = f" ({s['tactic']})" if s.get("tactic") else ""
    last_seen = f", last seen {s['last_seen']}" if s.get("last_seen") else ""
    return [
        f"{tech.get('id') or '-'} {tech.get('name') or ''}" + tactic,
        f"First seen {s.get('first_seen') or 'unknown'}" + last_seen + f". Confidence: {s.get('confidence') or '-'}.",
    ]


def _threat_actor(s: Mapping[str, Any]) -> list[str]:
    actor = s.get("threat_actor") or {}
    line = f"{actor.get('name') or '-'} (attribution: {s.get('attribution_confidence') or 'unknown'})"
    return [line] + ([s["attribution_rationale"]] if s.get("attribution_rationale") else [])


def _observable(o: Mapping[str, Any]) -> str:
    ioc = " [IOC]" if o.get("ioc") == IocState.YES else ""
    field_label = f" - {o['field_label']}" if o.get("field_label") else ""
    return f"{o['type']}: {o['value']}" + ioc + field_label


def _event(e: Mapping[str, Any]) -> str:
    route = " -> ".join(x["label"] for x in (e.get("source"), e.get("target")) if x)
    text = e.get("description_management") or e.get("description_analyst") or ""
    return f"{e.get('occurred_at') or 'time unknown'}  {e['kind']}  " + route + f"\n{text}"


def _evidence(e: Mapping[str, Any]) -> str:
    return f"{e.get('filename') or e['id']} - {e.get('caption') or ''} - sha256 {e['sha256']}"


def _released_evidence(s: Mapping[str, Any]) -> list[str]:
    """The evidence Management received: management-visible, not tombstoned (as its version page lists it)."""
    return [_evidence(e) for e in management_evidence_items(s.get("evidence", []))] or [NONE_TEXT]


def _lines(s: Mapping[str, Any], key: str, line: Callable[[Mapping[str, Any]], str]) -> list[str]:
    """One line per item of the snapshot's `key`, or "-" when there are none."""
    return [line(x) for x in s.get(key, [])] or [NONE_TEXT]


def _system(x: Mapping[str, Any]) -> str:
    return f"{x['role']}: {x['label']} ({x['band']})"


def _investigation(i: Mapping[str, Any]) -> str:
    return f"#{i['number']} {i['title']}"


def _reported_fields(s: Mapping[str, Any]) -> list[str]:
    return [f"{f['label']}: {_field_values(f)}" for f in s.get("fields", []) if f.get("kind") != FieldKind.SUPPORT]


def _waived(s: Mapping[str, Any]) -> list[Section]:
    if not s.get("waived_gaps"):
        return []
    return [("Waived items", [f"{g['text']} Waived: {g['reason']}" for g in s["waived_gaps"]])]


def report_sections(ver: Version) -> list[Section]:
    """Section heading -> paragraphs, shared by PDF and DOCX."""
    s = snapshot_of(ver)
    return [
        ("Management text", [ver.management_text or NONE_TEXT]),
        ("Technique", _technique(s)),
        ("Threat actor", _threat_actor(s)),
        ("Behavior", [s.get("behavior") or NONE_TEXT]),
        ("Reported fields", _reported_fields(s)),
        ("Systems", _lines(s, "systems", _system)),
        ("Observables", _lines(s, "observables", _observable)),
        ("Events", _lines(s, "events", _event)),
        (f"{intel_cell_label(ver)} assessment", [s.get("intel_assessment") or NONE_TEXT]),
        ("Investigations", _lines(s, "investigations", _investigation)),
        ("Evidence", _released_evidence(s)),
        *_waived(s),
    ]


def _subtitle(ver: Version, sep: str) -> str:
    """When the version was created (and accepted), in UTC; `sep` separates the parts."""
    accepted = f"{sep}accepted {ver.accepted_at:%Y-%m-%d %H:%M} UTC" if ver.accepted_at else ""
    return f"created {ver.created_at:%Y-%m-%d %H:%M} UTC" + accepted


# ---- PDF ----------------------------------------------------------------------------------


def to_pdf(ver: Version, org_name: str) -> bytes:
    """The version as a PDF document."""
    pdf = new_pdf(ver, org_name)
    pdf.add_page()
    pdf.set_font(FONT, "B", 18)
    pdf.multi_cell(0, 9, latin1(ver.title))
    pdf.set_font(FONT, "", 10)
    pdf.set_text_color(*SUBTITLE_GREY)
    pdf.multi_cell(0, 5, latin1(f"Version {ver.number} - {ver.state} - " + _subtitle(ver, " - ")))
    if ver.change_note:
        pdf.multi_cell(0, 5, latin1(f"Change note: {ver.change_note}"))
    pdf.set_text_color(*INK)
    for heading, paras in report_sections(ver):
        pdf.ln(3)
        pdf.set_font(FONT, "B", 12)
        pdf.cell(0, 7, latin1(heading), new_x="LMARGIN", new_y="NEXT")
        pdf.set_font(FONT, "", 10)
        for t in paras:
            pdf.multi_cell(0, 5, latin1(t or NONE_TEXT))
    return bytes(pdf.output())


# ---- DOCX ---------------------------------------------------------------------------------


def _marking_rgb(tlp: str) -> tuple[int, int, int]:
    """The marking's colour in a Word header: TLP:CLEAR prints black, since white would not show."""
    return INK if tlp == TLP.CLEAR else TLP_COLORS.get(tlp, DEFAULT_TLP_COLOR)


def _page_number_field(run: Run) -> None:
    """Make `run` show the page it is on (Word's PAGE field), as the PDF footer's "page n" does."""
    begin, instruction, end = OxmlElement("w:fldChar"), OxmlElement("w:instrText"), OxmlElement("w:fldChar")
    begin.set(qn("w:fldCharType"), "begin")
    instruction.set(qn("xml:space"), "preserve")
    instruction.text = "PAGE"
    end.set(qn("w:fldCharType"), "end")
    run.element.extend([begin, instruction, end])


def _footer(paragraph: Paragraph, text: str) -> None:
    """The footer line: `text - page n`, small."""
    paragraph.add_run(f"{text} - page ").font.size = Pt(FOOTER_POINTS)
    number = paragraph.add_run()
    number.font.size = Pt(FOOTER_POINTS)
    _page_number_field(number)


def to_docx(ver: Version, org_name: str) -> bytes:
    """The version as a Word document."""
    d = Document()
    for sec in d.sections:
        run = sec.header.paragraphs[0].add_run(f"TLP:{ver.tlp}")
        run.bold = True
        run.font.color.rgb = RGBColor(*_marking_rgb(ver.tlp))
        _footer(sec.footer.paragraphs[0], f"{org_name} - {ver.title} v{ver.number} - TLP:{ver.tlp}")
    d.add_heading(ver.title, 0)
    d.add_paragraph(f"Version {ver.number} ({ver.state}); " + _subtitle(ver, "; "))
    if ver.change_note:
        d.add_paragraph(f"Change note: {ver.change_note}")
    for heading, paras in report_sections(ver):
        d.add_heading(heading, 1)
        for t in paras:
            d.add_paragraph(t or NONE_TEXT, style="List Bullet" if len(paras) > 1 else None)
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()
