"""Containment (SPEC 4.5): which systems an event says were cut off the network, what compromises a
system, and whether a system contained once still is. The workspace map, the COP and the replays all
read these rules, so they agree."""

from __future__ import annotations

import ipaddress
from collections import defaultdict
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Event, EventKind, Investigation, Precision
from .map_context import workspace_systems
from .mapping import parse_ip
from .models import IdentifierType, System
from .systems import canonical_map, identifiers

# Events of these kinds compromise the system they land on (the target, else the source for
# host-local kinds).
COMPROMISING_KINDS: Final = frozenset(
    {EventKind.EXECUTION, EventKind.PERSISTENCE, EventKind.CREDENTIAL, EventKind.MOVEMENT}
)
HOST_LOCAL_KINDS: Final = frozenset(
    {EventKind.EXECUTION, EventKind.PERSISTENCE, EventKind.CREDENTIAL, EventKind.DISCOVERY}
)
# How long after its recorded time an event may have happened, as precisely as its time is known.
_SPAN: Final[Mapping[str, timedelta]] = {
    Precision.MINUTE: timedelta(minutes=1),
    Precision.HOUR: timedelta(hours=1),
    Precision.DAY: timedelta(days=1),
}


def cut_off(kind: str, ends: tuple[str | None, str | None], claimed: Sequence[str] | None) -> tuple[str, ...]:
    """The systems an event contained, by id.

    Args:
        kind: The event's kind; only a `containment` event contains anything.
        ends: Its source and target, by the ids the systems go by now (after merges).
        claimed: What the executed action recorded (`Event.contained_system_ids`), or None for an event
            a person recorded. That one contains the single system it names; one that names two is a
            connection that was stopped, and contains neither.
    """
    if kind != EventKind.CONTAINMENT:
        return ()
    if claimed is not None:
        return tuple(claimed)
    named = {end for end in ends if end}
    return tuple(named) if len(named) == 1 else ()


def taken_across(kind: str, source: str | None, target: str | None) -> bool:
    """Whether credentials were taken from one system by asking another for them, as when a domain
    controller answers a Kerberoasting's ticket requests: nothing of the actor's runs on it."""
    return kind == EventKind.CREDENTIAL and None not in (source, target) and source != target


def compromised(kind: str, source: str | None, target: str | None) -> str | None:
    """The system an event of this kind compromises, or None."""
    if kind not in COMPROMISING_KINDS or taken_across(kind, source, target):
        return None
    return target or (source if kind in HOST_LOCAL_KINDS else None)


@dataclass
class Standing:
    """When a system was last contained, and when something last compromised it.

    Only what is known to have happened after the containment ends it. An event of unknown time never
    does; a containment of unknown time is never ended; and one known to the day may have happened at
    any moment of it, so activity that day doesn't end it either.
    """

    contained_at: datetime | None = None
    active_at: datetime | None = None
    contained_by: datetime | None = None  # the latest the last containment can have happened
    contained_untimed: bool = False  # it was contained, and nobody knows when

    def contain(self, at: datetime | None, precision: str = Precision.SECOND) -> None:
        """It was cut off at this time, known this precisely (None: nobody knows when)."""
        if at is None:
            self.contained_untimed = True
            return
        self.contained_at = _later(self.contained_at, at)
        self.contained_by = _later(self.contained_by, at + _SPAN.get(precision, timedelta()))

    def compromise(self, at: datetime | None) -> None:
        """Something compromised it at this time (None: nobody knows when)."""
        self.active_at = _later(self.active_at, at)

    @property
    def active_again_at(self) -> datetime | None:
        """When something last compromised it after it was contained, or None."""
        if self.contained_untimed or self.contained_by is None or self.active_at is None:
            return None
        return self.active_at if self.active_at > self.contained_by else None

    @property
    def holds(self) -> bool:
        """Whether it was contained, and nothing has compromised it since."""
        return (self.contained_untimed or self.contained_at is not None) and self.active_again_at is None


@dataclass
class SharedMachine:
    """A COP system that is one machine for every team linked to it (a shared network): its standing by
    all their events together, and which workspaces' events contained it."""

    standing: Standing = field(default_factory=Standing)
    contained_in: set[str] = field(default_factory=set)


def _later(a: datetime | None, b: datetime | None) -> datetime | None:
    return max((t for t in (a, b) if t is not None), default=None)


def events_containing(db: Session, ws_id: str, system_ids: Collection[str]) -> list[str]:
    """The workspace's events whose executed action cut off one of these systems, by id: an isolated
    range names its systems only there."""
    rows = db.execute(
        select(Event.id, Event.contained_system_ids)
        .join(Investigation, Investigation.id == Event.investigation_id)
        .where(Investigation.workspace_id == ws_id, Event.kind == EventKind.CONTAINMENT)
    ).tuples()
    return [event_id for event_id, cut in rows if cut and not set(cut).isdisjoint(system_ids)]


def systems_in_range(db: Session, ws_id: str, cidr: str) -> list[System]:
    """The workspace's systems known to lie in a range of addresses: every address of the range's
    version they have, those of the systems merged into them included, is in it. A system with a leg
    outside the range isn't cut off with it."""
    net = ipaddress.ip_network(cidr, strict=False)
    canonical = canonical_map(db, ws_id)
    inside: defaultdict[str, list[bool]] = defaultdict(list)
    for system_id, named in identifiers(db, list(canonical)).items():
        addresses = [parse_ip(o.value) for o in named if o.type == IdentifierType.IP]
        inside[canonical[system_id]] += [a in net for a in addresses if a is not None and a.version == net.version]
    return [s for s in workspace_systems(db, ws_id) if inside[s.id] and all(inside[s.id])]
