"""The network map's layout (SPEC 8, Network map → What is drawn): red | grey | blue columns, each
grouped in subnet tiles with guests beside their host, in a world that grows with the network so
that no two systems, tiles or tile labels overlap at any size.

A system needs at least a cell (`CELL_WIDTH` by `CELL_HEIGHT`, wider for a long label). A subnet tile
is a grid of cells about `sqrt(TILE_ASPECT · n)` across, with room above for its label; a host and its
guests keep to one row, or to rows of their own a cell apart (never spread by the column's spare
height), so a host frame holds nothing else and reaches every guest. A band's tiles
run top to bottom, then on in the next column of tiles, and its systems in no subnet come last. The
bands sit side by side, each as wide as its tiles need and never narrower than before maps grew, and
the world is as tall as the tallest band: never smaller than 1600×1000, and no wider than a screen's
shape for its height unless its bands cannot be narrower.

Positions are fractions of the world (what the API returns and dragged positions keep, so a dragged
arrangement scales with the world); the world's size and its band columns come with them, in world
units. The layout is deterministic: the same systems give the same positions, in any order."""

from __future__ import annotations

import hashlib
import math
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final

from typing_extensions import TypedDict

from .models import Band


class LayoutNode(TypedDict):
    """What `column_layout` reads from a map node; map and COP nodes carry more keys."""

    id: str
    label: str
    band: str
    kind: str
    subnet_id: str | None
    runs_on_id: str | None


class BandColumn(TypedDict):
    """A band's column in the world, from `x0` to `x1` in world units."""

    band: str
    x0: int
    x1: int


class World(TypedDict):
    """The world a map is drawn in, in world units: its size, and each band's column, left to right."""

    width: int
    height: int
    bands: list[BandColumn]


@dataclass(frozen=True)
class MapLayout:
    """Where `column_layout` puts each system: (x, y) as fractions of `world`."""

    positions: dict[str, tuple[float, float]]
    world: World


# ---- the world ------------------------------------------------------------------------------

BAND_ORDER: Final = (Band.RED, Band.GREY, Band.BLUE)
# The world every map had before maps grew, and still the smallest: a replay or COP release stored
# without a world is drawn in it.
MIN_WORLD_WIDTH: Final = 1600
MIN_WORLD_HEIGHT: Final = 1000
# A world is at most this much wider than tall (the smallest world's shape, about a screen's), so
# "Fit all" fills the screen; a taller world gives the bands more height and so narrower columns.
WORLD_ASPECT: Final = MIN_WORLD_WIDTH / MIN_WORLD_HEIGHT
# Each band's column at its narrowest (the columns of the smallest world), and the room between the
# column's edges and its systems, left and right.
MIN_BAND_WIDTH: Final[Mapping[str, int]] = {Band.RED: 496, Band.GREY: 544, Band.BLUE: 560}
BAND_MARGINS: Final[Mapping[str, tuple[int, int]]] = {Band.RED: (64, 80), Band.GREY: (80, 80), Band.BLUE: (80, 48)}
CONTENT_TOP: Final = 80  # below the band titles (canvasModel.ts BAND_TILE.titleY, 40)
CONTENT_BOTTOM: Final = 60  # under a column's last tile
MIN_CONTENT_HEIGHT: Final = MIN_WORLD_HEIGHT - CONTENT_TOP - CONTENT_BOTTOM

# ---- a system's cell --------------------------------------------------------------------------

# A system as the frontend draws it (canvasModel.ts NODE): a badge of radius 18 (a red hexagon's is
# 20) with a recency halo 12 beyond it, so 60 across; the count badge reaches 28 right of the centre
# and 24 above it; the label's baseline is 33 below the centre, in 11.5 px text, so it ends about 37
# below. A cell is the halo's 60 plus 20 between neighbours across, and the 67 from the halo's top to
# the label's end plus 13 between rows down.
CELL_WIDTH: Final = 80
CELL_HEIGHT: Final = 80
CELL_CENTER: Final = 0.5  # a system sits in the middle of its cell
# A label is cut to 24 characters (NODE.labelMaxChars), each at most about 0.62 em of 11.5 px; a
# block's cells are wide enough for its longest label, with LABEL_GAP between neighbours' labels.
LABEL_MAX_CHARS: Final = 24
LABEL_CHAR_WIDTH: Final = 7.2
LABEL_GAP: Final = 12

