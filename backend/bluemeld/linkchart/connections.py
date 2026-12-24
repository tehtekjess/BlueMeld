"""What connects boards on the link chart: the observables they share, how each board saw each
one, suggested links, relations between observables, and the links people set between boards.

Identifiers of blue systems never connect boards (where activity happens is the network map's
job), and neither does noise: observables marked common, or on so many open boards that they
signal nothing (`boards.adjacency`). An observable is drawn when two or more boards on the chart
share it, when it is part of a suggested link, when a question is about it, or when a relation
joins it to a value another board tagged ("resolves to"), so the two boards connect."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards import adjacency
from ..boards.models import Card, CardKind, Event, InvestigationLink, LinkRelation
from ..environment import systems as sysx
from ..environment.models import Band, System, SystemIdentifier
from ..observables.models import (
    InvestigationObservable,
    IocState,
    Observable,
    ObservableMention,
    ObservableRelation,
)
from ..serialize import iso, names_for
from .models import Question, QuestionAnchor, SuggestionDismissal
from .scope import ChartScope
from .shapes import BoardIOC, ChartEdge, ChartLink, ChartObservable, ChartRelation, ChartSuggestion, IOCCandidate

EVENT_WORD: Final = {
    "delivery": "delivery",
    "connection": "connection",
    "execution": "execution",
    "auth": "sign-in",
    "persistence": "persistence",
    "credential": "credential access",
    "movement": "lateral movement",
    "discovery": "discovery",
    "exfil": "exfiltration",
    "containment": "containment",
    "other": "activity",
}
VERB_LABEL: Final = {
    "resolves_to": "resolves to",
    "parent_of": "parent of",
    "contains": "contains",
    "related_to": "related to",
}
MARK_LABEL: Final = {"hypothesized": "suspected", "derived": "derived", "observed": "tagged"}
# An event's account or process is named for what it is; any other principal is the event's actor.
PRINCIPAL_ROLES: Final = {"user": "account used", "process": "process"}
# How a board saw an observable: as an event's actor, source or destination outranks a mention.
DIRECT_ROLE: Final = 1
MENTIONED_ROLE: Final = 2
# An observable connects boards when at least this many boards on the chart share it.
MIN_SHARED_BOARDS: Final = 2
# IOCs that only one board has are listed on that board instead of drawn.
LISTED_IOC_STATES: Final = frozenset({IocState.YES, IocState.CANDIDATE})
CHART_LINK_RELATIONS: Final = (LinkRelation.RELATED, LinkRelation.SAME_CAMPAIGN)
MAX_BOARDS_NAMED: Final = 4

Pair = tuple[str, str]  # (investigation id, observable id)


@dataclass(frozen=True)
class Tags:
    """The observables tagged on the chart's boards by its moment, and which of them count."""

    rows: Sequence[InvestigationObservable]
    by_board: Mapping[str, set[str]]
    skip: set[str]  # noise, and blue systems' identifiers
    counts: Mapping[str, int]  # boards per observable, skipped ones left out
    observables: Mapping[str, Observable]  # the counted observables


def load_tags(db: Session, scope: ChartScope) -> Tags:
    """The observables confirmed on each board, and which of them may connect boards."""
    rows = _tagged(db, scope)
    by_board: dict[str, set[str]] = defaultdict(set)
    for r in rows:
        by_board[r.investigation_id].add(r.observable_id)
    # Noise as adjacency counts it, over all the live boards (drafts too, which the chart doesn't draw).
    skip = adjacency.workspace_noise(db, scope.ws.id, scope.at) | _blue_identifiers(db, scope.ws.id)
    counts: dict[str, int] = defaultdict(int)
    for r in rows:
        if r.observable_id not in skip:
            counts[r.observable_id] += 1
    observables = (
        {o.id: o for o in db.scalars(select(Observable).where(Observable.id.in_(list(counts)))).all()} if counts else {}
    )
    return Tags(rows=rows, by_board=by_board, skip=skip, counts=counts, observables=observables)


def _tagged(db: Session, scope: ChartScope) -> list[InvestigationObservable]:
    if not scope.board_ids:
        return []
    rows = db.scalars(
        select(InvestigationObservable)
        .where(InvestigationObservable.investigation_id.in_(scope.board_ids))
        .order_by(InvestigationObservable.added_at, InvestigationObservable.id)
    ).all()
    return [r for r in rows if scope.existed(r.added_at)]


