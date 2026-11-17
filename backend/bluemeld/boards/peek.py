"""Peek: only the overlap between a board and one adjacent board.

The team sees the other board's events on the shared systems, its cards that mention the shared
observables (or a shared system's identifiers), and its TTP reports there, and nothing else.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping
from typing import Any, Final

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and a peek is returned by a
# route (boards/routes/links.py).
from typing_extensions import NotRequired, TypedDict

from ..environment import systems as sys_service
from ..environment.models import SystemIdentifier
from ..observables.models import Observable, ObservableMention
from ..reports.assemble import event_dict, load_event_context, sort_events
from ..serialize import iso
from ..ttp.assemble import ttp_refs
from ..ttp.models import TTPReport, TTPReportSystem, TTPStatus
from .adjacency import Adjacent, InvestigationRef, SharedObservable, SharedSystem, adjacent, investigation_ref
from .models import Card, Event, Investigation

# How far down the adjacency list the other board is looked for.
SEARCH_LIMIT: Final = 500
EVENT_LIMIT: Final = 50
CARD_LIMIT: Final = 30
CARD_CHARS: Final = 600


class PeekCard(TypedDict):
    """A card on the other board that mentions what the boards share (its body shortened)."""

    id: str
    kind: str
    body: str
    created_at: str
    evidence_id: str | None


class Peek(TypedDict):
    """The overlap with another board; `linked` is missing when the boards share nothing."""

    investigation: InvestigationRef
    score: int
    shared_systems: list[SharedSystem]
    shared_observables: list[SharedObservable]
    linked: NotRequired[str | None]
    events: list[dict[str, Any]]
    cards: list[PeekCard]
    ttp_reports: list[dict[str, Any]]


def peek(db: Session, inv: Investigation, other: Investigation) -> Peek:
    """Only the overlap: the other board's events on shared systems, its cards that mention
    shared observables, and its TTP reports touching the shared systems."""
    adjacent_boards = adjacent(db, inv, limit=SEARCH_LIMIT, min_score=0)
    match = next((a for a in adjacent_boards if a["investigation"]["id"] == other.id), None)
    if match is None:
        return {
            "investigation": investigation_ref(other),
            "score": 0,
            "shared_systems": [],
            "shared_observables": [],
            "events": [],
            "cards": [],
            "ttp_reports": [],
        }
    cmap = sys_service.canonical_map(db, inv.workspace_id)
    shared_sys = {s["id"] for s in match["shared_systems"]}
    return {
        **match,
        "events": _events(db, other, match, cmap),
        "cards": _cards(db, other, match, cmap),
        "ttp_reports": _ttp_reports(db, other, shared_sys, cmap),
    }


def _events(db: Session, other: Investigation, match: Adjacent, cmap: Mapping[str, str]) -> list[dict[str, Any]]:
    """The other board's events on a shared system or naming a shared observable."""
    shared_sys = {s["id"] for s in match["shared_systems"]}
    shared_obs = {o["id"] for o in match["shared_observables"]}

    def touches(e: Event) -> bool:
        source = cmap.get(e.source_system_id or "", e.source_system_id)
        target = cmap.get(e.target_system_id or "", e.target_system_id)
        return source in shared_sys or target in shared_sys or bool(shared_obs & set(e.observable_ids or []))

    rows = db.scalars(select(Event).where(Event.investigation_id == other.id)).all()
    evs = sort_events([e for e in rows if touches(e)])
    ctx = load_event_context(db, evs)
    return [event_dict(e, *ctx) for e in evs][:EVENT_LIMIT]


def _cards(db: Session, other: Investigation, match: Adjacent, cmap: Mapping[str, str]) -> list[PeekCard]:
    """The other board's live cards that mention a shared observable or a shared system's
    identifier, oldest first."""
    wanted = {(o["type"], o["value"]) for o in match["shared_observables"]}
    wanted |= _identifier_values(db, {s["id"] for s in match["shared_systems"]}, cmap)
    if not wanted:
        return []
    mentions = db.scalars(select(ObservableMention).where(ObservableMention.investigation_id == other.id)).all()
    card_ids = {m.card_id for m in mentions if (m.type, m.value) in wanted}
    if not card_ids:
        return []
    cards = db.scalars(
        select(Card).where(Card.id.in_(card_ids), Card.deleted_at.is_(None)).order_by(Card.created_at, Card.id)
    ).all()
    return [
        {
            "id": c.id,
            "kind": c.kind,
            "body": (c.body or "")[:CARD_CHARS],
            "created_at": iso(c.created_at),
            "evidence_id": c.evidence_id,
        }
        for c in cards[:CARD_LIMIT]
    ]


def _identifier_values(db: Session, shared_sys: set[str], cmap: Mapping[str, str]) -> set[tuple[str, str]]:
    """The (type, value) of every identifier of the shared systems, merged ones included."""
    if not shared_sys:
        return set()
    rows = db.scalars(
        select(Observable)
        .join(SystemIdentifier, SystemIdentifier.observable_id == Observable.id)
        .where(SystemIdentifier.system_id.in_([k for k, v in cmap.items() if v in shared_sys]))
    ).all()
    return {(o.type, o.value) for o in rows}


def _ttp_reports(
    db: Session, other: Investigation, shared_sys: set[str], cmap: Mapping[str, str]
) -> list[dict[str, Any]]:
    """The other board's live TTP reports on a shared system (none when only observables are shared)."""
    if not shared_sys:
        return []
    reports = db.scalars(
        select(TTPReport)
        .where(TTPReport.investigation_id == other.id, TTPReport.status != TTPStatus.WITHDRAWN)
        .order_by(TTPReport.number)
    ).all()
    systems: dict[str, set[str]] = defaultdict(set)  # each report's systems, read in one query
    for tid, sid in db.execute(
        select(TTPReportSystem.ttp_report_id, TTPReportSystem.system_id).where(
            TTPReportSystem.ttp_report_id.in_([t.id for t in reports])
        )
    ).tuples():
        systems[tid].add(cmap.get(sid, sid))
    return ttp_refs(db, [t for t in reports if systems[t.id] & shared_sys])
