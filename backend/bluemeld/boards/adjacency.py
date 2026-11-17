"""Adjacency: investigations in one workspace that share a system or a meaningful observable.
Adjacency never crosses workspaces; cross-team overlaps are Intel-only
(`overlaps_across_workspaces`) and are passed on by hand.

Score: each shared system 3, each shared IOC 2, each other shared observable 1. Observables
marked `common`, or confirmed on four or more boards that are also more than a quarter of the
workspace's open boards, are noise and never count. Identifiers of a shared system are not
counted twice. `peek` shows the overlap with one adjacent board, and `overlaps` announces a new
overlap on the board.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Collection, Iterator, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from itertools import chain
from typing import Final

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and these shapes are
# returned by routes (boards/routes/links.py, observables).
from typing_extensions import TypedDict

from ..core.models import Workspace
from ..environment import systems as sys_service
from ..environment.models import System, SystemIdentifier
from ..observables.models import InvestigationObservable, IocState, Observable
from ..ttp.models import TTPReport, TTPReportSystem, TTPStatus
from .models import EDITABLE_STATUSES, LIVE_STATUSES, Event, Investigation, InvestigationLink, InvestigationStatus

SCORE_SYSTEM: Final = 3
SCORE_IOC: Final = 2
SCORE_OBSERVABLE: Final = 1
NOISE_SHARE: Final = 0.25
NOISE_MIN_BOARDS: Final = 4
# IOC states that score as an IOC.
IOC_VALUES: Final = (IocState.YES, IocState.CANDIDATE)
# Observable types that identify a machine across workspaces, besides IOCs.
CROSS_WORKSPACE_TYPES: Final = ("ip", "host", "domain")
MIN_WORKSPACES: Final = 2


class InvestigationRef(TypedDict):
    """Another board, by number and title."""

    id: str
    number: int
    title: str
    status: str


class SharedSystem(TypedDict):
    """A system both boards touch."""

    id: str
    label: str
    band: str


class SharedObservable(TypedDict):
    """An observable both boards confirmed."""

    id: str
    type: str
    value: str
    ioc: str


class Adjacent(TypedDict):
    """A board in the same workspace that shares systems or meaningful observables."""

    investigation: InvestigationRef
    score: int
    shared_systems: list[SharedSystem]
    shared_observables: list[SharedObservable]
    linked: str | None  # the relation, when the two boards are already linked


class OverlapInvestigation(TypedDict):
    """A board in one workspace that has the value."""

    id: str
    number: int
    title: str


class OverlapWorkspace(TypedDict):
    """A workspace with the value on its boards."""

    id: str
    name: str | None
    investigations: list[OverlapInvestigation]


class Overlap(TypedDict):
    """One value confirmed on boards in more than one workspace (Intel only)."""

    type: str
    value: str
    ioc: bool
    workspaces: list[OverlapWorkspace]


@dataclass(frozen=True)
class _Shared:
    """What a board shares with the board in question (for that board itself: all it has)."""

    board: Investigation
    systems: set[str]
    observables: set[str]


@dataclass(frozen=True)
class _Index:
    """The workspace's live boards: their systems and observables, and the system each of the
    board in question's observables identifies."""

    systems: Mapping[str, set[str]]
    observables: Mapping[str, set[str]]
    identifies: Mapping[str, str]


# ---- what each board touches --------------------------------------------------------------


def _event_systems(db: Session, inv_ids: list[str]) -> Iterator[tuple[str, str]]:
    rows = db.execute(
        select(Event.investigation_id, Event.source_system_id, Event.target_system_id).where(
            Event.investigation_id.in_(inv_ids)
        )
    ).all()
    for inv_id, source, target in rows:
        yield from ((inv_id, s) for s in (source, target) if s)


def _ttp_systems(db: Session, inv_ids: list[str]) -> list[tuple[str, str]]:
    return list(
        db.execute(
            select(TTPReport.investigation_id, TTPReportSystem.system_id)
            .join(TTPReportSystem, TTPReportSystem.ttp_report_id == TTPReport.id)
            .where(TTPReport.investigation_id.in_(inv_ids), TTPReport.status != TTPStatus.WITHDRAWN)
        )
        .tuples()
        .all()
    )


def _identified_systems(db: Session, inv_ids: list[str], noise: Collection[str]) -> list[tuple[str, str]]:
    """The systems the boards' confirmed observables identify; noise identifies none (a value
    marked common, or on too many boards, would otherwise connect boards through its system)."""
    rows = (
        db.execute(
            select(InvestigationObservable.investigation_id, SystemIdentifier.system_id, SystemIdentifier.observable_id)
            .join(SystemIdentifier, SystemIdentifier.observable_id == InvestigationObservable.observable_id)
            .where(InvestigationObservable.investigation_id.in_(inv_ids))
        )
        .tuples()
        .all()
    )
    return [(inv_id, sid) for inv_id, sid, oid in rows if oid not in noise]


