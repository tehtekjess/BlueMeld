"""The COP picture: COP systems laid out on the map (the workspace map's layout, in a world that
grows with the COP), accepted TTP report lines drawn between them (the source team removed), which
COP systems are contained, and the live COP map."""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping, Sequence
from typing import Any, Final

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..boards.models import Event, EventKind
from ..core.models import Organization, Workspace
from ..core.principal import TLP_ORDER
from ..environment.map_layout import World, column_layout, subnet_label
from ..environment.mapping import is_blue_space
from ..environment.models import COP_CONTAINED_AT, Band, System, SystemState
from ..environment.systems import canonical_map
from ..reports.models import Version, VersionState
from ..ttp.actors import alias_ids
from ..ttp.models import SystemRole, ThreatActor
from .curation import cop_node
from .identifiers import cop_identifiers, network_model
from .models import LAYERS, CopEdge, CopSubnet, CopSystem, Layer
from .shapes import (
    CopEdgeOut,
    CopLine,
    CopLineBase,
    CopMapNode,
    CopMapOut,
    CopNode,
    CopPicture,
    CopSubnetOut,
    PlacedCopNode,
)

UNPLACED: Final = (0.5, 0.5)  # where a node without a position is drawn
ACCEPTED_ONLY: Final = (VersionState.ACCEPTED,)


def system_layers(layers: Iterable[str]) -> tuple[str, ...]:
    """The layers among `layers` that hold COP systems; the baseline when there are none."""
    return tuple(x for x in layers if x != Layer.ACTOR_TTPS) or (Layer.BASELINE,)


def team_to_cop(db: Session, ws_ids: Iterable[str]) -> dict[str, str]:
    """Every team system id (aliases included) in these workspaces -> its COP system's id, for
    the systems whose canonical system is linked to the COP."""
    cop_of: dict[str, str] = {}
    for ws in ws_ids:
        cmap = canonical_map(db, ws)
        links = dict(
            db.execute(select(System.id, System.cop_system_id).where(System.workspace_id == ws)).tuples().all()
        )
        for sid, c in cmap.items():
            if cop_id := links.get(c):
                cop_of[sid] = cop_id
    return cop_of


def _org_workspaces(db: Session, org_id: str) -> list[str]:
    return list(db.scalars(select(Workspace.id).where(Workspace.org_id == org_id)).all())


# ---- TTP lines ----------------------------------------------------------------------------


def _latest_versions(db: Session, org_id: str, states: Sequence[str]) -> list[Version]:
    """Each TTP report's latest version in one of `states`."""
    latest: dict[str, Version] = {}
    stmt = select(Version).where(Version.org_id == org_id, Version.state.in_(states))
    for v in db.scalars(stmt.order_by(Version.ttp_report_id, Version.number)).all():
        latest[v.ttp_report_id] = v
    return list(latest.values())


def _actor_ids(db: Session, actor_id: str | None) -> set[str] | None:
    """The actor and its aliases, or None for every actor."""
    if not actor_id:
        return None
    a = db.get(ThreatActor, actor_id)
    return set(alias_ids(db, a)) if a else {actor_id}


def _ends(snap: Mapping[str, Any], role: str, cop_of: Mapping[str, str]) -> list[str]:
    """The COP systems the version names in this role (systems not on the COP are dropped)."""
    named = (cop_of.get(s["system_id"]) for s in snap.get("systems", []) if s["role"] == role)
    return [x for x in named if x]


def _line_base(v: Version, snap: Mapping[str, Any], cop_of: Mapping[str, str]) -> CopLineBase:
    actor = snap.get("threat_actor") or {}
    tech = snap.get("technique") or {}
    return {
        "layer": "actor_ttps",
        "attack_id": v.attack_id,
        "technique_name": tech.get("name"),
        "tactic": snap.get("tactic"),
        "actor": {"id": actor.get("id"), "name": actor.get("name"), "is_default": actor.get("is_default")},
        "first_seen": snap.get("first_seen"),
        "affected": _ends(snap, SystemRole.AFFECTED, cop_of),
        "tlp": v.tlp,
    }


def _version_lines(v: Version, cop_of: Mapping[str, str]) -> list[CopLine]:
    """A version's lines between COP systems: every source to every target (either end may be
    missing, not both)."""
    snap = v.snapshot_json or {}  # the version's frozen report: untyped JSON
    base = _line_base(v, snap, cop_of)
    sources: list[str | None] = [*_ends(snap, SystemRole.SOURCE, cop_of)] or [None]
    targets: list[str | None] = [*_ends(snap, SystemRole.TARGET, cop_of)] or [None]
    return [{**base, "from": s, "to": g} for s in sources for g in targets if s or g]


def cop_lines(
    db: Session,
    org_id: str,
    *,
    max_tlp_ok: Collection[str] | None = None,
    actor_id: str | None = None,
    states: Sequence[str] = ACCEPTED_ONLY,
) -> list[CopLine]:
    """Accepted TTP report lines drawn on COP systems, the source team removed.

    Args:
        db: The request's session.
        org_id: The organization.
        max_tlp_ok: The TLP markings the reader may see; None for all.
        actor_id: Only lines of this actor (and its aliases), judged by each report's latest
            version: a re-attributed report draws under its new actor only.
        states: The version states that count.
    """
    cop_of = team_to_cop(db, _org_workspaces(db, org_id))
    actor_ids = _actor_ids(db, actor_id)
    out: list[CopLine] = []
    for v in _latest_versions(db, org_id, states):
        if max_tlp_ok is not None and v.tlp not in max_tlp_ok:
            continue
        if actor_ids is not None and v.threat_actor_id not in actor_ids:
            continue
        out += _version_lines(v, cop_of)
    return out


