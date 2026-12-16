"""The map context every workspace map and replay is drawn from: canonical systems with their
positions, the world they are fractions of, the workspace's subnets, and the static edges between
systems."""

from __future__ import annotations

from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and these shapes are
# returned by routes (environment/routes/map.py).
from typing_extensions import NotRequired, TypedDict

from .map_layout import World, column_layout, subnet_label, tile_subnet
from .map_world import share_of_world
from .mapping import is_blue_space
from .models import COP_CONTAINED_AT, COP_CONTAINED_BY, EnvSubnet, System, SystemEdge, SystemPosition
from .systems import canonical_map, identifiers

MAP_MAX_NODES = 2000  # the most systems one map draws
MAP_NODE_IDENTIFIERS: Final = 6  # a map node lists at most this many identifiers
UNPLACED: Final = (0.5, 0.5)  # where a node without a position is drawn


class MapNode(TypedDict):
    """A canonical system on a map; `x` and `y` are set once the layout is known."""

    id: str
    label: str
    band: str
    band_locked: bool
    kind: str
    device_type: str
    subnet_id: str | None
    role: str
    runs_on_id: str | None
    identifiers: list[str]
    cop_system_id: str | None
    contained_via_cop: bool  # another team's containment reached it (a shared network), at the time below
    contained_via_cop_at: str | None
    x: NotRequired[float]
    y: NotRequired[float]


class MapSubnet(TypedDict):
    """A subnet tile on the map: its band, and the read-only `is_blue` (`mapping.is_blue_space`)."""

    id: str
    name: str
    cidr: str
    band: str
    is_blue: bool


# `from` is a keyword, so this shape uses the functional syntax.
MapEdge = TypedDict("MapEdge", {"id": str, "from": str, "to": str, "kind": str, "label": str})


class Truncated(TypedDict):
    """How many systems a capped map shows, of how many."""

    shown: int
    total: int


class MapContext(TypedDict):
    """What every map and replay is drawn from."""

    nodes: list[MapNode]
    world: World
    subnets: list[MapSubnet]
    edges: list[MapEdge]
    canonical: dict[str, str]
    truncated: Truncated | None


def workspace_systems(db: Session, ws_id: str) -> list[System]:
    """The workspace's canonical (unmerged) systems."""
    rows = select(System).where(System.workspace_id == ws_id, System.merged_into_id.is_(None))
    return list(db.scalars(rows.order_by(System.label, System.id)).all())


class _Picker:
    """Systems chosen in order, each once, up to a limit."""

    def __init__(self, limit: int) -> None:
        self.limit = limit
        self.chosen: list[System] = []
        self._seen: set[str] = set()

    def take(self, systems: Iterable[System | None]) -> None:
        """Choose each system not chosen yet, while there is room."""
        for s in systems:
            if s is not None and s.id not in self._seen and len(self.chosen) < self.limit:
                self._seen.add(s.id)
                self.chosen.append(s)


def _trim_for_map(systems: list[System], priority: list[str], max_nodes: int) -> list[System]:
    """At most `max_nodes` systems: the `priority` ones first (in order), then their hosts, then
    the rest of their subnets, then systems linked to the COP, then the others by name."""
    by_id = {s.id: s for s in systems}
    picker = _Picker(max_nodes)
    picker.take(by_id.get(sid) for sid in priority)
    picker.take(by_id.get(s.runs_on_id) for s in list(picker.chosen) if s.runs_on_id)
    subnets = {s.subnet_id for s in picker.chosen if s.subnet_id}
    picker.take(s for s in systems if s.subnet_id in subnets)
    cop_linked_first = sorted(systems, key=lambda s: (s.cop_system_id is None, (s.label or "").lower()))
    picker.take(cop_linked_first)
    return picker.chosen


def _keep_included(systems: list[System], include: Collection[str] | None) -> list[System]:
    """A replay's trim: the systems it names, and the rest of their subnets."""
    keep = include or set()
    keep_subnets = {s.subnet_id for s in systems if s.id in keep and s.subnet_id}
    return [s for s in systems if s.id in keep or (s.subnet_id and s.subnet_id in keep_subnets)]


def _map_node(s: System, cmap: Mapping[str, str], idents: Sequence[str]) -> MapNode:
    synced = s.cop_synced or {}
    via_cop = bool(synced.get(COP_CONTAINED_BY))
    return {
        "id": s.id,
        "label": s.label,
        "band": s.band,
        "band_locked": s.band_locked,
        "kind": s.kind,
        "device_type": s.device_type,
        "subnet_id": s.subnet_id,
        "role": s.role,
        "runs_on_id": cmap.get(s.runs_on_id, s.runs_on_id) if s.runs_on_id else None,
        "identifiers": list(idents[:MAP_NODE_IDENTIFIERS]),
        "cop_system_id": s.cop_system_id,
        "contained_via_cop": via_cop,
        "contained_via_cop_at": synced.get(COP_CONTAINED_AT) if via_cop else None,
    }


