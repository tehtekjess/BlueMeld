"""The live network map of a workspace: its map context, each system's activity and state from
the events, event lines between systems, TTP report lines, and the positions people drag (each kept
in its band's column, `map_world.py`; and reset, for one subnet or the whole map)."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final, Protocol

from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from typing_extensions import TypedDict

from ..boards.models import Event, Investigation, InvestigationStatus
from ..core.models import ApiScope
from ..core.principal import Principal
from ..core.scoping import investigation_clause, not_found
from ..core.unique import upsert
from ..db import utcnow
from ..realtime import publish
from ..serialize import iso
from ..ttp.map_lines import map_lines
from . import map_context as context
from .containment import SharedMachine, Standing, compromised, cut_off
from .map_context import MapEdge, MapNode, MapSubnet, Truncated
from .map_layout import World
from .map_world import share_of_column
from .models import EnvSubnet, System, SystemPosition, SystemState
from .systems import canonical_map

EVENTS_LAYER: Final = "events"
TTP_LAYER: Final = "ttp"
MAX_POSITIONS: Final = 5000  # the most positions one save takes
POSITION_KEY: Final = ("workspace_id", "system_id")
POSITIONS_TOPIC: Final = "map_positions"

# The contained COP systems that are one machine for every team, by COP id: none in separate enclaves.
SharedMachines = Callable[[], Mapping[str, SharedMachine]]


class NodeStates(TypedDict):
    """Per-system activity from events, keyed by canonical system id."""

    investigations: dict[str, set[str]]
    count: dict[str, int]
    last: dict[str, datetime]
    state: dict[str, str]  # touched or compromised; `standing` says whether it is contained
    standing: dict[str, Standing]


class MapOut(TypedDict):
    """The live map: nodes with their activity, the world their positions are fractions of, static
    edges, computed lines, and subnet tiles."""

    nodes: list[dict[str, Any]]
    world: World
    edges: list[MapEdge]
    lines: list[dict[str, Any]]
    subnets: list[MapSubnet]
    truncated: Truncated | None


def _ends(e: Event, cmap: Mapping[str, str]) -> tuple[str | None, str | None]:
    """An event's source and target, as canonical system ids."""
    src = cmap.get(e.source_system_id or "", e.source_system_id)
    tgt = cmap.get(e.target_system_id or "", e.target_system_id)
    return src, tgt


def _when(e: Event) -> datetime:
    return e.occurred_at or e.created_at


def _record_touch(st: NodeStates, n: str, e: Event) -> None:
    st["investigations"][n].add(e.investigation_id)
    st["count"][n] = st["count"].get(n, 0) + 1
    t = _when(e)
    if n not in st["last"] or t > st["last"][n]:
        st["last"][n] = t
    st["state"].setdefault(n, SystemState.TOUCHED)


def _cut_off(e: Event, cmap: Mapping[str, str]) -> list[str]:
    """The systems the event contained, each once, as canonical system ids."""
    return list(dict.fromkeys(cmap.get(i, i) for i in cut_off(e.kind, _ends(e, cmap), e.contained_system_ids)))


def _record_standing(st: NodeStates, e: Event, cmap: Mapping[str, str]) -> None:
    """What the event says of containment: the systems it cut off, and the one it compromised."""
    for n in _cut_off(e, cmap):
        st["standing"][n].contain(e.occurred_at, e.precision)
    landed = compromised(e.kind, *_ends(e, cmap))
    if landed:
        st["state"][landed] = SystemState.COMPROMISED
        st["standing"][landed].compromise(e.occurred_at)


def node_states(events: Sequence[Event], cmap: Mapping[str, str]) -> NodeStates:
    """Per-system activity from events: investigations, count, last time, state, and containment."""
    st: NodeStates = {
        "investigations": defaultdict(set),
        "count": defaultdict(int),
        "last": {},
        "state": {},
        "standing": defaultdict(Standing),
    }
    for e in events:
        for n in {i for i in (*_ends(e, cmap), *_cut_off(e, cmap)) if i}:
            _record_touch(st, n, e)
        _record_standing(st, e, cmap)
    return st


