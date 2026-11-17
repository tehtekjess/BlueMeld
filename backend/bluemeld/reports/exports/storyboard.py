"""The storyboard export: the version's replay as a PDF, one landscape page per step with the map
at that step (the bands, the trail so far, this step's edges, the node states) beside the
step's card."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

from fpdf import FPDF

from ...environment.map_layout import World
from ...environment.mapping import world_of
from ...environment.models import Band, SystemState
from ..constants import AnimationType
from ..models import Version
from .document import FONT, INK, MUTED_GREY, new_pdf
from .marking import latin1

# Node fill by state (RGB).
STATE_COLORS: Final[Mapping[str, tuple[int, int, int]]] = {
    SystemState.UNTOUCHED: (180, 186, 196),
    SystemState.TOUCHED: (242, 176, 53),
    SystemState.COMPROMISED: (220, 53, 69),
    SystemState.CONTAINED: (52, 120, 246),
}
# Background of each band (RGB).
BAND_FILL: Final[Mapping[str, tuple[int, int, int]]] = {
    Band.RED: (253, 236, 236),
    Band.GREY: (241, 242, 244),
    Band.BLUE: (234, 242, 253),
}
BAND_LABEL_GREY: Final = (110, 110, 110)
TRAIL_GREY: Final = (200, 200, 200)
EDGE_RED: Final = (220, 53, 69)
OUTLINE_GREY: Final = (40, 40, 40)
NODE_LABEL_GREY: Final = (30, 30, 30)

# The map's place on the page, in mm; node positions are fractions of its width and height.
MAP_LEFT_MM: Final = 10
MAP_TOP_MM: Final = 22
MAP_WIDTH_MM: Final = 180
MAP_HEIGHT_MM: Final = 150
CARD_GAP_MM: Final = 8
NODE_RADIUS_MM: Final = 1.6
INVOLVED_NODE_RADIUS_MM: Final = 2.4
NODE_LABEL_CHARS: Final = 28
# A band's title, this far in from its column's left edge: "RED SPACE", or "RED" alone in a column too
# narrow for that (red and grey space in the world of a large network), and none in one too narrow
# for either.
BAND_TITLE_INSET_MM: Final = 2
BAND_TITLE_HEIGHT_MM: Final = 4

# A replay without steps still gets one page, saying so.
_NO_STEPS: Final = {
    "index": 0,
    "animations": [],
    "node_states": {},
    "card": {"title": "No steps", "management_text": ""},
    "t": None,
}


def _page_point(node: Mapping[str, Any]) -> tuple[float, float]:
    """The node's position on the page, in mm."""
    return MAP_LEFT_MM + node["x"] * MAP_WIDTH_MM, MAP_TOP_MM + node["y"] * MAP_HEIGHT_MM


@dataclass(frozen=True)
class _Map:
    """The replay's nodes by id, placed on the page."""

    nodes: Mapping[str, Mapping[str, Any]]

    def draw_edges(self, pdf: FPDF, edges: Iterable[tuple[str, str]]) -> None:
        """Draw the edges whose ends are both on the map, in the current line style."""
        for f, t in edges:
            if f in self.nodes and t in self.nodes:
                pdf.line(*_page_point(self.nodes[f]), *_page_point(self.nodes[t]))


def _band_title(pdf: FPDF, band: str, room_mm: float) -> str:
    """The band's title in the current font, as long as fits `room_mm`: "RED SPACE", "RED", or none."""
    return next((t for t in (f"{band.upper()} SPACE", band.upper()) if pdf.get_string_width(t) <= room_mm), "")


def _draw_bands(pdf: FPDF, world: World) -> None:
    """Each band's column, where the replay's world has it, and its title (`_band_title`)."""
    pdf.set_font(FONT, "B", 9)
    for column in world["bands"]:
        band = column["band"]
        a, b = column["x0"] / world["width"], column["x1"] / world["width"]
        pdf.set_fill_color(*BAND_FILL.get(band, BAND_FILL[Band.GREY]))
        pdf.rect(MAP_LEFT_MM + a * MAP_WIDTH_MM, MAP_TOP_MM, (b - a) * MAP_WIDTH_MM, MAP_HEIGHT_MM, "F")
        room = (b - a) * MAP_WIDTH_MM - BAND_TITLE_INSET_MM
        title = _band_title(pdf, band, room)
        if title:
            pdf.set_xy(MAP_LEFT_MM + a * MAP_WIDTH_MM + BAND_TITLE_INSET_MM, MAP_TOP_MM + 1)
            pdf.set_text_color(*BAND_LABEL_GREY)
            pdf.cell(room, BAND_TITLE_HEIGHT_MM, title)