# ---- subnet tiles -----------------------------------------------------------------------------

# A tile as the frontend draws it (canvasModel.ts SUBNET_TILE): TILE_PAD around its outermost systems,
# 4 more above and 16 more again over a host frame (TILE_TOP_EXTRA), 8 more below; its label
# TILE_LABEL_DX in from the left, at most 40 characters of 11 px monospace (6.6 a character), and the
# tile at least wide enough for it with TILE_LABEL_END to spare. A cell is at least 2 × TILE_PAD wide
# and tall, so the drawn tile stays inside the box the layout gives it.
TILE_PAD: Final = 40
TILE_TOP_EXTRA: Final = 20
TILE_BOTTOM_EXTRA: Final = 8
TILE_LABEL_DX: Final = 12
TILE_LABEL_CHAR_WIDTH: Final = 6.6
TILE_LABEL_MAX_CHARS: Final = 40
TILE_LABEL_END: Final = 12
# A tile's first row of cells starts this far below its top, and its last row ends this far above its
# bottom.
TILE_INSET_TOP: Final = TILE_PAD + TILE_TOP_EXTRA - CELL_HEIGHT // 2
TILE_INSET_BOTTOM: Final = TILE_PAD + TILE_BOTTOM_EXTRA - CELL_HEIGHT // 2
TILE_GAP: Final = 24  # between two tiles, side by side or one above the other
# In a grown world, wider or taller than the smallest, a column's spare height adds at most a cell between
# a tile's rows and the rest stays empty below its last tile (the smallest's is all shared, as before).
MAX_ROW_SPREAD: Final = CELL_HEIGHT
# Tiles are wider than tall: about sqrt(1.6 n) columns for n systems. A /24 subnet (254 systems) is 21
# across; a larger group grows down, and across past the cap when its column is too short for it.
TILE_ASPECT: Final = 1.6
TILE_MAX_COLUMNS: Final = 24

# ---- red and grey space without subnets ------------------------------------------------------

# One list of systems by name: one column, two from 13 systems, three from 41, and more when the
# column is too short for them.
ONE_COLUMN_MAX_NODES: Final = 12
TWO_COLUMNS_MAX_NODES: Final = 40
LIST_MAX_NATURAL_COLUMNS: Final = 3
# A side-to-side nudge in a list of several columns, so lines don't stack; its cells are this much
# wider, so nudged neighbours keep a cell apart.
JITTER_WIDTH: Final = 32
JITTER_HEX_DIGITS: Final = 6
JITTER_MAX: Final = 0xFFFFFF

# Replays draw systems they cannot place as placeholder nodes (reports/keyframes.py); they sort last.
PLACEHOLDER_KIND: Final = "placeholder"
NO_SUBNET: Final = "~"  # the group key of a column's systems in no subnet; laid out after its tiles
COORD_DIGITS: Final = 4  # positions are rounded to this many decimals


def subnet_label(name: str | None, cidr: str) -> str:
    """A subnet tile's label, as the frontend writes it (`subnetLabel`): "{name} · {CIDR}", or the CIDR
    alone for a subnet without a name. Tiles are ordered by it and sized for it."""
    return f"{name} · {cidr}" if name else cidr


# ---- ordering ---------------------------------------------------------------------------------


def _jitter(key: str) -> float:
    """A stable pseudo-random offset in [-0.5, 0.5] for `key`."""
    digest = hashlib.sha1(key.encode()).hexdigest()  # nosec B324  # a stable layout offset, not security
    return (int(digest[:JITTER_HEX_DIGITS], 16) / JITTER_MAX) - CELL_CENTER