def event_lines(events: Iterable[Event], cmap: Mapping[str, str]) -> list[dict[str, Any]]:
    """One line per (source, target) pair of systems: how many events, their kinds, the last one."""
    agg: dict[tuple[str, str], dict[str, Any]] = {}
    for e in events:
        a, b = _ends(e, cmap)
        if not (a and b and a != b):
            continue
        d = agg.setdefault(
            (a, b),
            {
                "layer": EVENTS_LAYER,
                "from": a,
                "to": b,
                "count": 0,
                "kinds": set(),
                "last": None,
                "investigations": set(),
            },
        )
        d["count"] += 1
        d["kinds"].add(e.kind)
        d["investigations"].add(e.investigation_id)
        t = _when(e)
        d["last"] = max(d["last"], t) if d["last"] else t
    return [
        {**d, "kinds": sorted(d["kinds"]), "investigations": sorted(d["investigations"]), "last": iso(d["last"])}
        for _, d in sorted(agg.items())
    ]


def _visible_events(db: Session, p: Principal, ws_id: str) -> list[Event]:
    inv_ids = list(
        db.scalars(
            select(Investigation.id).where(
                Investigation.workspace_id == ws_id,
                Investigation.status != InvestigationStatus.MERGED,
                investigation_clause(p, "events:read"),
            )
        ).all()
    )
    if not inv_ids:
        return []
    return list(
        db.scalars(select(Event).where(Event.investigation_id.in_(inv_ids)).order_by(Event.created_at, Event.id)).all()
    )


def _priority(st: NodeStates, ttp_lines: Sequence[Mapping[str, Any]]) -> list[str]:
    """A map too large to draw keeps the systems with events, then those TTP reports name."""
    busy = sorted(st["count"], key=lambda sid: -st["count"][sid])
    named = [
        sid for line in ttp_lines for sid in (line.get("from"), line.get("to"), *(line.get("affected") or [])) if sid
    ]
    return list(dict.fromkeys(busy + named))


@dataclass(frozen=True)
class _Reader:
    """Whose map it is: the workspace, and whether the reader may read its events."""

    ws_id: str
    events: bool


@dataclass(frozen=True)
class _Containment:
    """What a reader is told of a node's containment."""

    state: str
    contained_at: datetime | None = None
    active_again_at: datetime | None = None
    via_cop: bool = False  # another team's containment reached it (a shared network)


def _containment(n: MapNode, st: NodeStates, shared: SharedMachine | None, reader: _Reader) -> _Containment:
    """The node's state: contained while that holds; a system active again since is compromised, whoever
    saw it. A service account that may not read events learns only of containment another team's action
    brought here, and not when."""
    machine = shared or SharedMachine()
    standing = machine.standing if shared else st["standing"].get(n["id"]) or Standing()
    via_cop = any(ws_id != reader.ws_id for ws_id in machine.contained_in)
    if not reader.events:
        return _Containment(
            SystemState.CONTAINED if via_cop and standing.holds else SystemState.UNTOUCHED, None, None, via_cop
        )
    state = st["state"].get(n["id"], SystemState.UNTOUCHED)
    if standing.holds:
        state = SystemState.CONTAINED
    elif standing.active_again_at:
        state = SystemState.COMPROMISED
    return _Containment(state, standing.contained_at, standing.active_again_at, via_cop)


def _node_out(n: MapNode, st: NodeStates, shared: SharedMachine | None, reader: _Reader) -> dict[str, Any]:
    told = _containment(n, st, shared, reader)
    return {
        **n,
        "investigations": len(st["investigations"].get(n["id"], ())),
        "events": st["count"].get(n["id"], 0),
        "last_event_at": iso(st["last"].get(n["id"])),
        "state": told.state,
        "contained_at": iso(told.contained_at),
        "active_again_at": iso(told.active_again_at),
        "contained_via_cop": told.via_cop,
    }