def systems_of(
    db: Session, ws_id: str, inv_ids: list[str], *, cmap: Mapping[str, str] | None = None, noise: Collection[str] = ()
) -> dict[str, set[str]]:
    """Canonical systems each investigation touches: event endpoints, TTP report systems, and
    systems its confirmed observables identify (except the observables in `noise`)."""
    cmap = cmap if cmap is not None else sys_service.canonical_map(db, ws_id)
    out: dict[str, set[str]] = defaultdict(set)
    if not inv_ids:
        return out
    identified = _identified_systems(db, inv_ids, noise)
    for inv_id, s in chain(_event_systems(db, inv_ids), _ttp_systems(db, inv_ids), identified):
        out[inv_id].add(cmap.get(s, s))
    return out


def observables_of(db: Session, inv_ids: list[str]) -> dict[str, set[str]]:
    """The observables confirmed on each investigation."""
    out: dict[str, set[str]] = defaultdict(set)
    if not inv_ids:
        return out
    rows = db.execute(
        select(InvestigationObservable.investigation_id, InvestigationObservable.observable_id).where(
            InvestigationObservable.investigation_id.in_(inv_ids)
        )
    ).all()
    for inv_id, oid in rows:
        out[inv_id].add(oid)
    return out


def _is_widespread(boards: int, open_count: int) -> bool:
    # More than a quarter of no open boards is any board, so with every board closed a value on
    # four of them is still noise.
    return boards >= NOISE_MIN_BOARDS and boards > NOISE_SHARE * open_count


def noisy_observables(db: Session, obs_by_inv: Mapping[str, set[str]], open_count: int) -> set[str]:
    """The observables among `obs_by_inv` that are noise: marked common, or on so many of the
    workspace's boards that sharing them signals nothing (`open_count` counts its open and draft
    boards, never closed ones). Callers use `workspace_noise`, which counts them one way."""
    counts = Counter(o for oids in obs_by_inv.values() for o in oids)
    noisy = {o for o, c in counts.items() if _is_widespread(c, open_count)}
    if counts:
        common = select(Observable.id).where(Observable.id.in_(list(counts)), Observable.common.is_(True))
        noisy |= set(db.scalars(common).all())
    return noisy


def workspace_noise(db: Session, ws_id: str, at: datetime | None = None) -> set[str]:
    """The workspace's noise, as adjacency, overlap cards and the link chart all count it: the
    observables marked common, or confirmed on four or more of its live (draft, open, closed)
    boards that are also more than a quarter of its draft and open boards. With `at`, the boards
    opened and the observables confirmed by then."""
    boards = [
        (inv_id, status)
        for inv_id, status, opened_at in db.execute(
            select(Investigation.id, Investigation.status, Investigation.opened_at).where(
                Investigation.workspace_id == ws_id, Investigation.status.in_(LIVE_STATUSES)
            )
        ).tuples()
        if at is None or opened_at <= at
    ]
    obs_by = _confirmed_by_board(db, [inv_id for inv_id, _ in boards], at)
    return noisy_observables(db, obs_by, sum(1 for _, status in boards if status in EDITABLE_STATUSES))


def _confirmed_by_board(db: Session, inv_ids: Sequence[str], at: datetime | None) -> dict[str, set[str]]:
    """The observables confirmed on each board (by `at`, when given)."""
    obs_by: dict[str, set[str]] = defaultdict(set)
    if not inv_ids:
        return obs_by
    for inv_id, oid, added_at in db.execute(
        select(
            InvestigationObservable.investigation_id,
            InvestigationObservable.observable_id,
            InvestigationObservable.added_at,
        ).where(InvestigationObservable.investigation_id.in_(inv_ids))
    ).tuples():
        if at is None or added_at <= at:
            obs_by[inv_id].add(oid)
    return obs_by


def links_of(db: Session, inv_id: str) -> dict[str, str]:
    """The boards linked to or from this one, with the relation."""
    out: dict[str, str] = {}
    for r in db.scalars(
        select(InvestigationLink).where(or_(InvestigationLink.from_id == inv_id, InvestigationLink.to_id == inv_id))
    ).all():
        out[r.to_id if r.from_id == inv_id else r.from_id] = r.relation
    return out


