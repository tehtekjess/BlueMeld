"""Listing a workspace's systems: the columns a list shows, read as plain rows.

Every board page loads the workspace's systems. Loaded as ORM objects, 1,000 systems and their
2,500 identifiers took 120 to 190 ms a read on an idle server, and the list was the slowest read of
the load test (DEV.md, "Load test"); read as columns they take about 60 ms.

Add findings asks, in the same spirit, which of many values name a system (`known_system_names`):
a few queries for all of them, rather than `systems.find_system` once per value.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence, Set
from datetime import datetime
from typing import Final, NamedTuple

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..observables.internal_names import workspace_internal_domains
from ..observables.models import Observable
from .matching import NAME_TYPES, system_names
from .models import Band, System, SystemIdentifier
from .short_names import fqdn_systems
from .systems import IDENTIFIER_ORDER, MAX_LISTED_SYSTEMS, canonical_map


class ListedSystem(NamedTuple):
    """A system as a list shows it: the columns `views.ser_system` writes out, and its workspace."""

    id: str
    workspace_id: str
    label: str
    kind: str
    device_type: str
    band: str
    band_locked: bool
    role: str
    owner: str
    criticality: str
    notes: str
    subnet_id: str | None
    runs_on_id: str | None
    merged_into_id: str | None
    cop_system_id: str | None
    source: str
    first_seen: datetime


class IdentifierRef(NamedTuple):
    """An identifier as a system's JSON shows it."""

    id: str
    value: str
    type: str
    subtype: str | None
    ioc: str


LISTED_COLUMNS: Final = tuple(getattr(System, name) for name in ListedSystem._fields)
IDENTIFIER_COLUMNS: Final = tuple(getattr(Observable, name) for name in IdentifierRef._fields)


def search_systems(db: Session, ws_id: str, q: str | None = None) -> list[ListedSystem]:
    """The workspace's canonical systems by label, optionally those whose label or an identifier
    (theirs, or a merged system's) contains `q` (case-insensitive)."""
    stmt = select(*LISTED_COLUMNS).where(System.workspace_id == ws_id, System.merged_into_id.is_(None))
    if q:
        q = q.lower()
        named = db.scalars(
            select(SystemIdentifier.system_id)
            .join(Observable, Observable.id == SystemIdentifier.observable_id)
            .where(Observable.workspace_id == ws_id, func.lower(Observable.value).contains(q, autoescape=True))
        ).all()
        cmap = canonical_map(db, ws_id) if named else {}
        stmt = stmt.where(
            or_(
                func.lower(System.label).contains(q, autoescape=True),
                System.id.in_({cmap.get(sid, sid) for sid in named}),
            )
        )
    rows = db.execute(stmt.order_by(System.label, System.id).limit(MAX_LISTED_SYSTEMS)).all()
    return [ListedSystem(*row) for row in rows]


def _rank(ref: IdentifierRef) -> tuple[int, str]:
    """Host names first, then IPs, domains and MACs (`IDENTIFIER_ORDER`), each by value."""
    rank = IDENTIFIER_ORDER.index(ref.type) if ref.type in IDENTIFIER_ORDER else len(IDENTIFIER_ORDER)
    return rank, ref.value


def identifier_refs(db: Session, system_ids: list[str]) -> dict[str, list[IdentifierRef]]:
    """Each system's own identifiers (not its aliases'), in the order `systems.identifiers` gives."""
    out: dict[str, list[IdentifierRef]] = defaultdict(list)
    if not system_ids:
        return out
    for system_id, *ref in db.execute(
        select(SystemIdentifier.system_id, *IDENTIFIER_COLUMNS)
        .join(Observable, Observable.id == SystemIdentifier.observable_id)
        .where(SystemIdentifier.system_id.in_(system_ids))
    ).all():
        out[system_id].append(IdentifierRef(*ref))
    for refs in out.values():
        refs.sort(key=_rank)
    return out


def known_system_names(db: Session, ws_id: str, pairs: Iterable[tuple[str, str]]) -> set[tuple[str, str]]:
    """Which of the (type, value) pairs name one of the team's own systems: one in blue space, found
    as `systems.find_system` finds it, by an identifier, or, for a short name, by the one internal
    FQDN that starts with it. An address or a site outside the network is on the map once a board
    names it, so a system in grey or red space is not one the team knows as its own."""
    internal = workspace_internal_domains(db, ws_id)
    wanted = {pair: system_names(*pair, internal) for pair in pairs}
    named = _systems_by_identifier(db, ws_id, wanted)
    shorts = [(t, v) for (t, v) in wanted if t in NAME_TYPES and (t, v) not in named]
    by_fqdn = fqdn_systems(db, ws_id, [v for _, v in shorts], internal)
    for t, v in shorts:
        ids = by_fqdn.get(v.upper(), set())
        if len(ids) == 1:
            named[(t, v)] = ids
    blue = _blue_systems(db, ws_id, {i for ids in named.values() for i in ids})
    return {pair for pair, ids in named.items() if ids & blue}


def _systems_by_identifier(
    db: Session, ws_id: str, wanted: Mapping[tuple[str, str], Sequence[tuple[str, str]]]
) -> dict[tuple[str, str], Set[str]]:
    """The systems that have one of a pair's identifiers (`matching.system_names`), for the pairs
    that have any; one query."""
    names = {name for variants in wanted.values() for name in variants}
    if not names:
        return {}
    by_name = {
        (type_, value): system_id
        for type_, value, system_id in db.execute(
            select(Observable.type, Observable.value, SystemIdentifier.system_id)
            .join(SystemIdentifier, SystemIdentifier.observable_id == Observable.id)
            .where(Observable.workspace_id == ws_id, Observable.value.in_({v for _, v in names}))
        ).tuples()
    }
    found = {pair: {by_name[n] for n in variants if n in by_name} for pair, variants in wanted.items()}
    return {pair: ids for pair, ids in found.items() if ids}


def _blue_systems(db: Session, ws_id: str, system_ids: Set[str]) -> set[str]:
    """The systems among these that are in blue space; a merged one is where its survivor is."""
    if not system_ids:
        return set()
    survivors = canonical_map(db, ws_id)
    blue = set(
        db.scalars(
            select(System.id).where(System.id.in_({survivors[i] for i in system_ids}), System.band == Band.BLUE)
        ).all()
    )
    return {i for i in system_ids if survivors[i] in blue}