# ---- systems ------------------------------------------------------------------------------


def _live_systems(db: Session, org_id: str, layers: Sequence[str]) -> list[CopSystem]:
    live = select(CopSystem).where(CopSystem.org_id == org_id, CopSystem.retired.is_(False))
    return [s for s in db.scalars(live.order_by(CopSystem.label, CopSystem.id)).all() if s.layer in layers]


def _placed(nodes: list[CopNode], subnets: Sequence[CopSubnet]) -> tuple[list[PlacedCopNode], World]:
    """The nodes with their column-layout positions, and the world those are fractions of."""
    layout = column_layout(nodes, {s.id: subnet_label(s.name, s.cidr) for s in subnets})
    placed: list[PlacedCopNode] = []
    for n in nodes:
        x, y = layout.positions.get(n["id"], UNPLACED)
        placed.append({**n, "x": x, "y": y})
    return placed, layout.world


def _subnet_out(s: CopSubnet) -> CopSubnetOut:
    return {
        "id": s.id,
        "cidr": s.cidr,
        "name": s.name,
        "zone": s.zone,
        "band": s.band,
        "is_blue": is_blue_space(s.band),
    }


def _cop_edges(db: Session, org_id: str, ids: Collection[str]) -> list[CopEdgeOut]:
    """The COP edges between drawn systems."""
    return [
        {"id": e.id, "from": e.from_id, "to": e.to_id, "kind": e.kind, "label": e.label}
        for e in db.scalars(select(CopEdge).where(CopEdge.org_id == org_id).order_by(CopEdge.id)).all()
        if e.from_id in ids and e.to_id in ids
    ]


def cop_nodes(db: Session, org_id: str, layers: Sequence[str] = LAYERS) -> CopPicture:
    """The live COP systems of these layers laid out in columns, the world they are laid out in, their
    subnets, and the edges between them."""
    systems = _live_systems(db, org_id, layers)
    ids = {s.id for s in systems}
    idents = cop_identifiers(db, list(ids))
    subnets = db.scalars(select(CopSubnet).where(CopSubnet.org_id == org_id).order_by(CopSubnet.id)).all()
    nodes: list[CopNode] = [
        cop_node(s, idents.get(s.id, []), s.runs_on_id if s.runs_on_id in ids else None) for s in systems
    ]
    placed, world = _placed(nodes, subnets)
    return {
        "nodes": placed,
        "world": world,
        "subnets": [_subnet_out(s) for s in subnets],
        "edges": _cop_edges(db, org_id, ids),
    }


def _contained(db: Session, s: System) -> bool:
    """Whether an event recorded containment of the system or one of its aliases."""
    cmap = canonical_map(db, s.workspace_id)
    members = [k for k, v in cmap.items() if v == s.id]
    return (
        db.scalar(
            select(func.count())
            .select_from(Event)
            .where(Event.kind == EventKind.CONTAINMENT, Event.target_system_id.in_(members))
        )
        or 0
    ) > 0


def cop_states(db: Session, org_id: str) -> dict[str, str]:
    """Contained COP systems: containment recorded on any linked team system."""
    out: dict[str, str] = {}
    for s in db.scalars(
        select(System).where(System.workspace_id.in_(_org_workspaces(db, org_id)), System.cop_system_id.is_not(None))
    ).all():
        if s.cop_system_id is not None and ((s.cop_synced or {}).get(COP_CONTAINED_AT) or _contained(db, s)):
            out[s.cop_system_id] = SystemState.CONTAINED
    return out


def _node_state(n: PlacedCopNode, states: Mapping[str, str], touched: Collection[str]) -> str:
    """Contained when a team contained it; else a TTP line on a blue system compromised it, and
    one on red or grey infrastructure touched it."""
    state = states.get(n["id"], SystemState.UNTOUCHED)
    if n["id"] in touched and state == SystemState.UNTOUCHED:
        return SystemState.COMPROMISED if n["band"] == Band.BLUE else SystemState.TOUCHED
    return state


def live_map(
    db: Session, org: Organization, layers: Sequence[str], *, max_tlp_ok: Collection[str] | None, actor_id: str | None
) -> CopMapOut:
    """The live COP: the layers' systems with their states, and (with `actor_ttps`) the accepted
    TTP lines of every team, as a reader cleared for `max_tlp_ok` may see them."""
    picture = cop_nodes(db, org.id, system_layers(layers))
    states = cop_states(db, org.id)
    lines = cop_lines(db, org.id, max_tlp_ok=max_tlp_ok, actor_id=actor_id) if Layer.ACTOR_TTPS in layers else []
    touched = {x for line in lines for x in (line["from"], line["to"], *line["affected"]) if x}
    nodes: list[CopMapNode] = [{**n, "state": _node_state(n, states, touched)} for n in picture["nodes"]]
    return {
        "nodes": nodes,
        "world": picture["world"],
        "subnets": picture["subnets"],
        "edges": picture["edges"],
        "lines": lines,
        "network_model": network_model(org),
    }


def release_snapshot(db: Session, org_id: str, layers: Sequence[str], *, tlp: str) -> dict[str, Any]:
    """What a release of these layers, marked `tlp`, freezes: the picture, and with `actor_ttps`
    the TTP lines of the versions at or below that marking (a release carries nothing above it)."""
    within = [t for t, rank in TLP_ORDER.items() if rank <= TLP_ORDER.get(tlp, 0)]
    return {
        "layers": layers,
        **cop_nodes(db, org_id, system_layers(layers)),
        "ttp_lines": cop_lines(db, org_id, max_tlp_ok=within) if Layer.ACTOR_TTPS in layers else [],
    }
