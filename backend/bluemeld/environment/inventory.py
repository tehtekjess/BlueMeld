"""Applying an inventory to a workspace: a map proposal (CSV, diagram, or the reviewer's edited
copy) becomes subnets, systems with identifiers, shared hosts, and diagram links; then the map is
re-banded."""

from __future__ import annotations

from collections.abc import Mapping
from contextlib import suppress
from dataclasses import dataclass, field
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session
from typing_extensions import TypedDict

from ..boards.service import invalidate_known_hosts
from ..core.principal import Principal
from ..observables import relations as obs_relations
from ..observables import service as obs_service
from ..observables.models import RelationVerb
from ..realtime import publish
from .mapping import classify
from .models import (
    DEVICE_TYPES,
    Band,
    EdgeKind,
    EnvSubnet,
    IdentifierType,
    System,
    SystemEdge,
    SystemKind,
)
from .proposals import ProposedHost, proposed_hosts, proposed_links, proposed_subnets, text_of
from .systems import INVENTORY_SOURCES, add_identifier, create_system, find_system, reclassify_workspace, set_runs_on

# Inventory columns a proposal's host row fills in when it has a value.
INVENTORY_FIELDS: Final = ("role", "owner", "criticality", "notes")
# The note on the relation an asset row records between two systems' names.
ASSET_LIST_NOTE: Final = "Named on one row of an asset list"


class ProposalResult(TypedDict):
    """What applying a proposal made."""

    systems_created: int
    subnets: int
    links: int


@dataclass(frozen=True)
class _ApplyContext:
    """One proposal being applied to one workspace."""

    db: Session
    ws_id: str
    source: str
    p: Principal | None
    force_blue: bool


@dataclass
class _Applied:
    """What the hosts pass made: systems by name and address, and hosts to resolve afterwards."""

    created: int = 0
    by_key: dict[str, System] = field(default_factory=dict)
    pending_runs_on: list[tuple[System, str]] = field(default_factory=list)


def refresh_map(db: Session, ws_id: str) -> None:
    """After subnets or inventory change, re-band systems and refresh subnet membership."""
    reclassify_workspace(db, ws_id)
    invalidate_known_hosts(ws_id)
    publish(db, f"ws:{ws_id}", "map")


def _ensure_subnets(db: Session, ws_id: str, proposal: Mapping[str, Any]) -> dict[str, str]:
    """The workspace subnet id for each proposed CIDR, creating the missing ones (as blue)."""
    sub_ids: dict[str, str] = {}
    for cidr, s in proposed_subnets(proposal):
        existing = db.scalar(select(EnvSubnet).where(EnvSubnet.workspace_id == ws_id, EnvSubnet.cidr == cidr))
        if not existing:
            existing = EnvSubnet(workspace_id=ws_id, cidr=cidr, name=text_of(s, "name"), band=Band.BLUE)
            db.add(existing)
            db.flush()
        sub_ids[cidr] = existing.id
    return sub_ids


def _system_for(ctx: _ApplyContext, h: ProposedHost, applied: _Applied) -> System:
    """The system the host row names, created when the workspace has none."""
    s = (find_system(ctx.db, ctx.ws_id, IdentifierType.HOST, h.hostname) if h.hostname else None) or (
        find_system(ctx.db, ctx.ws_id, IdentifierType.IP, h.ip) if h.ip else None
    )
    if s is None:
        kind = h.kind or SystemKind.HOST
        s = create_system(ctx.db, ctx.ws_id, h.hostname or h.ip, source=ctx.source, p=ctx.p, kind=kind)
        applied.created += 1
    elif s.source not in INVENTORY_SOURCES:
        s.source = ctx.source  # a discovered system that the inventory now knows
    return s


def _apply_host_fields(s: System, h: ProposedHost) -> None:
    if h.hostname and s.label == h.ip:
        s.label = h.hostname
    for k in INVENTORY_FIELDS:
        if h.text(k):
            setattr(s, k, h.text(k))
    if h.kind:
        s.kind = h.kind
    if h.text("device_type") in DEVICE_TYPES:
        s.device_type = h.text("device_type")