def _draw_nodes(pdf: FPDF, page: _Map, st: Mapping[str, Any]) -> None:
    """Every node in its state; the step's nodes outlined and larger, and labelled with any node that has a state."""
    states = st.get("node_states", {})
    involved = {i for an in st.get("animations", []) for i in (an.get("from"), an.get("to"), an.get("node")) if i}
    pdf.set_line_width(0.2)
    for n in page.nodes.values():
        col = STATE_COLORS[states.get(n["id"], SystemState.UNTOUCHED)]
        is_involved = n["id"] in involved
        pdf.set_fill_color(*col)
        pdf.set_draw_color(*(OUTLINE_GREY if is_involved else col))
        r = INVOLVED_NODE_RADIUS_MM if is_involved else NODE_RADIUS_MM
        x, y = _page_point(n)
        pdf.ellipse(x - r, y - r, 2 * r, 2 * r, "FD")
        if is_involved or states.get(n["id"]):
            pdf.set_font(FONT, "", 6)
            pdf.set_text_color(*NODE_LABEL_GREY)
            pdf.set_xy(x + 2.5, y - 2)
            pdf.cell(40, 4, latin1(n["label"][:NODE_LABEL_CHARS]))


def _draw_card(pdf: FPDF, st: Mapping[str, Any], n_steps: int) -> None:
    card = st.get("card", {})
    x = MAP_LEFT_MM + MAP_WIDTH_MM + CARD_GAP_MM
    pdf.set_xy(x, MAP_TOP_MM)
    pdf.set_text_color(*MUTED_GREY)
    pdf.set_font(FONT, "", 9)
    when = f"   {st['t']}" if st.get("t") else "   time unknown"
    pdf.multi_cell(0, 5, latin1(f"Step {st.get('index', 0)} of {n_steps}" + when))
    pdf.set_x(x)
    pdf.set_text_color(*INK)
    pdf.set_font(FONT, "B", 13)
    pdf.multi_cell(0, 6, latin1(card.get("title", "")))
    pdf.set_x(x)
    pdf.set_font(FONT, "", 11)
    pdf.multi_cell(0, 5.5, latin1(card.get("management_text", "")))
    if card.get("technique"):
        pdf.set_x(x)
        pdf.set_font(FONT, "I", 9)
        pdf.multi_cell(0, 5, latin1(f"{card['technique']['id']}: {card['technique'].get('gloss') or ''}"))
    if card.get("actor"):
        pdf.set_x(x)
        pdf.set_font(FONT, "", 9)
        pdf.multi_cell(0, 5, latin1(f"Actor: {card['actor']}"))


def _step_edges(st: Mapping[str, Any]) -> list[tuple[str, str]]:
    return [(an["from"], an["to"]) for an in st.get("animations", []) if an["type"] == AnimationType.EDGE]


def storyboard_pdf(kf: Mapping[str, Any], pdf: FPDF) -> None:
    """Add one landscape page per step of the keyframe document `kf`: the map at that step plus
    the step's card. Earlier steps' edges stay on the map as a faded trail. The bands are drawn where
    the replay's world has them (the smallest world's for a replay stored before maps grew)."""
    pdf.set_auto_page_break(False)
    page = _Map({n["id"]: n for n in kf.get("nodes", [])})
    world = world_of(kf)
    steps: Sequence[Mapping[str, Any]] = kf.get("steps", [])
    trail: list[tuple[str, str]] = []
    for st in steps or [_NO_STEPS]:
        pdf.add_page(orientation="L")
        _draw_bands(pdf, world)
        current = _step_edges(st)
        pdf.set_line_width(0.3)
        pdf.set_draw_color(*TRAIL_GREY)
        page.draw_edges(pdf, trail)
        pdf.set_line_width(0.9)
        pdf.set_draw_color(*EDGE_RED)
        page.draw_edges(pdf, current)
        trail += current
        _draw_nodes(pdf, page, st)
        _draw_card(pdf, st, len(steps))


def to_storyboard(ver: Version, org_name: str) -> bytes:
    """The version's replay as a storyboard PDF, marked with its TLP."""
    pdf = new_pdf(ver, org_name)
    storyboard_pdf(ver.keyframes_json or {}, pdf)
    return bytes(pdf.output())
