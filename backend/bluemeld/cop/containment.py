"""Containment across teams (SPEC 3.1), read from every team's events. On a shared network the systems
linked to one COP system are one machine, so their events are judged together, for the COP and for each
team's map; in separate enclaves each team's copy is judged on its own."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection, Iterable, Iterator, Sequence
from datetime import datetime
from typing import Final, NamedTuple

from sqlalchemy import ColumnElement, or_, select
from sqlalchemy.orm import Session

from ..boards.models import Event, EventKind, Investigation
from ..core.models import Organization, Workspace
from ..environment.containment import COMPROMISING_KINDS, SharedMachine, compromised, cut_off
from ..environment.models import System, SystemState
from ..realtime import publish
from .identifiers import is_shared_network

# A COP system, and the enclave (workspace) whose copy of it is meant: none on a shared network.
MachineKey = tuple[str, str | None]
ONE_MACHINE: Final = None
IDS_PER_QUERY: Final = 5000  # well under the databases' limits on a statement's parameters


class Links(NamedTuple):
    """Team systems by id, those merged into another included: the system each is now, and the COP
    system that one is linked to (left out when it is linked to none)."""

    now: dict[str, str]
    cop_of: dict[str, str]


class Claim(NamedTuple):
    """One event's containment of a machine."""

    cop_id: str
    ws_id: str
    at: datetime | None
    precision: str


def links(db: Session, ws_ids: Collection[str]) -> Links:
    """The links of these workspaces' systems to the COP."""
    rows = db.execute(
        select(System.id, System.merged_into_id, System.cop_system_id).where(
            System.workspace_id.in_(ws_ids), or_(System.cop_system_id.is_not(None), System.merged_into_id.is_not(None))
        )
    ).tuples()
    into: dict[str, str | None] = {}
    cop: dict[str, str | None] = {}
    for sid, merged_into, cop_id in rows:
        into[sid], cop[sid] = merged_into, cop_id
    now = {sid: _followed(into, sid) for sid in into}
    return Links(now, {sid: cop_id for sid, c in now.items() if (cop_id := cop.get(c))})


def _followed(into: dict[str, str | None], system_id: str) -> str:
    """The system at the end of a chain of merges."""
    seen: set[str] = set()
    while (nxt := into.get(system_id)) and system_id not in seen:
        seen.add(system_id)
        system_id = nxt
    return system_id


def team_to_cop(db: Session, ws_ids: Iterable[str]) -> dict[str, str]:
    """Every team system id (aliases included) in these workspaces -> its COP system's id, for
    the systems whose canonical system is linked to the COP."""
    return links(db, list(ws_ids)).cop_of


def org_workspaces(db: Session, org_id: str) -> list[str]:
    """The ids of the organization's workspaces."""
    return list(db.scalars(select(Workspace.id).where(Workspace.org_id == org_id)).all())


def _claims(db: Session, org_id: str) -> tuple[list[Claim], Links]:
    """Every containment of a machine on the COP that the organization's events record, and the links
    they were read by (none are loaded when no event contains anything)."""
    rows = (
        db.execute(
            select(
                Event.source_system_id,
                Event.target_system_id,
                Event.contained_system_ids,
                Event.occurred_at,
                Event.precision,
                Investigation.workspace_id,
            )
            .join(Investigation, Investigation.id == Event.investigation_id)
            .where(Investigation.org_id == org_id, Event.kind == EventKind.CONTAINMENT)
        )
        .tuples()
        .all()
    )
    if not rows:
        return [], Links({}, {})
    known = links(db, org_workspaces(db, org_id))
    claims = []
    for source, target, claimed, at, precision, ws_id in rows:
        ends = (known.now.get(source or "", source), known.now.get(target or "", target))
        cut = cut_off(EventKind.CONTAINMENT, ends, claimed)
        claims += [Claim(known.cop_of[sid], ws_id, at, precision) for sid in cut if sid in known.cop_of]
    return claims, known


