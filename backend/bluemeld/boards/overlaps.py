"""Overlap notices: the system card a board gets at the moment it starts to overlap another
board in its workspace, from which the team can Hop, Peek, Link, or Consolidate.

`cards.notify_overlaps` posts the cards; this module works out what they say, and which of them a
consolidation settles (`settle_overlaps`).
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from typing import Any, Final

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict

from ..db import utcnow
from ..environment import systems as sys_service
from ..environment.models import System, SystemIdentifier
from ..observables.models import InvestigationObservable, Observable
from .adjacency import (
    IOC_VALUES,
    SCORE_IOC,
    SCORE_OBSERVABLE,
    SCORE_SYSTEM,
    links_of,
    systems_of,
    workspace_noise,
)
from .models import LIVE_STATUSES, READ_ONLY_STATUSES, Card, CardKind, Investigation, InvestigationStatus

# The system card that announces an overlap (`meta.type`); a board gets one per other board.
DECONFLICTION_CARD: Final = "deconfliction"
SHARED_TEXT_CHARS: Final = 200


class OverlapNotice(TypedDict):
    """A system card to put on a board, telling the team it now overlaps another investigation."""

    body: str
    meta: dict[str, Any]


class _Hits(TypedDict):
    systems: set[str]
    observables: set[str]


def _says_nothing(inv: Investigation, observable: Observable | None) -> bool:
    """A closed board is not told about overlaps, and a common observable never makes one."""
    return inv.status in READ_ONLY_STATUSES or (observable is not None and observable.common)


def overlap_notices(
    db: Session,
    inv: Investigation,
    observable: Observable | None = None,
    system_ids: list[str] | None = None,
) -> list[OverlapNotice]:
    """The cards to post on `inv` at the moment of overlap: one per newly adjacent investigation,
    from which the team can Hop, Peek, Link, or Consolidate. Investigations already linked, or
    already announced on this board, get no second card.

    Args:
        db: The request's session.
        inv: The board that changed.
        observable: An observable just confirmed on it, if that is the change.
        system_ids: Systems an event on it just touched, if that is the change.
    """
    if _says_nothing(inv, observable):
        return []
    peers = _peer_ids(db, inv)
    if not peers:
        return []
    noise = workspace_noise(db, inv.workspace_id)
    # Noise makes no overlap, neither as a value nor through the system it identifies.
    counted = observable if observable is not None and observable.id not in noise else None
    hits = _hits(db, inv, peers, counted=counted, system_ids=system_ids or [], noise=noise)
    return _notices(db, inv, hits, counted) if hits else []


def _peer_ids(db: Session, inv: Investigation) -> list[str]:
    """The workspace's other live boards."""
    return list(
        db.scalars(
            select(Investigation.id).where(
                Investigation.workspace_id == inv.workspace_id,
                Investigation.id != inv.id,
                Investigation.status.in_(LIVE_STATUSES),
            )
        ).all()
    )


def _hits(
    db: Session,
    inv: Investigation,
    peers: list[str],
    *,
    counted: Observable | None,
    system_ids: Sequence[str],
    noise: Collection[str],
) -> dict[str, _Hits]:
    """What each peer shares with the change: the systems it touched or the observable (not
    noise) identifies, else that observable itself."""
    cmap = sys_service.canonical_map(db, inv.workspace_id)
    identified = _identified_system(db, cmap, counted)
    targets = {cmap.get(s, s) for s in system_ids} | ({identified} if identified else set())
    hits = _system_hits(systems_of(db, inv.workspace_id, peers, cmap=cmap, noise=noise), targets) if targets else {}
    # A value that names a system counts once, as that system (SPEC 4.6).
    if counted is not None and identified is None:
        for other_id in _boards_sharing(db, peers, counted):
            hits.setdefault(other_id, {"systems": set(), "observables": set()})["observables"].add(counted.id)
    return hits