def workspace_map(db: Session, p: Principal, ws_id: str, layers: Iterable[str], *, shared: SharedMachines) -> MapOut:
    """The live map as `p` may see it, with the line layers asked for (`events`, `ttp`). `shared` gives
    the contained machines the team shares with others, judged by every team's events."""
    cmap = canonical_map(db, ws_id)
    events = _visible_events(db, p, ws_id)
    st = node_states(events, cmap)
    ttp_lines = map_lines(db, p, ws_id, cmap)
    ctx = context.map_context(db, ws_id, max_nodes=context.MAP_MAX_NODES, priority=_priority(st, ttp_lines))
    machines = shared()
    reader = _Reader(ws_id, events=not p.is_client or p.has_scope(ApiScope.EVENTS_READ))
    wanted = set(layers)
    lines: list[dict[str, Any]] = event_lines(events, cmap) if EVENTS_LAYER in wanted else []
    if TTP_LAYER in wanted:
        lines += ttp_lines
    return {
        "nodes": [_node_out(n, st, machines.get(n["cop_system_id"] or ""), reader) for n in ctx["nodes"]],
        "world": ctx["world"],
        "edges": ctx["edges"],
        "lines": lines,
        "subnets": ctx["subnets"],
        "truncated": ctx["truncated"],
    }


class Placed(Protocol):
    """Where a person put a system: shares of the map's world, already checked to lie from 0 to 1."""

    @property
    def system_id(self) -> str:
        """The system, by id."""

    @property
    def x(self) -> float:
        """Across the world, from its left edge."""

    @property
    def y(self) -> float:
        """Down the world, from its top edge."""


def _live_priority(db: Session, p: Principal, ws_id: str) -> list[str]:
    """The systems `p`'s live map keeps first when it is too large to draw whole (`workspace_map`)."""
    cmap = canonical_map(db, ws_id)
    return _priority(node_states(_visible_events(db, p, ws_id), cmap), map_lines(db, p, ws_id, cmap))


def save_positions(db: Session, p: Principal, ws_id: str, placed: Sequence[Placed]) -> None:
    """Store where `p` put systems, all in one save; ids of other workspaces (or none) are skipped.

    Each x is kept as a share of the column of the system's band in the live map's world now, and
    inside that column (`map_world.share_of_column`): a system put in another band's space stays in
    its own. A position someone else saves for the same system at the same moment is overwritten,
    never refused (`upsert`); the later save wins.
    """
    wanted = {item.system_id for item in placed}
    owned = select(System.id, System.band).where(System.workspace_id == ws_id, System.id.in_(wanted))
    bands = dict(db.execute(owned).tuples().all())
    if bands:
        world = context.live_world(db, ws_id, lambda: _live_priority(db, p, ws_id))
        now = utcnow()
        rows = {
            item.system_id: {
                "workspace_id": ws_id,
                "system_id": item.system_id,
                "band": bands[item.system_id],
                "x": share_of_column(world, bands[item.system_id], item.x),
                "y": item.y,
                "updated_by": p.id,
                "updated_at": now,
            }
            for item in placed
            if item.system_id in bands
        }
        upsert(db, SystemPosition, list(rows.values()), key=POSITION_KEY)
    publish(db, f"ws:{ws_id}", POSITIONS_TOPIC, by=p.id)


def reset_positions(db: Session, p: Principal, ws_id: str) -> None:
    """Forget every dragged position, so the whole map lays itself out again."""
    db.execute(delete(SystemPosition).where(SystemPosition.workspace_id == ws_id))
    publish(db, f"ws:{ws_id}", POSITIONS_TOPIC, by=p.id)


def reset_subnet_positions(db: Session, p: Principal, ws_id: str, subnet_id: str) -> None:
    """Forget the dragged positions of the systems in one subnet's tiles (its own, guests with no
    subnet of their own that sit with their host in it, and the systems merged into them), so they go
    back to the automatic layout and the rest of the map stays as people arranged it.

    Raises:
        HTTPException: 404 for a subnet that is not the workspace's.
    """
    subnet = db.get(EnvSubnet, subnet_id)
    if subnet is None or subnet.workspace_id != ws_id:
        raise not_found("The subnet was not found")
    members = context.tile_members(db, ws_id, subnet_id)
    placed_as = [sid for sid, canonical in canonical_map(db, ws_id).items() if canonical in members]
    db.execute(
        delete(SystemPosition).where(SystemPosition.workspace_id == ws_id, SystemPosition.system_id.in_(placed_as))
    )
    publish(db, f"ws:{ws_id}", POSITIONS_TOPIC, by=p.id)