def _label_key(n: LayoutNode) -> tuple[bool, str, str]:
    return n.get("kind") == PLACEHOLDER_KIND, n["label"].lower(), n["id"]


def _host_order(items: Sequence[LayoutNode]) -> list[LayoutNode]:
    """Label order, with each guest right after the host it runs on, and its own guests after it
    (a container on a VM on a host). Every node is placed once, also in a runs-on cycle."""
    ids = {n["id"] for n in items}
    guests: dict[str, list[LayoutNode]] = defaultdict(list)
    roots = []
    for n in items:
        host = n.get("runs_on_id")
        if host and host in ids and host != n["id"]:
            guests[host].append(n)
        else:
            roots.append(n)
    out: list[LayoutNode] = []
    placed: set[str] = set()
    # The roots first; then whatever only a cycle reaches.
    for start in sorted(roots, key=_label_key) + sorted(items, key=_label_key):
        stack = [start]
        while stack:
            n = stack.pop()
            if n["id"] not in placed:
                placed.add(n["id"])
                out.append(n)
                stack += sorted(guests.get(n["id"], []), key=_label_key, reverse=True)
    return out


def _subnet_groups(items: Sequence[LayoutNode]) -> dict[str, list[LayoutNode]]:
    """One column's nodes by subnet; a guest without a subnet of its own sits in the tile of the
    nearest host in the column up its chain that has one."""
    groups: dict[str, list[LayoutNode]] = defaultdict(list)
    by_id = {n["id"]: n for n in items}
    for n in items:
        groups[tile_subnet(n, by_id) or NO_SUBNET].append(n)
    return groups


def tile_subnet(n: LayoutNode, by_id: Mapping[str, LayoutNode]) -> str | None:
    """The subnet whose tile the node sits in: its own, else that of the nearest host it runs on
    (directly or not, in its band, among `by_id`) that has one; None for none. The frontend's tiles
    follow the same rule (subnetTiles.ts `tileSubnetOf`)."""
    seen: set[str] = set()
    cur: LayoutNode | None = n
    while cur is not None and cur["band"] == n["band"] and cur["id"] not in seen:
        if cur.get("subnet_id"):
            return cur["subnet_id"]
        seen.add(cur["id"])
        cur = by_id.get(cur.get("runs_on_id") or "")
    return None


# ---- blocks: a subnet's tile, or a column's systems in no subnet ------------------------------


@dataclass(frozen=True)
class _Block:
    """Systems laid in one grid of cells: a subnet's tile, or a column's systems in no subnet."""

    nodes: list[LayoutNode]  # in host order
    runs: tuple[int, ...]  # how many systems each host's run takes: a system and the guests after it
    natural_cols: int  # how many across when its column is tall enough
    cell_width: int
    label_width: float  # how far its label reaches from the drawn tile's left edge; 0 without one
    jitter: bool = False


@dataclass(frozen=True)
class _Shape:
    """A block's grid for a column height: `cols` by `rows` cells in a box `width` by `height`, and each
    system's cell (column, row, row group: `_cells`), in host order."""

    block: _Block
    cols: int
    rows: int
    width: int
    height: int
    cells: tuple[tuple[int, int, int], ...]

    @property
    def groups(self) -> int:
        """How many row groups the grid has (the column's spare height is shared by them)."""
        return self.cells[-1][2] + 1


def _runs(ordered: Sequence[LayoutNode]) -> tuple[int, ...]:
    """How many systems each run takes, in host order: a system and every guest after it."""
    ids = {n["id"] for n in ordered}
    runs: list[int] = []
    for n in ordered:
        host = n.get("runs_on_id")
        if runs and host and host in ids and host != n["id"]:
            runs[-1] += 1
        else:
            runs.append(1)
    return tuple(runs)


