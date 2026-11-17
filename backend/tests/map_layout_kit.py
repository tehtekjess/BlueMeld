"""Generated networks for the map layout's tests (at realistic sizes, and a small one), the geometry
the frontend draws from a layout (canvasModel.ts and canvasLayout.ts): subnet tiles around their
systems, widened to their labels, each system's label under its badge, and host frames; and the
stored map documents (replays, COP releases) the API serves."""

from __future__ import annotations

import json
import random
from collections import defaultdict
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from itertools import combinations
from pathlib import Path
from typing import Any, Final, NamedTuple

from bluemeld.cop.models import CopRelease
from bluemeld.environment.map_layout import (
    CELL_HEIGHT,
    CELL_WIDTH,
    LABEL_CHAR_WIDTH,
    LABEL_MAX_CHARS,
    TILE_BOTTOM_EXTRA,
    TILE_LABEL_CHAR_WIDTH,
    TILE_LABEL_DX,
    TILE_LABEL_END,
    TILE_LABEL_MAX_CHARS,
    TILE_PAD,
    TILE_TOP_EXTRA,
    LayoutNode,
    MapLayout,
    World,
    subnet_label,
    tile_subnet,
)
from bluemeld.reports.models import Version
from bluemeld.ttp.models import ActorBriefVersion

SITES: Final = ("HQ", "LON", "NYC", "FRA", "SGP", "SYD", "DAL", "AMS")
DEPARTMENTS: Final = ("FIN", "HR", "ENG", "OPS", "SALES", "LEGAL", "IT", "RND")
# (subnet kind, host prefix, weight, smallest, largest)
BLUE_KINDS: Final = (
    ("workstations", "WKS", 6, 30, 220),
    ("laptops", "LT", 3, 20, 120),
    ("server farm", "VM-APP", 3, 12, 60),
    ("VDI pool", "VDI", 2, 20, 90),
    ("database tier", "SRV-DB", 1, 4, 20),
    ("printers", "PRN", 1, 4, 20),
)
GUEST_RANGE: Final = (2, 14)  # VMs on one hypervisor
STANDALONE_SHARE: Final = 0.3  # of a server farm's systems, past its first hypervisor
LONG_LABEL: Final = "fileserver-archive-{:02d}.corp.example.com"  # cut to 24 characters on the map
LONG_SUBNET: Final = "{} finance and accounting workstations, floor {}"  # over 40 characters
LABEL_LINE: Final = 16  # two labels this close in height share a line
# The map's geometry the backend and the frontend share (test_map_geometry.py), in world units.
GEOMETRY_PATH: Final = Path(__file__).resolve().parent / "map_geometry.json"
GEOMETRY: Final[dict[str, Any]] = json.loads(GEOMETRY_PATH.read_text(encoding="utf-8"))
# The smallest world, every map's before maps grew.
SMALLEST_WORLD: Final[World] = GEOMETRY["smallest_world"]


@dataclass(frozen=True)
class GeneratedMap:
    """A generated network: its systems, and each subnet's tile label by id."""

    nodes: list[LayoutNode]
    labels: dict[str, str]


def layout_node(node_id: str, band: str, subnet_id: str | None = None, runs_on_id: str | None = None) -> LayoutNode:
    """A host labelled with its id, as `column_layout` reads it."""
    return {
        "id": node_id,
        "label": node_id,
        "band": band,
        "kind": "host",
        "subnet_id": subnet_id,
        "runs_on_id": runs_on_id,
    }


class _Builder:
    """Builds a network like the scale test's (subnets by kind and site, hypervisors with VMs)."""

    def __init__(self, seed: str) -> None:
        self.rng = random.Random(seed)
        self.nodes: list[LayoutNode] = []
        self.labels: dict[str, str] = {}
        self.counts: dict[str, int] = defaultdict(int)

    def name(self, prefix: str, digits: int = 3) -> str:
        self.counts[prefix] += 1
        return f"{prefix}-{self.counts[prefix]:0{digits}d}"

    def subnet(self, name: str) -> str:
        sid = f"sub_{len(self.labels):03d}"
        self.labels[sid] = subnet_label(name, f"10.{len(self.labels) // 200}.{len(self.labels) % 200}.0/24")
        return sid

    def hosts(self, band: str, prefix: str, count: int, sid: str | None) -> None:
        self.nodes += [layout_node(self.name(prefix), band, sid) for _ in range(count)]

    def server_farm(self, site: str, count: int, sid: str) -> None:
        """`count` systems: hypervisors with a few to a dozen and more VMs each, and standalone
        servers."""
        left = count
        while left:
            if left < GUEST_RANGE[0] + 1 or (left < count and self.rng.random() < STANDALONE_SHARE):
                self.hosts("blue", f"HOST-{site}", 1, sid)
                left -= 1
                continue
            host = self.name(f"ESX-{site}", 2)
            guests = min(left - 1, self.rng.randint(*GUEST_RANGE))
            self.nodes.append(layout_node(host, "blue", sid))
            self.nodes += [layout_node(self.name("VM-APP"), "blue", sid, host) for _ in range(guests)]
            left -= guests + 1


