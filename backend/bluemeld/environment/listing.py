"""Listing a workspace's systems: the columns a list shows, read as plain rows.

Every board page loads the workspace's systems. Loaded as ORM objects, 1,000 systems and their
2,500 identifiers took 120 to 190 ms a read on an idle server, and the list was the slowest read of
the load test (DEV.md, "Load test"); read as columns they take about 60 ms.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from typing import Final, NamedTuple

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..observables.models import Observable
from .models import System, SystemIdentifier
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