def _cells(runs: Sequence[int], cols: int) -> list[tuple[int, int, int]]:
    """Each system's (column, row, row group), row by row. A host's run stays on one row when it fits a
    row (on the next when the rest of this one is too short), and has rows of its own when it does not:
    those share a row group, which keeps them a cell apart (`_place_column`)."""
    out: list[tuple[int, int, int]] = []
    c = r = g = 0
    for run in runs:
        if run > 1 and c and c + run > cols:
            c, r, g = 0, r + 1, g + 1
        for i in range(run):
            if c == cols:
                c, r, g = 0, r + 1, g if i else g + 1
            out.append((c, r, g))
            c += 1
        if run > cols and c:
            c, r, g = 0, r + 1, g + 1
    return out


def _cell_width(nodes: Sequence[LayoutNode]) -> int:
    longest = max(min(len(n["label"]), LABEL_MAX_CHARS) for n in nodes)
    return max(CELL_WIDTH, math.ceil(longest * LABEL_CHAR_WIDTH + LABEL_GAP))


def _tile_label_width(label: str) -> float:
    return TILE_LABEL_DX + min(len(label), TILE_LABEL_MAX_CHARS) * TILE_LABEL_CHAR_WIDTH + TILE_LABEL_END


def _tile(nodes: Sequence[LayoutNode], label: str | None) -> _Block:
    """A subnet's tile (`label` its text; None for systems in no subnet): about sqrt(1.6 n) wide."""
    cols = max(1, min(TILE_MAX_COLUMNS, math.ceil(math.sqrt(TILE_ASPECT * len(nodes)))))
    label_width = 0.0 if label is None else _tile_label_width(label)
    ordered = _host_order(nodes)
    return _Block(ordered, _runs(ordered), cols, _cell_width(nodes), label_width)


def _list_columns(n: int) -> int:
    if n <= ONE_COLUMN_MAX_NODES:
        return 1
    return 2 if n <= TWO_COLUMNS_MAX_NODES else LIST_MAX_NATURAL_COLUMNS


def _list(nodes: Sequence[LayoutNode]) -> _Block:
    """Red or grey space with no subnets: its systems in host order, one to three columns across."""
    ordered = _host_order(nodes)
    cell_width = _cell_width(nodes) + JITTER_WIDTH
    return _Block(ordered, _runs(ordered), _list_columns(len(nodes)), cell_width, 0.0, jitter=True)


def _blocks(items: Sequence[LayoutNode], band: str, labels: Mapping[str, str]) -> list[_Block]:
    """A column's blocks, top to bottom. Blue space, and red or grey space once any of its systems is
    in a subnet, is a tile per subnet in label order (subnets with the same label by id) and then its
    systems in no subnet; otherwise one list."""
    if band != Band.BLUE and not any(n.get("subnet_id") for n in items):
        return [_list(items)]
    groups = _subnet_groups(items)
    keys = sorted(groups, key=lambda k: (k == NO_SUBNET, labels.get(k, k), k))
    return [_tile(groups[k], None if k == NO_SUBNET else labels.get(k, "")) for k in keys]