# ---- adjacent boards ----------------------------------------------------------------------


def _live_boards(db: Session, inv: Investigation) -> list[Investigation]:
    """The workspace's live boards, `inv` among them."""
    peers = list(
        db.scalars(
            select(Investigation).where(
                Investigation.workspace_id == inv.workspace_id, Investigation.status.in_(LIVE_STATUSES)
            )
        ).all()
    )
    if inv not in peers:
        peers.append(inv)
    return peers


def _identified_by(db: Session, oids: set[str], cmap: Mapping[str, str]) -> dict[str, str]:
    """The canonical system each of these observables identifies, if any."""
    if not oids:
        return {}
    rows = db.execute(
        select(SystemIdentifier.observable_id, SystemIdentifier.system_id).where(
            SystemIdentifier.observable_id.in_(list(oids))
        )
    ).all()
    return {oid: cmap.get(sid, sid) for oid, sid in rows}


def _shared_with(mine: _Shared, other: Investigation, index: _Index) -> _Shared:
    """What `other` shares with `mine`; an observable that identifies a shared system is not
    counted again."""
    systems = mine.systems & index.systems.get(other.id, set())
    observables = mine.observables & index.observables.get(other.id, set())
    return _Shared(other, systems, {o for o in observables if index.identifies.get(o) not in systems})


def _shared_with_peers(db: Session, inv: Investigation) -> list[_Shared]:
    """Each live board in the workspace that shares a system or a meaningful observable."""
    peers = _live_boards(db, inv)
    ids = [i.id for i in peers]
    cmap = sys_service.canonical_map(db, inv.workspace_id)
    noise = workspace_noise(db, inv.workspace_id)
    sys_by = systems_of(db, inv.workspace_id, ids, cmap=cmap, noise=noise)
    obs_by = observables_of(db, ids)
    mine = _Shared(inv, sys_by.get(inv.id, set()), obs_by.get(inv.id, set()) - noise)
    index = _Index(sys_by, obs_by, _identified_by(db, mine.observables, cmap))
    shared = [_shared_with(mine, other, index) for other in peers if other.id != inv.id]
    return [s for s in shared if s.systems or s.observables]


def _systems_by_id(db: Session, shared: Sequence[_Shared]) -> dict[str, System]:
    ids = {s for x in shared for s in x.systems}
    return {s.id: s for s in db.scalars(select(System).where(System.id.in_(ids))).all()} if ids else {}


def _observables_by_id(db: Session, shared: Sequence[_Shared]) -> dict[str, Observable]:
    ids = {o for x in shared for o in x.observables}
    return {o.id: o for o in db.scalars(select(Observable).where(Observable.id.in_(ids))).all()} if ids else {}


def adjacent(db: Session, inv: Investigation, limit: int = 20, min_score: int = 1) -> list[Adjacent]:
    """Boards in the workspace adjacent to `inv` with at least `min_score`, best first (highest
    score, then lowest number), at most `limit` of them."""
    shared = _shared_with_peers(db, inv)
    if not shared:
        return []
    sys_rows = _systems_by_id(db, shared)
    obs_rows = _observables_by_id(db, shared)
    linked = links_of(db, inv.id)
    rows = [_adjacent_row(x, sys_rows, obs_rows, linked) for x in shared]
    out = [a for a in rows if a["score"] >= min_score]
    out.sort(key=lambda d: (-d["score"], d["investigation"]["number"]))
    return out[:limit]


def investigation_ref(inv: Investigation) -> InvestigationRef:
    """Another board as adjacency shows it."""
    return {"id": inv.id, "number": inv.number, "title": inv.title, "status": inv.status}


def _adjacent_row(
    x: _Shared, sys_rows: Mapping[str, System], obs_rows: Mapping[str, Observable], linked: Mapping[str, str]
) -> Adjacent:
    iocs = [o for o in x.observables if o in obs_rows and obs_rows[o].ioc in IOC_VALUES]
    systems = [_shared_system(sys_rows[s]) for s in x.systems if s in sys_rows]
    observables = [_shared_observable(obs_rows[o]) for o in x.observables if o in obs_rows]
    score = SCORE_SYSTEM * len(x.systems) + SCORE_IOC * len(iocs) + SCORE_OBSERVABLE * (len(x.observables) - len(iocs))
    return {
        "investigation": investigation_ref(x.board),
        "score": score,
        "shared_systems": sorted(systems, key=lambda d: (d["label"], d["id"])),
        "shared_observables": sorted(observables, key=lambda d: (d["value"], d["type"], d["id"])),
        "linked": linked.get(x.board.id),
    }