def _blue_identifiers(db: Session, ws_id: str) -> set[str]:
    """Observables that identify a blue (customer) system, or a system merged into one."""
    cmap = sysx.canonical_map(db, ws_id)
    band = {s.id: s.band for s in db.scalars(select(System).where(System.workspace_id == ws_id)).all()}
    pairs = db.execute(
        select(SystemIdentifier.observable_id, SystemIdentifier.system_id).where(SystemIdentifier.workspace_id == ws_id)
    ).all()
    return {oid for oid, sid in pairs if band.get(cmap.get(sid, sid)) == Band.BLUE or band.get(sid) == Band.BLUE}


def drawn_observables(db: Session, scope: ChartScope, tags: Tags) -> set[str]:
    """The observables two or more boards share, and those a question is about."""
    shown = {oid for oid, n in tags.counts.items() if oid in tags.observables and n >= MIN_SHARED_BOARDS}
    asked = db.scalars(
        select(Question.anchor_id).where(
            Question.workspace_id == scope.ws.id, Question.anchor_kind == QuestionAnchor.OBSERVABLE
        )
    ).all()
    return shown | {oid for oid in asked if oid in tags.observables}


def _relations_among(db: Session, scope: ChartScope, counted: set[str]) -> list[ObservableRelation]:
    """The workspace's relations between two counted values, made by the chart's moment."""
    # a workspace has far fewer relations than values: read them all rather than bind every value
    rows = db.scalars(select(ObservableRelation).where(ObservableRelation.workspace_id == scope.ws.id)).all()
    return [r for r in rows if r.from_id in counted and r.to_id in counted and scope.existed(r.created_at)]


def _boards_of(tags: Tags) -> dict[str, set[str]]:
    """The boards on the chart that tagged each value."""
    out: dict[str, set[str]] = defaultdict(set)
    for inv_id, oids in tags.by_board.items():
        for oid in oids:
            out[oid].add(inv_id)
    return out


def related_observables(db: Session, scope: ChartScope, tags: Tags) -> set[str]:
    """Both values of each relation that joins boards: each value tagged on a board on the chart
    (neither noise nor a blue system's), two or more boards between them, and the relation made
    by the chart's moment."""
    counted = {oid for oid in tags.counts if oid in tags.observables}
    if not counted:
        return set()
    boards_of = _boards_of(tags)
    out: set[str] = set()
    for rel in _relations_among(db, scope, counted):
        if len(boards_of[rel.from_id] | boards_of[rel.to_id]) >= MIN_SHARED_BOARDS:
            out |= {rel.from_id, rel.to_id}
    return out


# ---- suggested links ------------------------------------------------------------------------


def suggested_links(db: Session, scope: ChartScope, tags: Tags) -> list[ChartSuggestion]:
    """A board mentions an observable that another board on the chart tagged, but hasn't tagged
    it itself (a check's mention doesn't count: it found nothing). Today's chart only; a dismissed
    suggestion doesn't come back."""
    if scope.at is not None or not scope.board_ids:
        return []
    known = _known_by_value(db, scope.ws.id, tags.counts)
    # pairs already tagged or dismissed, and then each pair suggested once
    excluded: set[Pair] = {(r.investigation_id, r.observable_id) for r in tags.rows} | _dismissed(db, scope.ws.id)
    suggestions: list[ChartSuggestion] = []
    for m in _mentions(db, scope.board_ids):
        o = known.get((m.type, (m.value or "").lower()))
        if o is None or o.id in tags.skip or (m.investigation_id, o.id) in excluded:
            continue
        excluded.add((m.investigation_id, o.id))
        suggestion = _suggestion(scope, tags, m, o)
        if suggestion is not None:
            suggestions.append(suggestion)
    return suggestions


def _known_by_value(db: Session, ws_id: str, counts: Mapping[str, int]) -> dict[tuple[str, str], Observable]:
    if not counts:
        return {}
    rows = db.scalars(select(Observable).where(Observable.workspace_id == ws_id, Observable.id.in_(list(counts)))).all()
    return {(o.type, o.value.lower()): o for o in rows}


