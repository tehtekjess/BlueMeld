"""Which of many values name one of the team's own systems, as Add findings asks of a pasted text: a few
queries for all of them, rather than `systems.find_system` once per value.

An address or a site outside the network is on the map too, once a board names it. So a value is the
team's own only when its system is in blue space.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping, Sequence, Set
from itertools import chain
from typing import TypeAlias

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..observables.internal_names import workspace_internal_domains
from ..observables.models import Observable
from .matching import NAME_TYPES, system_names
from .models import Band, System, SystemIdentifier
from .short_names import fqdn_systems
from .systems import canonical_map

# A value with its observable type, and the systems it names.
Pair: TypeAlias = tuple[str, str]
Named: TypeAlias = dict[Pair, Set[str]]


def known_system_names(db: Session, ws_id: str, pairs: Iterable[Pair]) -> set[Pair]:
    """Which of the (type, value) pairs name a system in blue space, found as `systems.find_system`
    finds it: by an identifier, or, for a short name, by the one internal FQDN that starts with it."""
    internal = workspace_internal_domains(db, ws_id)
    wanted = {pair: system_names(*pair, internal) for pair in pairs}
    named = _by_identifier(db, ws_id, wanted)
    unnamed = [(t, v) for (t, v), ids in named.items() if t in NAME_TYPES and not ids]
    named |= _by_short_name(db, ws_id, unnamed, internal)
    blue = _blue_systems(db, ws_id, set().union(*named.values()))
    return {pair for pair, ids in named.items() if ids & blue}


def _by_identifier(db: Session, ws_id: str, wanted: Mapping[Pair, Sequence[Pair]]) -> Named:
    """The systems that have one of each pair's identifiers (`matching.system_names`); none for most."""
    system_of = _system_of(db, ws_id, set(chain.from_iterable(wanted.values())))
    return {pair: {system_of[n] for n in names if n in system_of} for pair, names in wanted.items()}


def _system_of(db: Session, ws_id: str, names: Collection[Pair]) -> dict[Pair, str]:
    """The system each identifier names, for those that name one."""
    if not names:
        return {}
    rows = db.execute(
        select(Observable.type, Observable.value, SystemIdentifier.system_id)
        .join(SystemIdentifier, SystemIdentifier.observable_id == Observable.id)
        .where(Observable.workspace_id == ws_id, Observable.value.in_({v for _, v in names}))
    ).tuples()
    return {(type_, value): system_id for type_, value, system_id in rows}


def _by_short_name(db: Session, ws_id: str, names: Collection[Pair], internal: Sequence[str]) -> Named:
    """The system of each machine name that the internal FQDNs of one system, and no other, start with."""
    systems = fqdn_systems(db, ws_id, [v for _, v in names], internal)
    one_each = {name: ids for name, ids in systems.items() if len(ids) == 1}
    return {(t, v): one_each.get(v.upper(), set()) for t, v in names}


def _blue_systems(db: Session, ws_id: str, system_ids: Set[str]) -> set[str]:
    """The systems among these that are in blue space; a merged one is where its survivor is."""
    if not system_ids:
        return set()
    survivors = canonical_map(db, ws_id)
    ids = {survivors[i] for i in system_ids}
    blue = set(db.scalars(select(System.id).where(System.id.in_(ids), System.band == Band.BLUE)).all())
    return {i for i in system_ids if survivors[i] in blue}
