"""Containment (SPEC 4.5): which systems an event says were cut off the network, what compromises a
system, and whether a system contained once still is. The workspace map, the COP and the replays all
read these rules, so they agree."""

from __future__ import annotations

import ipaddress
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Final

from sqlalchemy.orm import Session

from ..boards.models import Event, EventKind
from .map_context import workspace_systems
from .mapping import parse_ip
from .models import IdentifierType, System
from .systems import identifiers

# Events of these kinds compromise the system they land on (the target, else the source for
# host-local kinds).
COMPROMISING_KINDS: Final = frozenset({EventKind.EXECUTION, EventKind.PERSISTENCE, EventKind.MOVEMENT})
HOST_LOCAL_KINDS: Final = frozenset({EventKind.EXECUTION, EventKind.PERSISTENCE, EventKind.DISCOVERY})


def cut_off(kind: str, ends: tuple[str | None, str | None], claimed: Sequence[str] | None) -> tuple[str, ...]:
    """The systems an event contained, by id.

    Args:
        kind: The event's kind; only a `containment` event contains anything.
        ends: Its source and target.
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


def compromised(kind: str, source: str | None, target: str | None) -> str | None:
    """The system an event of this kind compromises, or None."""
    if kind not in COMPROMISING_KINDS:
        return None
    return target or (source if kind in HOST_LOCAL_KINDS else None)


@dataclass
class Standing:
    """When a system was last contained, and when something last compromised it. Only times that are
    known count as activity: an event of unknown time can't show that a system is active again."""

    contained_at: datetime | None = None
    active_at: datetime | None = None

    def contain(self, at: datetime | None) -> None:
        """It was cut off at this time."""
        self.contained_at = _later(self.contained_at, at)

    def compromise(self, at: datetime | None) -> None:
        """Something compromised it at this time (None: nobody knows when)."""
        self.active_at = _later(self.active_at, at)

    @property
    def active_again_at(self) -> datetime | None:
        """When something last compromised it after it was contained, or None."""
        if self.contained_at is None or self.active_at is None or self.active_at <= self.contained_at:
            return None
        return self.active_at

    @property
    def holds(self) -> bool:
        """Whether it was contained, and nothing has compromised it since."""
        return self.contained_at is not None and self.active_again_at is None


def _later(a: datetime | None, b: datetime | None) -> datetime | None:
    return max((t for t in (a, b) if t is not None), default=None)


def event_cut_off(e: Event) -> tuple[str, ...]:
    """The systems a stored event contained, by id (an id may have been merged since)."""
    return cut_off(e.kind, (e.source_system_id, e.target_system_id), e.contained_system_ids)


def systems_in_range(db: Session, ws_id: str, cidr: str) -> list[System]:
    """The workspace's systems known to lie in a range of addresses: every address of the range's
    version they have is in it. A system with a leg outside the range isn't cut off with it."""
    net = ipaddress.ip_network(cidr, strict=False)
    systems = workspace_systems(db, ws_id)
    named = identifiers(db, [s.id for s in systems])
    found = []
    for s in systems:
        addresses = [parse_ip(o.value) for o in named.get(s.id, []) if o.type == IdentifierType.IP]
        same = [a for a in addresses if a is not None and a.version == net.version]
        if same and all(a in net for a in same):
            found.append(s)
    return found