def _dismissed(db: Session, ws_id: str) -> set[Pair]:
    rows = db.execute(
        select(SuggestionDismissal.investigation_id, SuggestionDismissal.observable_id).where(
            SuggestionDismissal.workspace_id == ws_id
        )
    )
    return set(rows.tuples().all())


def _mentions(db: Session, board_ids: Sequence[str]) -> Sequence[ObservableMention]:
    """The values the boards' cards mention, but for checks'."""
    return db.scalars(
        select(ObservableMention)
        .join(Card, Card.id == ObservableMention.card_id)
        .where(ObservableMention.investigation_id.in_(board_ids), Card.kind != CardKind.CHECK)
        .order_by(ObservableMention.id)
    ).all()


def _suggestion(scope: ChartScope, tags: Tags, m: ObservableMention, o: Observable) -> ChartSuggestion | None:
    """The suggestion to tag `o` on the mentioning board, when another board tagged it."""
    others = [i for i, oids in tags.by_board.items() if o.id in oids and i != m.investigation_id]
    if not others:
        return None
    inv = scope.by_id[m.investigation_id]
    tagged_by = ", ".join(f"#{scope.by_id[i].number}" for i in others[:MAX_BOARDS_NAMED])
    return {
        "id": f"sug:{m.investigation_id}:{o.id}",
        "investigation_id": m.investigation_id,
        "observable_id": o.id,
        "card_id": m.card_id,
        "reason": f"{o.value} appears in a card on #{inv.number} but isn't tagged there; {tagged_by} tagged it.",
    }


# ---- IOCs -----------------------------------------------------------------------------------


def iocs_by_board(tags: Tags, shown: set[str]) -> dict[str, list[BoardIOC]]:
    """IOCs (and candidates) that are not drawn, listed on each board that tagged them."""
    out: dict[str, list[BoardIOC]] = defaultdict(list)
    for r in tags.rows:
        o = tags.observables.get(r.observable_id)
        if o and r.observable_id not in shown and o.ioc in LISTED_IOC_STATES:
            out[r.investigation_id].append({"id": o.id, "type": o.type, "value": o.value, "ioc": o.ioc})
    return out


def ioc_candidates(tags: Tags) -> list[IOCCandidate]:
    """Observables proposed as IOCs, with the boards that tagged them, by value."""
    candidates: list[IOCCandidate] = [
        {
            "id": o.id,
            "type": o.type,
            "value": o.value,
            "board_ids": sorted({r.investigation_id for r in tags.rows if r.observable_id == o.id}),
        }
        for o in tags.observables.values()
        if o.ioc == IocState.CANDIDATE
    ]
    return sorted(candidates, key=lambda c: (c["value"], c["type"], c["id"]))


def observable_entries(db: Session, tags: Tags, shown: set[str]) -> list[ChartObservable]:
    """The drawn observables, by type and value."""
    # every shown id is in tags.observables; the lookup is a fallback
    rows = [o for o in (tags.observables.get(oid) or db.get(Observable, oid) for oid in shown) if o is not None]
    return [
        {
            "id": o.id,
            "type": o.type,
            "subtype": o.subtype,
            "value": o.value,
            "ioc": o.ioc,
            "first_seen": iso(o.first_seen),
            "boards": tags.counts.get(o.id, 0),
        }
        for o in sorted(rows, key=lambda o: (o.type, o.value))
    ]


# ---- edges: how each board saw each drawn observable ----------------------------------------


def chart_edges(db: Session, scope: ChartScope, tags: Tags, shown: set[str]) -> list[ChartEdge]:
    """One edge per board and drawn observable, labelled with how the board saw it: from its
    events when it can, else how it was tagged."""
    roles = _roles(db, scope)
    return [
        {
            "board": r.investigation_id,
            "observable": r.observable_id,
            "role": roles.get((r.investigation_id, r.observable_id), MARK_LABEL.get(r.mark, "tagged")),
            "since": iso(r.added_at),
        }
        for r in tags.rows
        if r.observable_id in shown
    ]