def _blue_sizes(rng: random.Random, kinds: Sequence[tuple[str, str, int, int, int]], total: int) -> list[int]:
    raw = [rng.randint(lo, hi) for _, _, _, lo, hi in kinds]
    sizes = [max(1, round(r * total / sum(raw))) for r in raw]
    sizes[sizes.index(max(sizes))] += total - sum(sizes)
    return sizes


def _blue_subnets(b: _Builder, count: int, systems: int) -> None:
    """`count` blue subnets of `systems` in all: a server farm first, then kinds by weight."""
    picks = b.rng.choices(BLUE_KINDS, weights=[k[2] for k in BLUE_KINDS], k=count - 1)
    kinds = [BLUE_KINDS[2], *picks]
    for i, ((kind, prefix, *_), size) in enumerate(zip(kinds, _blue_sizes(b.rng, kinds, systems))):
        site, dept = SITES[i % len(SITES)], DEPARTMENTS[i % len(DEPARTMENTS)]
        named = LONG_SUBNET.format(site, i) if i % 7 == 3 else f"{site} {dept} {kind} {i}"
        if kind == "server farm":
            b.server_farm(site, size, b.subnet(named))
        else:
            b.hosts("blue", f"{prefix}-{dept}", size, b.subnet(named))


def generated_map(total: int) -> GeneratedMap:
    """`total` systems: red and grey subnets of a few systems each, blue subnets of workstations,
    laptops, server farms (hypervisors with VMs), VDI pools, databases and printers, some long
    labels and subnet names, blue systems in no subnet, a guest with no subnet of its own, and a
    server whose band was set by hand to red space."""
    b = _Builder(f"map-layout-{total}")
    subnets = max(6, total // 16)
    red, grey = max(1, subnets * 8 // 100), max(1, subnets * 12 // 100)
    for i in range(red):
        b.hosts("red", "ADV", b.rng.randint(1, 8), b.subnet(f"C2 staging {i + 1}"))
    for i in range(grey):
        b.hosts("grey", "EXT-AWS", b.rng.randint(2, 14), b.subnet(f"AWS us-east-1 {i + 1}"))
    loose = total // 40
    _blue_subnets(b, subnets - red - grey, total - len(b.nodes) - loose - 2)
    b.nodes += [{**layout_node(f"x{i}", "blue", None), "label": LONG_LABEL.format(i)} for i in range(loose // 2)]
    b.hosts("blue", "LAPTOP", loose - loose // 2, None)
    host = next(n for n in b.nodes if n["id"].startswith("ESX-"))
    b.nodes.append(layout_node("VM-NO-SUBNET", "blue", None, host["id"]))
    b.nodes.append(layout_node("SRV-MOVED-TO-RED", "red", host["subnet_id"]))
    return GeneratedMap(b.nodes, b.labels)


def small_map() -> GeneratedMap:
    """A team's network that fits the smallest world: a few red and grey systems, a server farm (a
    hypervisor with 10 VMs, more than a row of its tile, and a few servers) and workstations."""
    b = _Builder("map-layout-small")
    b.hosts("red", "ADV", 3, b.subnet("C2 staging"))
    b.hosts("grey", "EXT-AWS", 2, b.subnet("AWS us-east-1"))
    servers = b.subnet("HQ server farm")
    host = b.name("ESX-HQ", 2)
    b.nodes.append(layout_node(host, "blue", servers))
    b.nodes += [layout_node(b.name("VM-APP"), "blue", servers, host) for _ in range(10)]
    b.hosts("blue", "SRV-DB", 4, servers)
    b.hosts("blue", "WKS", 12, b.subnet("HQ workstations"))
    return GeneratedMap(b.nodes, b.labels)


# ---- what the frontend draws ------------------------------------------------------------------


@dataclass(frozen=True)
class Rect:
    """A rectangle in world units."""

    x0: float
    y0: float
    x1: float
    y1: float

    def overlaps(self, other: Rect) -> bool:
        return self.x0 < other.x1 and other.x0 < self.x1 and self.y0 < other.y1 and other.y0 < self.y1

    def holds(self, x: float, y: float) -> bool:
        return self.x0 <= x <= self.x1 and self.y0 <= y <= self.y1


@dataclass(frozen=True)
class Tile:
    """A subnet's tile in one column, as the frontend draws it (always with a host frame's headroom)."""

    band: str
    subnet_id: str
    rect: Rect


def world_points(layout: MapLayout) -> dict[str, tuple[float, float]]:
    """Every system's position in world units."""
    w, h = layout.world["width"], layout.world["height"]
    return {k: (x * w, y * h) for k, (x, y) in layout.positions.items()}


def drawn_tiles(nodes: Sequence[LayoutNode], layout: MapLayout, labels: Mapping[str, str]) -> list[Tile]:
    """The subnet tiles: each subnet's systems in each band, padded, widened to the label."""
    pts = world_points(layout)
    members: dict[tuple[str, str], list[tuple[float, float]]] = defaultdict(list)
    for n in nodes:
        if n["subnet_id"]:
            members[(n["band"], n["subnet_id"])].append(pts[n["id"]])
    tiles = []
    for (band, sid), ps in members.items():
        x0, x1 = min(p[0] for p in ps) - TILE_PAD, max(p[0] for p in ps) + TILE_PAD
        label = min(len(labels.get(sid, "")), TILE_LABEL_MAX_CHARS) * TILE_LABEL_CHAR_WIDTH
        x1 = max(x1, x0 + TILE_LABEL_DX + label + TILE_LABEL_END)
        y0 = min(p[1] for p in ps) - TILE_PAD - TILE_TOP_EXTRA
        tiles.append(Tile(band, sid, Rect(x0, y0, x1, max(p[1] for p in ps) + TILE_PAD + TILE_BOTTOM_EXTRA)))
    return tiles


def _buckets(pts: Mapping[str, tuple[float, float]]) -> dict[tuple[int, int], list[str]]:
    out: dict[tuple[int, int], list[str]] = defaultdict(list)
    for k, (x, y) in pts.items():
        out[(int(x // CELL_WIDTH), int(y // CELL_HEIGHT))].append(k)
    return out


def _near(buckets: Mapping[tuple[int, int], list[str]], cell: tuple[int, int]) -> Iterator[str]:
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            yield from buckets.get((cell[0] + dx, cell[1] + dy), [])


def too_close(layout: MapLayout, tolerance: float) -> list[tuple[str, str]]:
    """Pairs of systems less than a cell apart both across and down (less `tolerance`, for rounding)."""
    pts = world_points(layout)
    buckets = _buckets(pts)
    out = []
    for cell, ids in buckets.items():
        for a in ids:
            for b in _near(buckets, cell):
                (ax, ay), (bx, by) = pts[a], pts[b]
                if a < b and abs(ax - bx) < CELL_WIDTH - tolerance and abs(ay - by) < CELL_HEIGHT - tolerance:
                    out.append((a, b))
    return out


def label_width(label: str) -> float:
    """How wide a system's label is drawn, at most."""
    return min(len(label), LABEL_MAX_CHARS) * LABEL_CHAR_WIDTH


def touching_labels(nodes: Sequence[LayoutNode], layout: MapLayout, tolerance: float) -> list[tuple[str, str]]:
    """Pairs of systems on one line whose labels (centred under them) touch."""
    pts = world_points(layout)
    width = {n["id"]: label_width(n["label"]) for n in nodes}
    order = sorted(pts, key=lambda k: pts[k][1])
    out = []
    for i, a in enumerate(order):
        for b in order[i + 1 :]:
            if pts[b][1] - pts[a][1] >= LABEL_LINE:
                break
            if abs(pts[a][0] - pts[b][0]) < (width[a] + width[b]) / 2 - tolerance:
                out.append((a, b))
    return out


def overlapping_tiles(tiles: Sequence[Tile]) -> list[tuple[str, str]]:
    """Pairs of tiles that overlap."""
    return [(a.subnet_id, b.subnet_id) for a, b in combinations(tiles, 2) if a.rect.overlaps(b.rect)]


# Host frames as the frontend draws them (canvasModel.ts HOST_FRAME): around a host and its guests in
# its band and tile, the badges' bounds padded, a little more above and below.
FRAME_PAD: Final[int] = GEOMETRY["host_frame"]["pad"]
FRAME_TOP_EXTRA: Final[int] = GEOMETRY["host_frame"]["top_extra"]
FRAME_BOTTOM_EXTRA: Final[int] = GEOMETRY["host_frame"]["bottom_extra"]


@dataclass(frozen=True)
class Frame:
    """A host's frame: the host, every system that runs on it (directly or not), and the frame's
    rectangle."""

    host: str
    family: frozenset[str]
    rect: Rect


def _family(host: str, guests: Mapping[str, Sequence[LayoutNode]]) -> frozenset[str]:
    out, todo = {host}, [host]
    while todo:
        for g in guests.get(todo.pop(), []):
            if g["id"] not in out:
                out.add(g["id"])
                todo.append(g["id"])
    return frozenset(out)


def _frame_rect(points: Sequence[tuple[float, float]]) -> Rect:
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    top, bottom = min(ys) - FRAME_PAD - FRAME_TOP_EXTRA, max(ys) + FRAME_PAD + FRAME_BOTTOM_EXTRA
    return Rect(min(xs) - FRAME_PAD, top, max(xs) + FRAME_PAD, bottom)


def _guests(nodes: Sequence[LayoutNode]) -> dict[str, list[LayoutNode]]:
    """Each host's guests on the map, by the host's id."""
    ids = {n["id"] for n in nodes}
    out: dict[str, list[LayoutNode]] = defaultdict(list)
    for n in nodes:
        if n["runs_on_id"] in ids:
            out[n["runs_on_id"] or ""].append(n)
    return out


def host_frames(nodes: Sequence[LayoutNode], layout: MapLayout) -> list[Frame]:
    """A frame around each host and every guest of it in its band and tile (or, like it, in none). The
    frontend frames a guest there with its host for as long as the frame holds no other system, so
    when none of these frames holds another (`frame_strays`), every such guest shares its host's."""
    pts, by_id = world_points(layout), {n["id"]: n for n in nodes}
    tile = {n["id"]: (n["band"], tile_subnet(n, by_id)) for n in nodes}
    guests = _guests(nodes)
    frames = []
    for host, gs in guests.items():
        mates = [g["id"] for g in gs if tile[g["id"]] == tile[host]]
        if mates:
            frames.append(Frame(host, _family(host, guests), _frame_rect([pts[k] for k in (host, *mates)])))
    return frames


def frame_strays(nodes: Sequence[LayoutNode], layout: MapLayout, frames: Sequence[Frame]) -> list[tuple[str, str]]:
    """Systems inside a host's frame that do not run on that host."""
    pts = world_points(layout)
    return [(n["id"], f.host) for f in frames for n in nodes if n["id"] not in f.family and f.rect.holds(*pts[n["id"]])]


def overlapping_frames(frames: Sequence[Frame]) -> list[tuple[str, str]]:
    """Pairs of host frames that overlap, other than a guest's own frame inside its host's."""
    return [
        (a.host, b.host)
        for a, b in combinations(frames, 2)
        if a.host not in b.family and b.host not in a.family and a.rect.overlaps(b.rect)
    ]


# ---- stored map documents -----------------------------------------------------------------------


class Stored(NamedTuple):
    """A stored map document: who reads it, through which path, and where it is kept."""

    who: str
    path: str
    model: type[Any]
    key: str  # its id in `api_samples.discover`
    attr: str


STORED: Final = [
    Stored("mara", "/v1/management/versions/{id}/replay", Version, "version_pending", "keyframes_json"),
    Stored("ian", "/v1/versions/{id}/replay", Version, "version_accepted", "keyframes_json"),
    Stored("ian", "/v1/versions/{id}/export?format=json", Version, "version_accepted", "keyframes_json"),
    Stored("mara", "/v1/actor-brief-versions/{id}/replay", ActorBriefVersion, "brief_version", "keyframes_json"),
    Stored("ian", "/v1/cop/releases/{id}", CopRelease, "cop_release", "snapshot_json"),
]
