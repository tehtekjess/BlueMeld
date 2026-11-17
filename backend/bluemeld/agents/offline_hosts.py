"""The hosts the offline coach asks about, as the Environment knows them (SPEC 5): the system each host names, and
the newest event with a time on each system, found in a few queries however many hosts the board has. A question
about a host then asks about that host's own event ("either side of 21 Sep 14:03"), never another host's."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Event
from ..environment.matching import system_names
from ..environment.models import System, SystemIdentifier
from ..environment.systems import canonical_map
from ..observables.constants import BuiltinType
from ..observables.internal_names import workspace_internal_domains
from ..observables.models import Observable
from .placeholders import TIME, event_words, time_words


@dataclass(frozen=True)
class Hosts:
    """The system each host value names (missing for one the Environment doesn't know), and each system's newest
    event with a time."""

    systems: Mapping[str, System]
    events: Mapping[str, Event]

    @classmethod
    def load(cls, db: Session, ws_id: str, values: Iterable[str], events: Sequence[Event]) -> Hosts:
        """The hosts `values` name in the workspace, as `find_system` would find them one by one, and the newest
        event with a time (in the order of `events`, newest first) on each of their systems."""
        names = list(dict.fromkeys(values))
        if not names:
            return cls({}, {})
        canon = canonical_map(db, ws_id)
        found = {name: canon.get(sid, sid) for name, sid in _system_ids(db, ws_id, names).items()}
        by_id = _systems(db, set(found.values()))
        systems = {name: by_id[sid] for name, sid in found.items() if sid in by_id}
        return cls(systems, _newest_events(events, canon, set(by_id)))

    def event_values(self, host: str) -> dict[str, str]:
        """The `{event}` and `{time}` of the newest event with a time on `host`; none when it has none."""
        system = self.systems.get(host)
        ev = self.events.get(system.id) if system else None
        if ev is None or ev.occurred_at is None:
            return {}
        return {"event": event_words(ev.kind, host), TIME: time_words(ev.occurred_at)}


def _systems(db: Session, ids: set[str]) -> dict[str, System]:
    if not ids:
        return {}
    return {s.id: s for s in db.scalars(select(System).where(System.id.in_(ids)))}


def _newest_events(events: Sequence[Event], canon: Mapping[str, str], ids: set[str]) -> dict[str, Event]:
    """The first event with a time in `events` on each of the systems `ids`, as its source or its target."""
    newest: dict[str, Event] = {}
    for ev in events:
        for sid in _on(ev, canon):
            if sid in ids and ev.occurred_at:
                newest.setdefault(sid, ev)
    return newest


def _on(ev: Event, canon: Mapping[str, str]) -> list[str]:
    """The systems an event is on (after merges): its source and its target."""
    return [canon.get(sid, sid) for sid in (ev.source_system_id, ev.target_system_id) if sid]


def _system_ids(db: Session, ws_id: str, names: Sequence[str]) -> dict[str, str]:
    """The system id (before merges) each host name is an identifier of, for the names that are one: its first
    name variant that is, as `find_system` tries them."""
    internal = workspace_internal_domains(db, ws_id)
    variants = {name: system_names(BuiltinType.HOST, name, internal) for name in names}
    found = _identifiers(db, ws_id, {pair for pairs in variants.values() for pair in pairs})
    firsts = {name: _first(pairs, found) for name, pairs in variants.items()}
    return {name: sid for name, sid in firsts.items() if sid}


def _first(pairs: Sequence[tuple[str, str]], found: Mapping[tuple[str, str], str]) -> str | None:
    return next((found[p] for p in pairs if p in found), None)


def _identifiers(db: Session, ws_id: str, wanted: set[tuple[str, str]]) -> dict[tuple[str, str], str]:
    """The system each (type, value) in `wanted` identifies, for those that identify one: one query."""
    if not wanted:
        return {}
    rows = db.execute(
        select(Observable.type, Observable.value, SystemIdentifier.system_id)
        .join(SystemIdentifier, SystemIdentifier.observable_id == Observable.id)
        .where(Observable.workspace_id == ws_id, Observable.value.in_({v for _, v in wanted}))
    ).all()
    return {(t, v): sid for t, v, sid in rows if (t, v) in wanted}