def _roles(db: Session, scope: ChartScope) -> dict[Pair, str]:
    """(investigation, observable) -> how the board saw it, from its events; an event's actor,
    source or destination outranks a mention in an event."""
    events = _events(db, scope)
    identifiers = _system_identifiers(db, events)
    principal_types = _principal_types(db, events)
    best: dict[Pair, tuple[int, str]] = {}
    for e in events:
        for key, priority, label in _sightings(e, identifiers, principal_types):
            if key not in best or priority < best[key][0]:
                best[key] = (priority, label)
    return {key: label for key, (_, label) in best.items()}


def _events(db: Session, scope: ChartScope) -> list[Event]:
    if not scope.board_ids:
        return []
    rows = db.scalars(
        select(Event).where(Event.investigation_id.in_(scope.board_ids)).order_by(Event.created_at, Event.id)
    ).all()
    return [e for e in rows if scope.existed(e.created_at)]


def _system_identifiers(db: Session, events: Sequence[Event]) -> dict[str, set[str]]:
    """The observables that identify each system the events name, by system id."""
    system_ids = {s for e in events for s in (e.source_system_id, e.target_system_id) if s}
    ident: dict[str, set[str]] = defaultdict(set)
    if system_ids:
        for oid, sid in db.execute(
            select(SystemIdentifier.observable_id, SystemIdentifier.system_id).where(
                SystemIdentifier.system_id.in_(system_ids)
            )
        ).all():
            ident[sid].add(oid)
    return ident


def _principal_types(db: Session, events: Sequence[Event]) -> dict[str, str]:
    pids = {e.principal_observable_id for e in events if e.principal_observable_id}
    if not pids:
        return {}
    return dict(db.execute(select(Observable.id, Observable.type).where(Observable.id.in_(pids))).tuples().all())


def _sightings(
    e: Event, identifiers: Mapping[str, set[str]], principal_types: Mapping[str, str]
) -> list[tuple[Pair, int, str]]:
    """Each observable the event involves, with how it involves it and that role's rank."""
    word = EVENT_WORD.get(e.kind, "activity")
    out: list[tuple[Pair, int, str]] = []
    if e.principal_observable_id:
        kind = principal_types.get(e.principal_observable_id) or ""
        out.append(
            ((e.investigation_id, e.principal_observable_id), DIRECT_ROLE, PRINCIPAL_ROLES.get(kind, f"{word} actor"))
        )
    out += [
        ((e.investigation_id, oid), DIRECT_ROLE, f"{word} destination")
        for oid in identifiers.get(e.target_system_id or "", ())
    ]
    out += [
        ((e.investigation_id, oid), DIRECT_ROLE, f"{word} source")
        for oid in identifiers.get(e.source_system_id or "", ())
    ]
    out += [((e.investigation_id, oid), MENTIONED_ROLE, f"in a {word} event") for oid in e.observable_ids or []]
    return out


# ---- relations and links people set -----------------------------------------------------------


def chart_relations(db: Session, scope: ChartScope, shown: set[str]) -> list[ChartRelation]:
    """Relations between drawn observables ("resolves to", "parent of", …)."""
    if not shown:
        return []
    rows = db.scalars(
        select(ObservableRelation)
        .where(ObservableRelation.from_id.in_(shown), ObservableRelation.to_id.in_(shown))
        .order_by(ObservableRelation.id)
    ).all()
    return [
        {"from": rel.from_id, "to": rel.to_id, "verb": rel.verb, "label": VERB_LABEL.get(rel.verb, rel.verb)}
        for rel in rows
        if scope.existed(rel.created_at)
    ]


def person_links(db: Session, scope: ChartScope) -> list[ChartLink]:
    """Links people set between two boards on the chart ("related", "same campaign")."""
    if not scope.board_ids:
        return []
    rows = db.scalars(
        select(InvestigationLink)
        .where(
            InvestigationLink.from_id.in_(scope.board_ids),
            InvestigationLink.to_id.in_(scope.board_ids),
            InvestigationLink.relation.in_(CHART_LINK_RELATIONS),
        )
        .order_by(InvestigationLink.id)
    ).all()
    names = names_for(db, [lr.created_by for lr in rows])
    return [
        {
            "id": lr.id,
            "from": lr.from_id,
            "to": lr.to_id,
            "relation": lr.relation,
            "note": lr.note,
            "by": names.get(lr.created_by or ""),
            "since": iso(lr.created_at),
        }
        for lr in rows
        if scope.existed(lr.created_at)
    ]