def _place_host(ctx: _ApplyContext, s: System, h: ProposedHost, sub_ids: Mapping[str, str]) -> None:
    """Name the system by the row's host name and address, and put it in its subnet."""
    for t, val in ((IdentifierType.HOST, h.hostname), (IdentifierType.IP, h.ip)):
        if val:
            with suppress(HTTPException):  # already names another system: leave it for a merge suggestion
                add_identifier(ctx.db, s, t, val, p=ctx.p)
    _suggest_merge(ctx, h)
    subnet = h.text("subnet")
    if subnet and subnet in sub_ids:
        s.subnet_id = sub_ids[subnet]
    elif h.ip and not s.subnet_id:
        s.subnet_id = classify(ctx.db, ctx.ws_id, ips=[h.ip])["subnet_id"]
    if ctx.force_blue and not s.band_locked:
        s.band = Band.BLUE


def _suggest_merge(ctx: _ApplyContext, h: ProposedHost) -> None:
    """A row whose host name and address already name two different systems says they are one
    machine: it is recorded as the name resolving to the address, which the merge suggestions
    offer (never applied by itself)."""
    if not (h.hostname and h.ip and ctx.p is not None):
        return
    by_name = find_system(ctx.db, ctx.ws_id, IdentifierType.HOST, h.hostname)
    by_address = find_system(ctx.db, ctx.ws_id, IdentifierType.IP, h.ip)
    if by_name is None or by_address is None or by_name.id == by_address.id:
        return
    name = obs_service.find(ctx.db, ctx.ws_id, IdentifierType.HOST, h.hostname)
    address = obs_service.find(ctx.db, ctx.ws_id, IdentifierType.IP, h.ip)
    if name is not None and address is not None:
        rel = obs_relations.NewRelation(
            name, address, RelationVerb.RESOLVES_TO, note=ASSET_LIST_NOTE, replace_note=False
        )
        obs_relations.add_relation(ctx.db, ctx.p, rel)


def _apply_hosts(ctx: _ApplyContext, proposal: Mapping[str, Any], sub_ids: Mapping[str, str]) -> _Applied:
    applied = _Applied()
    for h in proposed_hosts(proposal):
        s = _system_for(ctx, h, applied)
        _apply_host_fields(s, h)
        _place_host(ctx, s, h, sub_ids)
        if h.text("runs_on"):
            applied.pending_runs_on.append((s, h.text("runs_on")))
        for key in h.keys:
            applied.by_key[key] = s
    return applied


def _resolve_runs_on(ctx: _ApplyContext, applied: _Applied) -> None:
    """Shared hosts, once every host row has a system; a cycle is skipped."""
    for s, host in applied.pending_runs_on:
        target = applied.by_key.get(host.lower()) or find_system(ctx.db, ctx.ws_id, IdentifierType.HOST, host)
        if target and target.id != s.id:
            with suppress(HTTPException):
                set_runs_on(ctx.db, s, target.id)


def _add_links(ctx: _ApplyContext, proposal: Mapping[str, Any], by_key: Mapping[str, System]) -> int:
    """Diagram links between proposed hosts that the workspace does not have yet; returns how many."""
    links = 0
    for a, b in proposed_links(proposal, by_key):
        if a.id == b.id:
            continue
        if not ctx.db.scalar(
            select(SystemEdge).where(
                SystemEdge.workspace_id == ctx.ws_id,
                SystemEdge.from_system_id == a.id,
                SystemEdge.to_system_id == b.id,
                SystemEdge.kind == EdgeKind.LINK,
            )
        ):
            ctx.db.add(SystemEdge(workspace_id=ctx.ws_id, from_system_id=a.id, to_system_id=b.id, kind=EdgeKind.LINK))
            links += 1
    return links


def apply_proposal(
    db: Session,
    ws_id: str,
    proposal: Mapping[str, Any],
    *,
    source: str,
    force_blue: bool = False,
    p: Principal | None = None,
) -> ProposalResult:
    """Apply a map proposal to a workspace; existing systems (matched by name or address) are
    updated, never duplicated.

    Args:
        db: The request's session; the caller commits.
        ws_id: The workspace.
        proposal: The proposal (untyped JSON; see `proposals.py`).
        source: The `SystemSource` of systems it creates.
        force_blue: Put every system it touches in blue space unless a person locked its band
            (an organization map).
        p: Who accepted it.
    """
    sub_ids = _ensure_subnets(db, ws_id, proposal)
    db.flush()
    ctx = _ApplyContext(db=db, ws_id=ws_id, source=source, p=p, force_blue=force_blue)
    applied = _apply_hosts(ctx, proposal, sub_ids)
    _resolve_runs_on(ctx, applied)
    links = _add_links(ctx, proposal, applied.by_key)
    db.flush()
    refresh_map(db, ws_id)
    return {"systems_created": applied.created, "subnets": len(sub_ids), "links": links}