def _shape(block: _Block, column_height: int) -> _Shape:
    """The block's grid in a column `column_height` tall: its natural columns, or more when its rows
    would not fit; never more columns than systems (in one row, every run fits)."""
    n = len(block.nodes)
    rows_fit = max(1, (column_height - TILE_INSET_TOP - TILE_INSET_BOTTOM) // CELL_HEIGHT)
    cols = min(n, max(block.natural_cols, math.ceil(n / rows_fit)))
    cells = _cells(block.runs, cols)
    while cells[-1][1] >= rows_fit and cols < n:
        cols += 1
        cells = _cells(block.runs, cols)
    rows = cells[-1][1] + 1
    # The label starts above the first cell's system, half a cell in, less the tile's pad.
    label_reach = block.cell_width * CELL_CENTER - TILE_PAD + block.label_width
    width = math.ceil(max(cols * block.cell_width, label_reach))
    height = rows * CELL_HEIGHT + TILE_INSET_TOP + TILE_INSET_BOTTOM
    return _Shape(block, cols, rows, width, height, tuple(cells))


def _stacked_height(blocks: Sequence[_Block]) -> int:
    """How tall a column is with every block in its natural shape, one above the other."""
    shapes = [_shape(b, CELL_HEIGHT * len(b.nodes) + TILE_INSET_TOP + TILE_INSET_BOTTOM) for b in blocks]
    return sum(s.height for s in shapes) + TILE_GAP * max(0, len(shapes) - 1)


# ---- packing ----------------------------------------------------------------------------------


@dataclass(frozen=True)
class _BandPlan:
    """A band's blocks in columns of tiles, and the band's width (its margins included)."""

    band: str
    columns: list[list[_Shape]]
    width: int


def _tile_columns(shapes: Sequence[_Shape], height: int) -> list[list[_Shape]]:
    """The shapes top to bottom, on in a new column of tiles when the next would pass `height`."""
    columns: list[list[_Shape]] = []
    used = 0
    for s in shapes:
        if columns and used + TILE_GAP + s.height <= height:
            columns[-1].append(s)
            used += TILE_GAP + s.height
        else:
            columns.append([s])
            used = s.height
    return columns


def _column_widths(columns: Sequence[Sequence[_Shape]]) -> list[int]:
    return [max(s.width for s in col) for col in columns]


def _plan_band(band: str, blocks: Sequence[_Block], height: int) -> _BandPlan:
    columns = _tile_columns([_shape(b, height) for b in blocks], height)
    content = sum(_column_widths(columns)) + TILE_GAP * max(0, len(columns) - 1)
    left, right = BAND_MARGINS[band]
    return _BandPlan(band, columns, max(MIN_BAND_WIDTH[band], content + left + right))


def _plans(blocks: Mapping[str, Sequence[_Block]], height: int) -> list[_BandPlan]:
    return [_plan_band(band, blocks.get(band, []), height) for band in BAND_ORDER]


def _fits_screen(blocks: Mapping[str, Sequence[_Block]], height: int) -> bool:
    width = sum(p.width for p in _plans(blocks, height))
    return width <= WORLD_ASPECT * (height + CONTENT_TOP + CONTENT_BOTTOM)


def _content_height(blocks: Mapping[str, Sequence[_Block]]) -> int:
    """The columns' height: the smallest from `MIN_CONTENT_HEIGHT` at which the world is no wider
    than `WORLD_ASPECT` for its height, and at most what the tallest band needs in one column of tiles
    (a binary search: a taller column never needs more columns of tiles)."""
    low = MIN_CONTENT_HEIGHT
    if _fits_screen(blocks, low):
        return low
    high = max([low, *(_stacked_height(b) for b in blocks.values())])
    while high - low > 1:
        mid = (low + high) // 2
        if _fits_screen(blocks, mid):
            high = mid
        else:
            low = mid
    return high


# ---- placing ----------------------------------------------------------------------------------


def _place_block(s: _Shape, corner: tuple[float, float], room: tuple[float, float]) -> dict[str, tuple[float, float]]:
    """The block's systems in world units, its box's top left at `corner`; `room` is its box's width
    and the height each row group gets beyond its rows. Its columns share the width, as long as the
    label still fits beside the first; a group's rows keep a cell apart, in the middle of its height."""
    x0, y0 = corner
    width, spare_per_group = room
    # The label starts half a cell in, less the pad (as in `_shape`), and must end inside the box.
    cell_width = min(width / s.cols, (width + TILE_PAD - s.block.label_width) / CELL_CENTER)
    nudge = JITTER_WIDTH if s.block.jitter and s.cols > 1 else 0
    pos: dict[str, tuple[float, float]] = {}
    for n, (c, r, g) in zip(s.block.nodes, s.cells):
        pos[n["id"]] = (
            x0 + (c + CELL_CENTER) * cell_width + nudge * _jitter(n["id"]),
            y0 + TILE_INSET_TOP + (r + CELL_CENTER) * CELL_HEIGHT + (g + CELL_CENTER) * spare_per_group,
        )
    return pos


def _place_column(
    column: Sequence[_Shape], x_span: tuple[float, float], height: int, *, max_spread: float
) -> dict[str, tuple[float, float]]:
    """A column of tiles from the top, `x_span` its left edge and width: its spare height is shared by
    its rows (at most `max_spread` each: `MAX_ROW_SPREAD` once the world has grown), except that the
    rows a host's guests go on to keep a cell from the row above (so the host's frame reaches them)."""
    x0, width = x_span
    spare = height - sum(s.height for s in column) - TILE_GAP * (len(column) - 1)
    spare_per_group = min(spare / sum(s.groups for s in column), max_spread)
    pos: dict[str, tuple[float, float]] = {}
    y = float(CONTENT_TOP)
    for s in column:
        pos.update(_place_block(s, (x0, y), (width, spare_per_group)))
        y += s.height + s.groups * spare_per_group + TILE_GAP
    return pos


def _place_band(plan: _BandPlan, x0: int, height: int, *, max_spread: float) -> dict[str, tuple[float, float]]:
    """A band's systems in world units: its columns of tiles share the band's width (wider than they
    need only at the band's narrowest), each tile its column's width."""
    left, right = BAND_MARGINS[plan.band]
    widths = _column_widths(plan.columns)
    room = plan.width - left - right - TILE_GAP * max(0, len(widths) - 1)
    stretch = room / sum(widths) if widths else 1.0
    pos: dict[str, tuple[float, float]] = {}
    x = float(x0 + left)
    for column, width in zip(plan.columns, widths):
        pos.update(_place_column(column, (x, width * stretch), height, max_spread=max_spread))
        x += width * stretch + TILE_GAP
    return pos


def column_layout(nodes: Sequence[LayoutNode], subnet_labels: Mapping[str, str] | None = None) -> MapLayout:
    """Deterministic positions for nodes (`LayoutNode`), and the world they are fractions of.

    Each node goes in its own band's column. Blue space, and red or grey space once any of its systems
    is in a subnet, is laid out in subnet tiles; a system whose band differs from its subnet's (set by
    hand) sits in a tile of that subnet in its own band's column.

    Args:
        nodes: The nodes to place; a band outside red, grey, and blue is drawn in grey.
        subnet_labels: Each subnet's tile label by id (`subnet_label`), which orders a column's tiles
            and sizes them; a subnet without one is ordered by its id, and so are subnets with the
            same label.

    Returns:
        (x, y) in 0..1 by node id, and the world they are fractions of.
    """
    by_band: dict[str, list[LayoutNode]] = defaultdict(list)
    for n in nodes:
        by_band[n["band"] if n["band"] in MIN_BAND_WIDTH else Band.GREY].append(n)
    blocks = {band: _blocks(items, band, subnet_labels or {}) for band, items in by_band.items()}
    height = _content_height(blocks)
    plans = _plans(blocks, height)
    is_smallest = sum(p.width for p in plans) <= MIN_WORLD_WIDTH and height <= MIN_CONTENT_HEIGHT
    max_spread = math.inf if is_smallest else MAX_ROW_SPREAD  # how far a column's spare height spreads its rows
    pos: dict[str, tuple[float, float]] = {}
    bands: list[BandColumn] = []
    x0 = 0
    for plan in plans:
        bands.append({"band": plan.band, "x0": x0, "x1": x0 + plan.width})
        pos.update(_place_band(plan, x0, height, max_spread=max_spread))
        x0 += plan.width
    world: World = {"width": x0, "height": height + CONTENT_TOP + CONTENT_BOTTOM, "bands": bands}
    return MapLayout(
        positions={
            k: (round(x / world["width"], COORD_DIGITS), round(y / world["height"], COORD_DIGITS))
            for k, (x, y) in pos.items()
        },
        world=world,
    )
