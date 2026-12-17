"""The system hub: one system's identity, what runs on it, and every investigation, event, and
TTP report that touches it (and its merged aliases), as the caller may see them."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from datetime import datetime
from typing import Any, Final

from sqlalchemy import ColumnElement, or_, select
from sqlalchemy.orm import Session
from typing_extensions import TypedDict

from ..boards.models import Event, Investigation, InvestigationStatus
from ..core.models import ApiScope
from ..core.principal import Principal
from ..core.scoping import investigation_clause
from ..observables.models import InvestigationObservable
from ..reports.assemble import event_dict, load_event_context
from ..reports.models import Version, VersionRef, VersionState
from ..serialize import iso
from ..ttp.assemble import ttp_refs
from ..ttp.models import TTPReport, TTPReportSystem, TTPStatus
from .containment import events_containing
from .models import System
from .systems import canonical, canonical_map
from .views import systems_out

EVENT_REF: Final = "event"  # VersionRef.ref_type of an event a version cites
# An event a pending or accepted version cites has been vetted; the rest are in progress.
VETTING_STATES: Final = (VersionState.PENDING, VersionState.ACCEPTED)


class SystemBrief(TypedDict):
    """The system a timeline belongs to."""

    id: str
    label: str
    band: str
    role: str


class SystemEventsOut(TypedDict):
    """A system's events in time order."""

    system: SystemBrief
    events: list[dict[str, Any]]


def members(db: Session, s: System) -> list[str]:
    """The ids of `s` and of every system merged into it."""
    return [sid for sid, c in canonical_map(db, s.workspace_id).items() if c == s.id]


def _system_ref(s: System) -> dict[str, str]:
    return {"id": s.id, "label": s.label, "kind": s.kind, "band": s.band}


def _runs_on(db: Session, s: System) -> dict[str, str] | None:
    if not s.runs_on_id:
        return None
    h = canonical(db, db.get(System, s.runs_on_id))
    return _system_ref(h) if h else None


def _guests(db: Session, ids: Sequence[str]) -> list[dict[str, str]]:
    return [
        _system_ref(g)
        for g in db.scalars(
            select(System)
            .where(System.runs_on_id.in_(ids), System.merged_into_id.is_(None))
            .order_by(System.label, System.id)
        ).all()
    ]


def _on_system(db: Session, s: System, ids: Sequence[str]) -> ColumnElement[bool]:
    """The events on `s` (`ids`: its own id and its aliases'): those with an end there, and the isolation of a
    range that held it."""
    cut_off = events_containing(db, s.workspace_id, ids)
    return or_(Event.source_system_id.in_(ids), Event.target_system_id.in_(ids), Event.id.in_(cut_off))


def _investigations(
    db: Session, p: Principal, s: System, ids: Sequence[str], *, ident_ids: Sequence[str]
) -> tuple[list[dict[str, Any]], int]:
    """The investigations with events on the system or naming one of its identifiers, newest first,
    each with its event count and last event time; and the number of events."""
    visible = investigation_clause(p, ApiScope.EVENTS_READ)
    evs = (
        db.execute(
            select(Event.id, Event.investigation_id, Event.occurred_at)
            .join(Investigation, Investigation.id == Event.investigation_id)
            .where(
                Investigation.workspace_id == s.workspace_id,
                Investigation.status != InvestigationStatus.MERGED,
                visible,
                _on_system(db, s, ids),
            )
        )
        .tuples()
        .all()
    )
    named = (
        set(
            db.scalars(
                select(InvestigationObservable.investigation_id).where(
                    InvestigationObservable.observable_id.in_(ident_ids)
                )
            ).all()
        )
        if ident_ids
        else set()
    )
    inv_ids = {e[1] for e in evs} | named
    invs = (
        db.scalars(
            select(Investigation).where(
                Investigation.id.in_(inv_ids), Investigation.status != InvestigationStatus.MERGED, visible
            )
        ).all()
        if inv_ids
        else []
    )
    per_inv: dict[str, int] = defaultdict(int)
    last: dict[str, datetime] = {}
    for _, iid, t in evs:
        per_inv[iid] += 1
        if t and (iid not in last or t > last[iid]):
            last[iid] = t
    rows = [
        {
            "id": i.id,
            "number": i.number,
            "title": i.title,
            "status": i.status,
            "events": per_inv.get(i.id, 0),
            "last_event_at": iso(last.get(i.id)),
        }
        for i in invs
    ]
    return sorted(rows, key=lambda d: -d["number"]), len(evs)