def _shared_system(s: System) -> SharedSystem:
    return {"id": s.id, "label": s.label, "band": s.band}


def _shared_observable(o: Observable) -> SharedObservable:
    return {"id": o.id, "type": o.type, "value": o.value, "ioc": o.ioc}


# ---- across workspaces (Intel) ------------------------------------------------------------


def overlaps_across_workspaces(db: Session, org_id: str, limit: int = 200) -> list[Overlap]:
    """Intel only: the same system identifier or IOC value confirmed in more than one
    workspace, most workspaces first. The source of a match is never shown to the teams."""
    ws_names = {w.id: w.name for w in db.scalars(select(Workspace).where(Workspace.org_id == org_id)).all()}
    candidates = _in_several_workspaces(db, list(ws_names))
    boards = _boards_with(db, [h[1] for hits in candidates.values() for h in hits])
    found = [_cross_overlap(key, hits, boards, ws_names) for key, hits in candidates.items()]
    out = [o for o in found if o is not None]
    out.sort(key=lambda d: (-len(d["workspaces"]), not d["ioc"], d["value"], d["type"]))
    return out[:limit]


def _in_several_workspaces(db: Session, ws_ids: list[str]) -> dict[tuple[str, str], list[tuple[str, str, str]]]:
    """The (type, value) of each system identifier or IOC (not a common value) in more than one of
    the workspaces, with each workspace's (workspace id, observable id, IOC state)."""
    rows = db.execute(
        select(Observable.type, Observable.value, Observable.workspace_id, Observable.id, Observable.ioc).where(
            Observable.workspace_id.in_(ws_ids),
            or_(Observable.type.in_(CROSS_WORKSPACE_TYPES), Observable.ioc.in_(IOC_VALUES)),
            Observable.common.is_(False),
        )
    ).all()
    by_value: dict[tuple[str, str], list[tuple[str, str, str]]] = defaultdict(list)
    for t, v, ws, oid, ioc in rows:
        by_value[(t, v)].append((ws, oid, ioc))
    return {key: hits for key, hits in by_value.items() if len({h[0] for h in hits}) >= MIN_WORKSPACES}


# How many observables one query of `_boards_with` asks about (a database takes only so many parameters).
BOARDS_QUERY_CHUNK: Final = 1000


def _boards_with(db: Session, observable_ids: Sequence[str]) -> dict[str, list[tuple[str, str, int, str]]]:
    """The (non-merged) boards each observable is on, as (workspace id, id, number, title), by
    observable id: a query for every thousand observables, not one a value."""
    boards: dict[str, list[tuple[str, str, int, str]]] = defaultdict(list)
    for start in range(0, len(observable_ids), BOARDS_QUERY_CHUNK):
        rows = db.execute(
            select(
                InvestigationObservable.observable_id,
                Investigation.workspace_id,
                Investigation.id,
                Investigation.number,
                Investigation.title,
            )
            .join(InvestigationObservable, InvestigationObservable.investigation_id == Investigation.id)
            .where(
                InvestigationObservable.observable_id.in_(observable_ids[start : start + BOARDS_QUERY_CHUNK]),
                Investigation.status != InvestigationStatus.MERGED,
            )
        ).tuples()
        for oid, ws, inv_id, number, title in rows:
            boards[oid].append((ws, inv_id, number, title))
    return boards


def _cross_overlap(
    key: tuple[str, str],
    hits: list[tuple[str, str, str]],
    boards: Mapping[str, Sequence[tuple[str, str, int, str]]],
    ws_names: Mapping[str, str],
) -> Overlap | None:
    """One value's overlap: the workspaces with it on a (non-merged) board, and those boards."""
    invs = sorted((b for h in hits for b in boards.get(h[1], ())), key=lambda b: (b[0], b[2]))
    # An identifier every team imported from the COP is not an overlap: a workspace counts only
    # when it is looking at the value on a board, and at least two must be.
    wss = {w for w, *_ in invs}
    if len(wss) < MIN_WORKSPACES:
        return None
    return {
        "type": key[0],
        "value": key[1],
        "ioc": any(h[2] in IOC_VALUES for h in hits if h[0] in wss),
        "workspaces": [
            {"id": ws, "name": ws_names.get(ws), "investigations": _boards_in(invs, ws)}
            for ws in sorted(wss, key=lambda w: (ws_names.get(w, ""), w))
        ],
    }


def _boards_in(invs: Sequence[tuple[str, str, int, str]], ws: str) -> list[OverlapInvestigation]:
    return [{"id": i, "number": n, "title": title} for w, i, n, title in invs if w == ws]
