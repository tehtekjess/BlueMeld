"""Containment across teams (SPEC 3.1): which COP systems are contained, and what compromised a COP
system since, as any team linked to it saw it. On a shared network the linked systems are one machine,
so their events are judged together; in separate enclaves each team's copy is judged on its own."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping
from datetime import datetime
from typing import Final

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..boards.models import Event, EventKind, Investigation
from ..core.models import Organization, Workspace
from ..environment.containment import COMPROMISING_KINDS, Standing, compromised, event_cut_off
from ..environment.models import COP_CONTAINED_AT, System, SystemState
from ..environment.systems import canonical_map
from .identifiers import is_shared_network

# A COP system, and the enclave (workspace) whose copy of it is meant: none on a shared network.
Machine = tuple[str, str | None]
ONE_MACHINE: Final = None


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


def org_workspaces(db: Session, org_id: str) -> list[str]:
    """The ids of the organization's workspaces."""
    return list(db.scalars(select(Workspace.id).where(Workspace.org_id == org_id)).all())


def _activity(db: Session, system_ids: Collection[str]) -> list[tuple[str, str, datetime]]:
    """Each timed event that compromised one of these team systems: (system id, workspace id, when)."""
    rows = db.execute(
        select(
            Event.kind, Event.source_system_id, Event.target_system_id, Event.occurred_at, Investigation.workspace_id
        )
        .join(Investigation, Investigation.id == Event.investigation_id)
        .where(
            Event.kind.in_(sorted(COMPROMISING_KINDS)),
            Event.occurred_at.is_not(None),
            or_(Event.source_system_id.in_(system_ids), Event.target_system_id.in_(system_ids)),
        )
    ).tuples()
    landed = ((compromised(kind, source, target), ws_id, at) for kind, source, target, at, ws_id in rows)
    return [(sid, ws_id, at) for sid, ws_id, at in landed if sid in system_ids and sid and at]


def activity_elsewhere(db: Session, org: Organization, ws_id: str, cop_ids: Collection[str]) -> dict[str, datetime]:
    """When something last compromised each of these COP systems, as the teams other than `ws_id` saw
    it. Empty in separate enclaves, where another team's copy is another machine."""
    if not is_shared_network(org):
        return {}
    links = team_to_cop(db, [w for w in org_workspaces(db, org.id) if w != ws_id])
    named = {sid for sid, cop_id in links.items() if cop_id in cop_ids}
    last: dict[str, datetime] = {}
    for sid, _, at in _activity(db, named) if named else []:
        last[links[sid]] = max(at, last.get(links[sid], at))
    return last


def _propagated(db: Session, org_id: str) -> list[tuple[str, str, datetime]]:
    """Containment kept on linked team systems (`propagation`): (COP id, workspace id, when)."""
    rows = db.execute(
        select(System.cop_system_id, System.workspace_id, System.cop_synced).where(
            System.workspace_id.in_(org_workspaces(db, org_id)), System.cop_system_id.is_not(None)
        )
    ).tuples()
    return [
        (cop_id, ws_id, datetime.fromisoformat(at.replace("Z", "+00:00")))
        for cop_id, ws_id, synced in rows
        if cop_id and (at := (synced or {}).get(COP_CONTAINED_AT))
    ]


def _recorded(db: Session, org_id: str, links: Mapping[str, str]) -> list[tuple[str, str, datetime]]:
    """Containment the teams' events recorded on linked systems: (COP id, workspace id, when)."""
    rows = db.execute(
        select(Event, Investigation.workspace_id)
        .join(Investigation, Investigation.id == Event.investigation_id)
        .where(Investigation.org_id == org_id, Event.kind == EventKind.CONTAINMENT)
    ).tuples()
    return [
        (links[sid], ws_id, e.occurred_at or e.created_at)
        for e, ws_id in rows
        for sid in event_cut_off(e)
        if sid in links
    ]


def cop_states(db: Session, org: Organization) -> dict[str, str]:
    """The COP systems a team contained: `contained` while that holds for any copy of it, or
    `compromised` once something compromised every contained copy again."""
    links = team_to_cop(db, org_workspaces(db, org.id))
    shared = is_shared_network(org)
    standing: defaultdict[Machine, Standing] = defaultdict(Standing)
    for cop_id, ws_id, at in _recorded(db, org.id, links) + _propagated(db, org.id):
        standing[cop_id, ONE_MACHINE if shared else ws_id].contain(at)
    cop_ids = {cop_id for cop_id, _ in standing}
    named = {sid for sid, cop_id in links.items() if cop_id in cop_ids}
    for sid, ws_id, at in _activity(db, named) if named else []:
        machine = (links[sid], ONE_MACHINE if shared else ws_id)
        if machine in standing:
            standing[machine].compromise(at)
    held = {cop_id for (cop_id, _), s in standing.items() if s.holds}
    return {c: SystemState.CONTAINED if c in held else SystemState.COMPROMISED for c in cop_ids}