def _identified_system(db: Session, cmap: Mapping[str, str], observable: Observable | None) -> str | None:
    """The canonical system the observable identifies, if any."""
    si = db.get(SystemIdentifier, observable.id) if observable is not None else None
    return cmap.get(si.system_id, si.system_id) if si else None


def _system_hits(sys_by: Mapping[str, set[str]], targets: set[str]) -> dict[str, _Hits]:
    hits: dict[str, _Hits] = {}
    for other_id, systems in sys_by.items():
        shared = systems & targets
        if shared:
            hits[other_id] = {"systems": shared, "observables": set()}
    return hits


def _boards_sharing(db: Session, peers: list[str], observable: Observable) -> list[str]:
    """The peers that confirmed the observable too."""
    return list(
        db.scalars(
            select(InvestigationObservable.investigation_id).where(
                InvestigationObservable.observable_id == observable.id,
                InvestigationObservable.investigation_id.in_(peers),
            )
        ).all()
    )


def _overlap_cards(db: Session, inv: Investigation) -> list[Card]:
    """The overlap cards on `inv`; each names its other board as `meta.match_id`."""
    cards = db.scalars(
        select(Card).where(Card.investigation_id == inv.id, Card.kind == CardKind.SYSTEM, Card.deleted_at.is_(None))
    ).all()
    return [c for c in cards if (c.meta or {}).get("type") == DECONFLICTION_CARD]


def _known(db: Session, inv: Investigation) -> set[str | None]:
    """The boards `inv` needs no overlap card about: the linked ones, and those a card on it names."""
    return set(links_of(db, inv.id)) | {c.meta.get("match_id") for c in _overlap_cards(db, inv)}


def settle_overlaps(db: Session, dup: Investigation, survivor: Investigation) -> None:
    """Take out the overlap cards that consolidating `dup` into `survivor` settles, before the
    duplicate's cards move: those the two boards have about each other, and the duplicate's about
    a board the survivor knows of already."""
    known = _known(db, survivor) | {survivor.id}
    settled = [c for c in _overlap_cards(db, dup) if c.meta.get("match_id") in known]
    settled += [c for c in _overlap_cards(db, survivor) if c.meta.get("match_id") == dup.id]
    for card in settled:
        card.deleted_at = utcnow()


def _is_news(other: Investigation, skip: set[str | None]) -> bool:
    return other.id not in skip and other.status != InvestigationStatus.MERGED


def _notices(
    db: Session, inv: Investigation, hits: Mapping[str, _Hits], observable: Observable | None
) -> list[OverlapNotice]:
    skip = _known(db, inv)
    others = {i.id: i for i in db.scalars(select(Investigation).where(Investigation.id.in_(list(hits)))).all()}
    system_ids = {s for h in hits.values() for s in h["systems"]}
    labels = {s.id: s.label for s in db.scalars(select(System).where(System.id.in_(system_ids))).all()}
    fresh = [(others[i], h) for i, h in hits.items() if i in others and _is_news(others[i], skip)]
    return [_notice(other, h, labels, observable) for other, h in sorted(fresh, key=lambda f: f[0].number)]


def _notice(other: Investigation, h: _Hits, labels: Mapping[str, str], observable: Observable | None) -> OverlapNotice:
    shared_labels = sorted(labels.get(s, s) for s in h["systems"])
    shared_values = [observable.value] if observable is not None and observable.id in h["observables"] else []
    what = ", ".join(shared_labels + shared_values)[:SHARED_TEXT_CHARS]
    per_value = SCORE_IOC if observable is not None and observable.ioc in IOC_VALUES else SCORE_OBSERVABLE
    return {
        "body": f"This board overlaps #{other.number} {other.title} (shared: {what}).",
        "meta": {
            "type": DECONFLICTION_CARD,
            "match_id": other.id,
            "match_number": other.number,
            "match_title": other.title,
            "shared": shared_labels + shared_values,
            "shared_systems": sorted(h["systems"]),
            "score": SCORE_SYSTEM * len(h["systems"]) + per_value * len(shared_values),
        },
    }