def _place(
    db: Session, ws_id: str, nodes: list[MapNode], *, subnet_labels: dict[str, str], cmap: Mapping[str, str]
) -> World:
    """Set each node's x and y: where someone placed it, else the column layout; and return the
    layout's world. A placed x is a share of the column of the system's band (its band now, even if
    it was placed in another), so it stays in its own space as the world grows."""
    bands = {n["id"]: n["band"] for n in nodes}
    layout = column_layout(nodes, subnet_labels)
    pos = dict(layout.positions)
    # The latest drag wins where a system and one merged into it were both placed.
    positions = select(SystemPosition).where(SystemPosition.workspace_id == ws_id)
    for mp in db.scalars(positions.order_by(SystemPosition.updated_at, SystemPosition.system_id)).all():
        c = cmap.get(mp.system_id, mp.system_id)
        if c in bands:
            pos[c] = (share_of_world(layout.world, bands[c], mp.x), mp.y)
    for n in nodes:
        n["x"], n["y"] = pos.get(n["id"], UNPLACED)
    return layout.world


def _edges(db: Session, ws_id: str, ids: Collection[str], cmap: Mapping[str, str]) -> list[MapEdge]:
    """Static edges between drawn systems, by canonical id (an edge inside one machine is dropped)."""
    edges: list[MapEdge] = []
    for e in db.scalars(select(SystemEdge).where(SystemEdge.workspace_id == ws_id).order_by(SystemEdge.id)).all():
        a, b = cmap.get(e.from_system_id), cmap.get(e.to_system_id)
        if a in ids and b in ids and a != b:
            assert a is not None and b is not None  # nosec B101  # both are drawn system ids
            edges.append({"id": e.id, "from": a, "to": b, "kind": e.kind, "label": e.label})
    return edges


def _drawn_systems(
    systems: list[System], max_nodes: int, include: set[str] | None, priority: list[str] | None
) -> list[System]:
    """All the systems when they fit; else the live map's or the replay's trim."""
    if len(systems) <= max_nodes:
        return systems
    if priority is not None:
        return _trim_for_map(systems, priority, max_nodes)
    return _keep_included(systems, include)


def _subnet_rows(db: Session, ws_id: str) -> Sequence[EnvSubnet]:
    return db.scalars(select(EnvSubnet).where(EnvSubnet.workspace_id == ws_id).order_by(EnvSubnet.id)).all()


def _labels(rows: Iterable[EnvSubnet]) -> dict[str, str]:
    return {s.id: subnet_label(s.name, s.cidr) for s in rows}


def live_world(db: Session, ws_id: str, priority: Callable[[], list[str]]) -> World:
    """The world the live map is laid out in now: `map_context`'s, the live map's `priority` asked for
    only when the map is too large to draw whole. Lighter than the whole context: no identifiers,
    edges or placed positions."""
    every = workspace_systems(db, ws_id)
    systems = _drawn_systems(every, MAP_MAX_NODES, None, priority() if len(every) > MAP_MAX_NODES else [])
    cmap = canonical_map(db, ws_id)
    return column_layout([_map_node(s, cmap, []) for s in systems], _labels(_subnet_rows(db, ws_id))).world


def tile_members(db: Session, ws_id: str, subnet_id: str) -> set[str]:
    """The canonical systems in the subnet's tiles, in any column: its own systems, and guests with no
    subnet of their own whose host is in it (`map_layout.tile_subnet`)."""
    cmap = canonical_map(db, ws_id)
    nodes = {s.id: _map_node(s, cmap, []) for s in workspace_systems(db, ws_id)}
    return {sid for sid, n in nodes.items() if tile_subnet(n, nodes) == subnet_id}


def _subnets_out(rows: Sequence[EnvSubnet]) -> list[MapSubnet]:
    return [
        {"id": s.id, "name": s.name, "cidr": s.cidr, "band": s.band, "is_blue": is_blue_space(s.band)} for s in rows
    ]


def map_context(
    db: Session,
    ws_id: str,
    include: set[str] | None = None,
    *,
    max_nodes: int = MAP_MAX_NODES,
    priority: list[str] | None = None,
) -> MapContext:
    """Nodes (canonical systems with positions), the world their positions are fractions of, subnets,
    and static edges for a workspace map or a replay. The world is laid out for every system drawn,
    so a replay cut down to the systems it touches keeps them where the team's map has them.
    `include` forces those systems in when a very large map is trimmed (replays).
    The live map passes `priority` instead: a capped map keeps those systems first and fills
    the rest of the room, and `truncated` says how many systems were left out."""
    every = workspace_systems(db, ws_id)
    systems = _drawn_systems(every, max_nodes, include, priority)
    cmap = canonical_map(db, ws_id)
    idmap = identifiers(db, [s.id for s in systems])
    nodes = [_map_node(s, cmap, [o.value for o in idmap.get(s.id, [])]) for s in systems]
    subnet_rows = _subnet_rows(db, ws_id)
    world = _place(db, ws_id, nodes, subnet_labels=_labels(subnet_rows), cmap=cmap)
    truncated: Truncated | None = {"shown": len(nodes), "total": len(every)} if len(nodes) < len(every) else None
    return {
        "nodes": nodes,
        "world": world,
        "subnets": _subnets_out(subnet_rows),
        "edges": _edges(db, ws_id, {s.id for s in systems}, cmap),
        "canonical": cmap,
        "truncated": truncated,
    }
