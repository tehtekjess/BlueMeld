"""Building COP v0: a CMDB CSV or diagram proposal becomes COP subnets, systems with identifiers,
links, and shared hosts."""

from __future__ import annotations

import ipaddress
from collections.abc import Mapping
from contextlib import suppress
from dataclasses import dataclass, field
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.principal import Principal
from ..db import utcnow
from ..environment.models import BANDS, DEVICE_TYPES, Band, EdgeKind, IdentifierType, SystemKind
from ..environment.proposals import ProposedHost, proposed_hosts, proposed_links, proposed_subnets, text_of
from ..realtime import publish
from .identifiers import add_cop_identifier, find_cop
from .models import CopEdge, CopSource, CopSubnet, CopSystem, Layer
from .shapes import BuildResult

# Inventory columns a proposal's host row fills in on a COP system when it has a value.
COP_INVENTORY_FIELDS: Final = ("role", "owner", "criticality", "zone")


@dataclass
class _Built:
    """What the hosts pass made: COP systems by name and address, and hosts to resolve afterwards."""

    created: int = 0
    by_key: dict[str, CopSystem] = field(default_factory=dict)
    pending_runs_on: list[tuple[CopSystem, str]] = field(default_factory=list)


def _ensure_subnets(db: Session, org_id: str, proposal: Mapping[str, Any]) -> dict[str, CopSubnet]:
    """The COP subnet for each proposed CIDR, creating the missing ones."""
    subs: dict[str, CopSubnet] = {}
    for cidr, s in proposed_subnets(proposal):
        row = db.scalar(select(CopSubnet).where(CopSubnet.org_id == org_id, CopSubnet.cidr == cidr))
        if not row:
            row = CopSubnet(org_id=org_id, cidr=cidr, name=text_of(s, "name"), zone=text_of(s, "zone"))
            db.add(row)
            db.flush()
        subs[cidr] = row
    return subs


def subnet_for(db: Session, org_id: str, ip: str) -> str | None:
    """The most specific COP subnet that holds the address, if any."""
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return None
    best_id: str | None = None
    best_prefix = -1
    for s in db.scalars(select(CopSubnet).where(CopSubnet.org_id == org_id)).all():
        try:
            net = ipaddress.ip_network(s.cidr, strict=False)
        except ValueError:
            continue
        if a.version == net.version and a in net and (best_id is None or net.prefixlen > best_prefix):
            best_id, best_prefix = s.id, net.prefixlen
    return best_id


def _new_cop_system(db: Session, org_id: str, h: ProposedHost, proposal: Mapping[str, Any]) -> CopSystem:
    # a diagram may show outside infrastructure: keep the proposal's band (a CMDB is blue)
    band = h.text("band") if h.text("band") in BANDS else Band.BLUE
    s = CopSystem(
        org_id=org_id,
        label=h.hostname or h.ip,
        kind=h.kind or SystemKind.HOST,
        band=band,
        layer=Layer.BASELINE if band == Band.BLUE else Layer.RED_INFRA,
        source=CopSource.MAP_AGENT if proposal.get("source") == CopSource.MAP_AGENT else CopSource.CMDB,
    )
    db.add(s)
    db.flush()
    return s


def _apply_inventory(s: CopSystem, h: ProposedHost) -> None:
    for k in COP_INVENTORY_FIELDS:
        if h.text(k):
            setattr(s, k, h.text(k))
    if h.text("device_type") in DEVICE_TYPES:
        s.device_type = h.text("device_type")


def _apply_host(db: Session, s: CopSystem, h: ProposedHost, subs: Mapping[str, CopSubnet]) -> None:
    """Fill in the COP system from the host row: inventory fields, device type, subnet, identifiers."""
    _apply_inventory(s, h)
    subnet = h.text("subnet")
    if subnet and subnet in subs:
        s.cop_subnet_id = subs[subnet].id
    elif h.ip and not s.cop_subnet_id:
        s.cop_subnet_id = subnet_for(db, s.org_id, h.ip)
    for t, v in ((IdentifierType.HOST, h.hostname), (IdentifierType.IP, h.ip)):
        if v:
            with suppress(HTTPException):  # already names another COP system: keep that one
                add_cop_identifier(db, s, t, v)


def _build_hosts(db: Session, org_id: str, proposal: Mapping[str, Any], subs: Mapping[str, CopSubnet]) -> _Built:
    built = _Built()
    for h in proposed_hosts(proposal):
        s = (find_cop(db, org_id, IdentifierType.HOST, h.hostname) if h.hostname else None) or (
            find_cop(db, org_id, IdentifierType.IP, h.ip) if h.ip else None
        )
        if s is None:
            s = _new_cop_system(db, org_id, h, proposal)
            built.created += 1
        _apply_host(db, s, h, subs)
        if h.text("runs_on"):
            built.pending_runs_on.append((s, h.text("runs_on")))
        for key in h.keys:
            built.by_key[key] = s
        s.updated_at = utcnow()
    return built


def _resolve_runs_on(db: Session, org_id: str, built: _Built) -> None:
    """Shared hosts, once every host row has a COP system; a guest that was a plain host becomes a
    VM. A host that runs on its guest (a cycle) is skipped, as a team's map refuses one."""
    for s, host in built.pending_runs_on:
        target = built.by_key.get(host.lower()) or find_cop(db, org_id, IdentifierType.HOST, host)
        if target and not _runs_on(db, target, s):
            s.runs_on_id = target.id
            if s.kind == SystemKind.HOST:
                s.kind = SystemKind.VM


def _runs_on(db: Session, s: CopSystem, host: CopSystem) -> bool:
    """Whether `s` is `host` or runs on it, directly or through other systems."""
    seen: set[str] = set()
    cur: CopSystem | None = s
    while cur is not None and cur.id not in seen:
        if cur.id == host.id:
            return True
        seen.add(cur.id)
        cur = db.get(CopSystem, cur.runs_on_id) if cur.runs_on_id else None
    return False


def _add_links(db: Session, org_id: str, proposal: Mapping[str, Any], by_key: Mapping[str, CopSystem]) -> int:
    """Diagram links the COP does not have yet; returns how many."""
    links = 0
    for a, b in proposed_links(proposal, by_key):
        if a.id == b.id:
            continue
        if not db.scalar(
            select(CopEdge).where(CopEdge.org_id == org_id, CopEdge.from_id == a.id, CopEdge.to_id == b.id)
        ):
            db.add(CopEdge(org_id=org_id, from_id=a.id, to_id=b.id, kind=EdgeKind.LINK))
            links += 1
    return links


def apply_cop_proposal(db: Session, p: Principal, proposal: Mapping[str, Any]) -> BuildResult:
    """A CMDB CSV or diagram proposal (`environment.proposals.parse_asset_csv`, the map agent) into
    COP subnets, systems with identifiers, links, and shared hosts. The proposal is untyped JSON:
    it may be the reviewer's edited copy. The caller commits."""
    org_id = p.org_id
    subs = _ensure_subnets(db, org_id, proposal)
    built = _build_hosts(db, org_id, proposal, subs)
    _resolve_runs_on(db, org_id, built)
    links = _add_links(db, org_id, proposal, built.by_key)
    db.flush()
    audit(
        db,
        p,
        "cop.built",
        target_type="organization",
        target_id=org_id,
        systems=built.created,
        subnets=len(subs),
        links=links,
    )
    publish(db, "intel", "cop")
    return {"systems_created": built.created, "subnets": len(subs), "links": links}