def _in_parts(ids: Sequence[str]) -> Iterator[ColumnElement[bool]]:
    """Conditions that together select the events with an end among `ids`."""
    for start in range(0, len(ids), IDS_PER_QUERY):
        part = ids[start : start + IDS_PER_QUERY]
        yield Event.target_system_id.in_(part)
        yield Event.source_system_id.in_(part)


def _activity(db: Session, known: Links, cop_ids: Collection[str]) -> list[tuple[str, str, datetime]]:
    """Each timed event that compromised one of these machines: (COP id, workspace id, when)."""
    ids = sorted(sid for sid, cop_id in known.cop_of.items() if cop_id in cop_ids)
    found = []
    for among in _in_parts(ids):
        rows = db.execute(
            select(
                Event.kind,
                Event.source_system_id,
                Event.target_system_id,
                Event.occurred_at,
                Investigation.workspace_id,
            )
            .join(Investigation, Investigation.id == Event.investigation_id)
            .where(Event.kind.in_(sorted(COMPROMISING_KINDS)), Event.occurred_at.is_not(None), among)
        ).tuples()
        for kind, source, target, at, ws_id in rows:
            cop_id = known.cop_of.get(compromised(kind, source, target) or "")
            if cop_id in cop_ids and cop_id and at:
                found.append((cop_id, ws_id, at))
    return found


def _machines(db: Session, org: Organization) -> dict[MachineKey, SharedMachine]:
    """The machines the teams' events contained, each with its standing."""
    shared = is_shared_network(org)
    claims, known = _claims(db, org.id)
    machines: defaultdict[MachineKey, SharedMachine] = defaultdict(SharedMachine)
    for c in claims:
        machine = machines[c.cop_id, ONE_MACHINE if shared else c.ws_id]
        machine.standing.contain(c.at, c.precision)
        machine.contained_in.add(c.ws_id)
    for cop_id, ws_id, at in _activity(db, known, {cop_id for cop_id, _ in machines}) if machines else []:
        found = machines.get((cop_id, ONE_MACHINE if shared else ws_id))
        if found is not None:
            found.standing.compromise(at)
    return dict(machines)


def shared_machines(db: Session, org: Organization) -> dict[str, SharedMachine]:
    """The contained COP systems by id, each judged by every team's events. Empty in separate enclaves,
    where another team's copy is another machine."""
    if not is_shared_network(org):
        return {}
    return {cop_id: machine for (cop_id, _), machine in _machines(db, org).items()}


def cop_states(db: Session, org: Organization) -> dict[str, str]:
    """The COP systems a team contained: `contained` while that holds for any copy of it, or
    `compromised` once every contained copy was active again."""
    machines = _machines(db, org)
    held = {cop_id for (cop_id, _), machine in machines.items() if machine.standing.holds}
    return {c: SystemState.CONTAINED if c in held else SystemState.COMPROMISED for c, _ in machines}


def refresh_teams(db: Session, org_id: str, cop_ids: Collection[str], *, but: str) -> None:
    """Have the maps of every other team with one of these COP systems load again: what is known of
    their containment changed. `but` is the workspace it changed in, which is told already."""
    ws_ids = db.scalars(
        select(System.workspace_id)
        .where(System.workspace_id.in_(org_workspaces(db, org_id)), System.cop_system_id.in_(cop_ids))
        .distinct()
    ).all()
    for ws_id in sorted(set(ws_ids) - {but}):
        publish(db, f"ws:{ws_id}", "map")


def activity_changed(db: Session, inv: Investigation, system_ids: Collection[str]) -> None:
    """An event that compromises one of these team systems was recorded, edited or deleted. When the
    machine is contained on the COP, that may end (or restore) its containment there and, on a shared
    network, on the other teams' maps: have them load again."""
    org = db.get_one(Organization, inv.org_id)
    known = links(db, [inv.workspace_id])
    cop_ids = {known.cop_of[sid] for sid in system_ids if sid in known.cop_of}
    if not cop_ids:
        return
    claims, _ = _claims(db, org.id)
    touched = cop_ids & {c.cop_id for c in claims}
    if not touched:
        return
    publish(db, "intel", "cop")
    publish(db, "mgmt", "cop")
    if is_shared_network(org):
        refresh_teams(db, org.id, touched, but=inv.workspace_id)
