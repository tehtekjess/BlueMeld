"""What the observables API shows: an observable as JSON, a board's observables, the counts the
lists carry, the classifier's per-workspace index, and the observable page (where a value appears).

The write side is `service.py` (creating, confirming, IOC vetting) and `relations.py`.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from ..boards.adjacency import InvestigationRef, investigation_ref
from ..boards.models import Investigation, InvestigationStatus
from ..core.models import ApiScope
from ..core.principal import Principal
from ..core.scoping import investigation_clause, reads_whole_board
from ..environment.models import System, SystemIdentifier
from ..environment.systems import canonical
from ..serialize import iso
from ..ttp.assemble import ttp_refs
from ..ttp.models import TTPReport, TTPReportObservable, TTPStatus
from .fields import core_fields
from .models import InvestigationObservable, Observable, ObservableMention, ObservableRelation

WORKSPACE_INDEX_LIMIT: Final = 20000  # observables the browser's classifier gets per workspace
# The other boards a board's observable lists; its `other_investigations` counts them all.
OTHER_BOARDS_LIMIT: Final = 20


@dataclass(frozen=True)
class OtherBoards:
    """The other boards that confirm an observable, as far as the caller may read: how many, and
    the first `OTHER_BOARDS_LIMIT` of them."""

    count: int = 0
    boards: tuple[InvestigationRef, ...] = ()


def ser(o: Observable, extra: Mapping[str, object] | None = None) -> dict[str, Any]:
    """An observable; routes add their own keys (`extra`), so this is an open JSON object."""
    d: dict[str, Any] = {
        "id": o.id,
        **core_fields(o),
        "ioc_by_role": o.ioc_by_role,
        "ioc_note": o.ioc_note,
        "common": o.common,
        "first_seen": iso(o.first_seen),
    }
    if extra:
        d.update(extra)
    return d


def investigation_counts(db: Session, obs_ids: Iterable[str]) -> dict[str, int]:
    """How many investigations each observable is confirmed on (absent: none)."""
    ids = list(obs_ids)
    if not ids:
        return {}
    return dict(
        db.execute(
            select(InvestigationObservable.observable_id, func.count())
            .where(InvestigationObservable.observable_id.in_(ids))
            .group_by(InvestigationObservable.observable_id)
        )
        .tuples()
        .all()
    )


def _systems_named(db: Session, obs_ids: Sequence[str]) -> dict[str, dict[str, str]]:
    """The system each observable identifies, as {id, label} (the surviving system after a merge)."""
    if not obs_ids:
        return {}
    rows = db.execute(
        select(SystemIdentifier, System)
        .join(System, System.id == SystemIdentifier.system_id)
        .where(SystemIdentifier.observable_id.in_(obs_ids))
    ).all()
    return {si.observable_id: {"id": s.merged_into_id or s.id, "label": s.label} for si, s in rows}


def other_boards(db: Session, p: Principal, inv_id: str, obs_ids: Sequence[str]) -> dict[str, OtherBoards]:
    """For each observable, the boards other than `inv_id` that confirm it and `p` may read: open
    ones first, then the most recently active (absent: none). One query, however many rows."""
    if not obs_ids:
        return {}
    link = InvestigationObservable
    order = (
        case((Investigation.status == InvestigationStatus.OPEN, 0), else_=1),
        Investigation.last_activity_at.desc(),
        Investigation.id.desc(),
    )
    ranked = (
        select(
            link.observable_id,
            link.investigation_id,
            func.row_number().over(partition_by=link.observable_id, order_by=order).label("rank"),
            func.count().over(partition_by=link.observable_id).label("total"),
        )
        .join(Investigation, Investigation.id == link.investigation_id)
        .where(
            link.observable_id.in_(obs_ids),
            link.investigation_id != inv_id,
            investigation_clause(p, ApiScope.OBSERVABLES_READ),
        )
        .subquery()
    )
    rows = db.execute(
        select(ranked.c.observable_id, ranked.c.total, Investigation)
        .join(Investigation, Investigation.id == ranked.c.investigation_id)
        .where(ranked.c.rank <= OTHER_BOARDS_LIMIT)
        .order_by(ranked.c.observable_id, ranked.c.rank)
    ).all()
    found: dict[str, list[InvestigationRef]] = {}
    totals: dict[str, int] = {}
    for obs_id, total, i in rows:
        totals[obs_id] = total
        found.setdefault(obs_id, []).append(investigation_ref(i))
    return {obs_id: OtherBoards(totals[obs_id], tuple(boards)) for obs_id, boards in found.items()}


def for_investigation(db: Session, p: Principal, inv_id: str) -> list[dict[str, Any]]:
    """The investigation's observables in the order they were added, each with its link (mark,
    evidence, note), the other boards `p` may read that have it (`other_investigations` counts
    them, `other_boards` names the first `OTHER_BOARDS_LIMIT`), the system it names, and its
    relations to other values, for a caller who reads the whole board (Gold and executors, who
    read a board only for a question or a task, get none: the other value and the note could come
    from a board they can't read)."""
    rows = db.execute(
        select(InvestigationObservable, Observable)
        .join(Observable, Observable.id == InvestigationObservable.observable_id)
        .where(InvestigationObservable.investigation_id == inv_id)
        .order_by(InvestigationObservable.added_at, InvestigationObservable.id)
    ).all()
    ids = [o.id for _, o in rows]
    others = other_boards(db, p, inv_id, ids)
    systems = _systems_named(db, ids)
    inv = db.get(Investigation, inv_id)
    relations = relations_of(db, ids) if inv is not None and reads_whole_board(p, inv) else {}
    none = OtherBoards()
    return [
        ser(
            o,
            {
                "observable_id": o.id,
                "mark": link.mark,
                "evidence_ids": list(link.evidence_ids or []),
                "note": link.note,
                "added_at": iso(link.added_at),
                "other_investigations": others.get(o.id, none).count,
                "other_boards": list(others.get(o.id, none).boards),
                "system": systems.get(o.id),
                "relations": relations.get(o.id, []),
            },
        )
        for link, o in rows
    ]


def workspace_index(db: Session, ws_id: str, limit: int = WORKSPACE_INDEX_LIMIT) -> list[tuple[str, str | None, str]]:
    """[type, subtype, value] for every observable in the workspace, newest first: the
    classifier's "already known" boost runs in the browser against this list."""
    rows = (
        db.execute(
            select(Observable.type, Observable.subtype, Observable.value)
            .where(Observable.workspace_id == ws_id)
            .order_by(Observable.first_seen.desc(), Observable.id.desc())
            .limit(limit)
        )
        .tuples()
        .all()
    )
    # SQLAlchemy Rows are not tuples; the index is JSON, so hand back plain tuples.
    return [(t, st, v) for t, st, v in rows]  # pylint: disable=unnecessary-comprehension  # Row -> tuple


# ---- the observable page ------------------------------------------------------------------


def observable_page(db: Session, p: Principal, o: Observable) -> dict[str, Any]:
    """Where an observable appears: the system it names, its relations, the TTP reports that
    cite it, and the investigations that confirm or only mention it, as far as `p` may see."""
    return ser(
        o,
        {
            "system": _system(db, o),
            "relations": _relations(db, o),
            "ttp_reports": _ttp_reports(db, p, o),
            "investigations": _investigations(db, p, o),
        },
    )


def _investigations(db: Session, p: Principal, o: Observable) -> list[dict[str, Any]]:
    confirmed = set(
        db.scalars(
            select(InvestigationObservable.investigation_id).where(InvestigationObservable.observable_id == o.id)
        ).all()
    )
    mentioned = set(
        db.scalars(
            select(ObservableMention.investigation_id).where(
                ObservableMention.type == o.type, ObservableMention.value == o.value
            )
        ).all()
    )
    ids = confirmed | mentioned
    if not ids:
        return []
    invs = db.scalars(
        select(Investigation)
        .where(
            Investigation.id.in_(ids),
            Investigation.workspace_id == o.workspace_id,
            investigation_clause(p, "observables:read"),
        )
        .order_by(Investigation.number)
    ).all()
    return [
        {"id": i.id, "number": i.number, "title": i.title, "status": i.status, "confirmed": i.id in confirmed}
        for i in invs
    ]


def _system(db: Session, o: Observable) -> dict[str, str] | None:
    si = db.get(SystemIdentifier, o.id)
    if not si:
        return None
    s = canonical(db, db.get(System, si.system_id))
    return {"id": s.id, "label": s.label, "band": s.band} if s else None


def _relations(db: Session, o: Observable) -> list[dict[str, Any]]:
    return relations_of(db, [o.id]).get(o.id, [])


def relations_of(db: Session, ids: Sequence[str]) -> dict[str, list[dict[str, Any]]]:
    """Each of `ids`' relations, oldest first: the verb, whether it points out from the value or in
    to it, the other value, the evidence and the note."""
    if not ids:
        return {}
    wanted = set(ids)
    rows = db.scalars(
        select(ObservableRelation)
        .where(ObservableRelation.from_id.in_(wanted) | ObservableRelation.to_id.in_(wanted))
        .order_by(ObservableRelation.id)
    ).all()
    others = {r.to_id for r in rows} | {r.from_id for r in rows}
    by_id = {o.id: o for o in db.scalars(select(Observable).where(Observable.id.in_(others))).all()}
    out: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        for this, other, direction in ((r.from_id, r.to_id, "out"), (r.to_id, r.from_id, "in")):
            if this in wanted and other in by_id:
                out[this].append(
                    {
                        "id": r.id,
                        "verb": r.verb,
                        "direction": direction,
                        "other": ser(by_id[other]),
                        "evidence_ids": r.evidence_ids or [],
                        "note": r.note,
                    }
                )
    return out


def _ttp_reports(db: Session, p: Principal, o: Observable) -> list[dict[str, Any]]:
    rows = db.scalars(
        select(TTPReport)
        .join(TTPReportObservable, TTPReportObservable.ttp_report_id == TTPReport.id)
        .where(TTPReportObservable.observable_id == o.id, TTPReport.status != TTPStatus.WITHDRAWN)
        .order_by(TTPReport.number)
    ).all()
    reports = list(dict.fromkeys(rows))  # once each, though it files the value under several fields
    return ttp_refs(db, [t for t in reports if p.is_intel or p.in_workspace(t.workspace_id) or p.is_client])