def _ttp_reports(db: Session, p: Principal, ids: Sequence[str]) -> list[dict[str, Any]]:
    """TTP reports (not withdrawn) that name the system, with its role in each, as `p` may see them."""
    rows = db.execute(
        select(TTPReport, TTPReportSystem.role)
        .join(TTPReportSystem, TTPReportSystem.ttp_report_id == TTPReport.id)
        .where(TTPReportSystem.system_id.in_(ids), TTPReport.status != TTPStatus.WITHDRAWN)
        .order_by(TTPReport.number, TTPReportSystem.role)
    ).all()
    roles: dict[str, str] = {}  # each report once, with its first role
    reports: list[TTPReport] = []
    for t, role in rows:
        if t.id in roles or not (p.is_intel or p.in_workspace(t.workspace_id) or p.is_client):
            continue
        roles[t.id] = role
        reports.append(t)
    return [{**ref, "role": roles[t.id]} for t, ref in zip(reports, ttp_refs(db, reports), strict=True)]


def system_hub(db: Session, p: Principal, requested: System) -> dict[str, Any]:
    """The system panel for `requested` (or the system it was merged into)."""
    s = canonical(db, requested)
    ids = members(db, s)
    out = systems_out(db, [s])[0]
    out["requested_id"] = requested.id
    out["runs_on"] = _runs_on(db, s)
    out["guests"] = _guests(db, ids)
    ident_ids = [i["observable_id"] for i in out["identifiers"]]
    out["investigations"], out["event_count"] = _investigations(db, p, s, ids, ident_ids=ident_ids)
    out["ttp_reports"] = _ttp_reports(db, p, ids)
    return out


def _vetted(db: Session, event_ids: Sequence[str]) -> set[str]:
    """The events a pending or accepted version cites."""
    cited = (
        select(VersionRef.ref_id)
        .join(Version, Version.id == VersionRef.version_id)
        .where(VersionRef.ref_type == EVENT_REF, VersionRef.ref_id.in_(event_ids), Version.state.in_(VETTING_STATES))
    )
    return set(db.scalars(cited).all()) if event_ids else set()


def system_events(db: Session, p: Principal, s: System) -> SystemEventsOut:
    """Chronological events on `s` (canonical) and its merged aliases, as `p` may see them; events
    no version has vetted yet are marked in progress."""
    ids = members(db, s)
    live = db.scalars(
        select(Event)
        .join(Investigation, Investigation.id == Event.investigation_id)
        .where(
            Investigation.workspace_id == s.workspace_id,
            Investigation.status != InvestigationStatus.MERGED,
            investigation_clause(p, ApiScope.EVENTS_READ),
            _on_system(db, s, ids),
        )
        .order_by(Event.created_at, Event.id)  # events at one time stay in this order (the sort below is stable)
    ).all()
    ctx = load_event_context(db, list(live))
    invs = (
        {
            i.id: i
            for i in db.scalars(
                select(Investigation).where(Investigation.id.in_({e.investigation_id for e in live}))
            ).all()
        }
        if live
        else {}
    )
    vetted = _vetted(db, [e.id for e in live])
    out: list[dict[str, Any]] = []
    for e in live:
        inv = invs.get(e.investigation_id)
        out.append(
            {
                **event_dict(e, *ctx),
                "vetted": e.id in vetted,
                "in_progress": e.id not in vetted,
                "investigation": {"id": inv.id, "number": inv.number, "title": inv.title} if inv else None,
            }
        )
    out.sort(key=lambda e: (e.get("occurred_at") is None, e.get("occurred_at") or ""))
    return {"system": {"id": s.id, "label": s.label, "band": s.band, "role": s.role}, "events": out}
