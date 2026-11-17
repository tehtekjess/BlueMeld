"""What draft replays are compiled from: the timeline of a set of investigations, their evidence
captions, a campaign's investigations, and a short-lived cache of draft replay documents.

Draft replays (of a board, a campaign, or a workspace) are the team's and Intel's view of the
live events; a version's replay is compiled once when the version is created
(`pipeline.versions`). The link chart's campaign replay uses the same inputs.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable, Mapping, Sequence
from datetime import datetime
from typing import Any, Final

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..boards.models import Event, Evidence, Investigation, InvestigationLink, InvestigationStatus, LinkRelation
from ..core.models import ApiScope
from ..core.principal import Principal
from ..core.scoping import investigation_clause
from ..serialize import iso
from .assemble import event_dict, load_event_context, sort_events
from .keyframes import BoardRef, EvidenceCaption

DRAFT_TTL_SECONDS: Final = 300
# When the cache grows past its limit, the oldest entries are dropped in one batch.
MAX_CACHED_REPLAYS: Final = 500
EVICT_BATCH: Final = 100

_replay_cache: dict[tuple[str, ...], tuple[float, dict[str, Any]]] = {}
_replay_lock = threading.Lock()


def cached(key: tuple[str, ...], build: Callable[[], dict[str, Any]]) -> dict[str, Any]:
    """The document cached under `key` if it is younger than `DRAFT_TTL_SECONDS`; otherwise
    `build()`, cached. Keys carry a stamp of the data (`board_stamp`), so an edit misses."""
    now = time.time()
    with _replay_lock:
        hit = _replay_cache.get(key)
        if hit and now - hit[0] < DRAFT_TTL_SECONDS:
            return hit[1]
    doc = build()
    with _replay_lock:
        _replay_cache[key] = (now, doc)
        if len(_replay_cache) > MAX_CACHED_REPLAYS:
            for k in sorted(_replay_cache, key=lambda k: _replay_cache[k][0])[:EVICT_BATCH]:
                _replay_cache.pop(k, None)
    return doc


def board_stamp(db: Session, inv: Investigation) -> str:
    """A stamp that changes whenever the board's events or activity change."""
    last = db.scalar(select(func.max(Event.updated_at)).where(Event.investigation_id == inv.id))
    n = db.scalar(select(func.count()).select_from(Event).where(Event.investigation_id == inv.id))
    return f"{iso(last)}:{n}:{iso(inv.last_activity_at)}"


def timeline_for(db: Session, invs: Sequence[Investigation]) -> tuple[list[dict[str, Any]], dict[str, BoardRef]]:
    """Every event of the investigations as `event_dict`s, board by board in time order, and
    each board's number and title by id."""
    timeline: list[dict[str, Any]] = []
    boards: dict[str, BoardRef] = {}
    for inv in invs:
        events = sort_events(db.scalars(select(Event).where(Event.investigation_id == inv.id)).all())
        ctx = load_event_context(db, events)
        boards[inv.id] = {"number": inv.number, "title": inv.title}
        timeline += [event_dict(e, *ctx) for e in events]
    return timeline, boards


def captions_for(db: Session, invs: Sequence[Investigation]) -> dict[str, EvidenceCaption]:
    """Thumbnail captions for the investigations' live (not tombstoned) evidence, by id."""
    if not invs:
        return {}
    rows = db.scalars(
        select(Evidence).where(Evidence.investigation_id.in_([i.id for i in invs]), Evidence.tombstoned_at.is_(None))
    ).all()
    return {e.id: {"caption": e.caption or e.filename or "", "kind": e.kind} for e in rows}


def campaign_boards(db: Session, p: Principal, root: Investigation) -> list[Investigation]:
    """The investigation and everything linked to it `same_campaign`, transitively, that the
    caller may see in the root's workspace (a service account with events:read)."""
    seen = {root.id}
    frontier = [root.id]
    while frontier:
        frontier = _new_neighbours(db, frontier, seen)
        seen.update(frontier)
    invs = db.scalars(
        select(Investigation)
        .where(Investigation.id.in_(seen), investigation_clause(p, ApiScope.EVENTS_READ))
        .order_by(Investigation.number)
    ).all()
    return [i for i in invs if i.workspace_id == root.workspace_id]


def _new_neighbours(db: Session, frontier: Sequence[str], seen: set[str]) -> list[str]:
    """The investigations linked same_campaign to the frontier that are not seen yet, in link order."""
    rows = db.scalars(
        select(InvestigationLink).where(
            InvestigationLink.relation == LinkRelation.SAME_CAMPAIGN,
            or_(InvestigationLink.from_id.in_(frontier), InvestigationLink.to_id.in_(frontier)),
        )
    ).all()
    found = [i for r in rows for i in (r.from_id, r.to_id) if i not in seen]
    return list(dict.fromkeys(found))


def workspace_boards(db: Session, p: Principal, workspace_id: str) -> list[Investigation]:
    """The workspace's investigations the caller may see (a service account with events:read),
    except merged ones."""
    return list(
        db.scalars(
            select(Investigation)
            .where(
                Investigation.workspace_id == workspace_id,
                Investigation.status != InvestigationStatus.MERGED,
                investigation_clause(p, ApiScope.EVENTS_READ),
            )
            .order_by(Investigation.number)
        ).all()
    )


def in_range(timeline: Sequence[Mapping[str, Any]], start: datetime | None, end: datetime | None) -> list[Any]:
    """The timeline items between `start` and `end` (inclusive; either may be open). Items of
    unknown time are kept only when the range is fully open."""
    return [e for e in timeline if _item_in_range(e, start, end)]


def _item_in_range(e: Mapping[str, Any], start: datetime | None, end: datetime | None) -> bool:
    if not e["occurred_at"]:
        return start is None and end is None
    t = datetime.fromisoformat(e["occurred_at"].replace("Z", "+00:00"))
    return (start is None or t >= start) and (end is None or t <= end)
