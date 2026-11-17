"""What a TTP report links to, as its team edits it: systems in their roles, observables (filed
under a template field, or as general support), evidence, and the events it cites. Every edit
here is the team's, on a draft or returned report on an open board (`editing.require_team_edit`)."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from fastapi import HTTPException
from sqlalchemy import delete
from sqlalchemy.orm import Session

from ..boards.models import Event, Evidence, Investigation
from ..core.models import Organization
from ..core.principal import Principal
from ..environment import systems as sys_service
from ..observables import service as obs_service
from ..observables.models import IocAction, Observable
from . import templates
from .constants import SUPPORT_FIELD_KEY, FieldKind
from .editing import require_team_edit, touch_ttp
from .models import (
    SYSTEM_ROLES,
    SystemRole,
    TTPReport,
    TTPReportEvent,
    TTPReportEvidence,
    TTPReportObservable,
    TTPReportSystem,
)

# ---- systems ------------------------------------------------------------------------------


def add_system_link(db: Session, t: TTPReport, system_id: str | None, role: str) -> None:
    """Name a system in a role, once (flushed); a missing system id is ignored."""
    if not system_id:
        return
    if not db.get(TTPReportSystem, (t.id, system_id, role)):
        db.add(TTPReportSystem(ttp_report_id=t.id, system_id=system_id, role=role))
        db.flush()


def add_event_systems(db: Session, t: TTPReport, e: Event) -> None:
    """Name an event's source and target systems (canonical) in those roles."""
    for sid, role in ((e.source_system_id, SystemRole.SOURCE), (e.target_system_id, SystemRole.TARGET)):
        if sid:
            add_system_link(db, t, sys_service.canonical_id(db, sid), role)


def _system_id(db: Session, p: Principal, t: TTPReport, row: Mapping[str, Any]) -> str:
    """The canonical system a row names, by id or by an identifier that is resolved (or added)."""
    if row.get("role") not in SYSTEM_ROLES:
        raise HTTPException(422, "The role must be source, target or affected")
    if row.get("system_id"):
        s = sys_service.canonical(db, sys_service.get_in_workspace(db, t.workspace_id, row["system_id"]))
        return s.id
    type_ = row.get("type") or row.get("kind")
    if type_ and row.get("value"):
        return sys_service.resolve_system(db, t.workspace_id, type_, row["value"], p=p).id
    raise HTTPException(422, "Give a system_id or an identifier {type, value}")


def set_systems(db: Session, p: Principal, t: TTPReport, rows: Sequence[Mapping[str, Any]]) -> None:
    """Replace the report's systems: rows of `{system_id | type + value, role}`. Raises 422 for a
    row with an unknown role or no system."""
    require_team_edit(db, p, t)
    clean = [(_system_id(db, p, t, r), r["role"]) for r in rows]
    db.execute(delete(TTPReportSystem).where(TTPReportSystem.ttp_report_id == t.id))
    db.flush()
    for sid, role in dict.fromkeys(clean):
        db.add(TTPReportSystem(ttp_report_id=t.id, system_id=sid, role=role))
    touch_ttp(db, t)


# ---- observables --------------------------------------------------------------------------


def _observable_for(db: Session, p: Principal, t: TTPReport, data: Mapping[str, Any]) -> Observable:
    """An existing observable of the workspace by id, or one confirmed now on the origin board."""
    if data.get("observable_id"):
        return obs_service.get_in_workspace(db, t.workspace_id, data["observable_id"])
    inv = db.get_one(Investigation, t.investigation_id)
    confirmed = obs_service.confirm(
        db, p, inv, type_=data.get("type") or "", value=data.get("value") or "", subtype=data.get("subtype")
    )
    return db.get_one(Observable, confirmed.link.observable_id)


def _make_room_in_field(db: Session, t: TTPReport, o: Observable, key: str) -> None:
    """Check the observable fits the template field `key`; a single-valued field lets go of its
    current value."""
    f = {f["key"]: f for f in templates.resolve(db, t.org_id, t.attack_id)}.get(key)
    if f is None or f.get("kind") != FieldKind.OBSERVABLE:
        raise HTTPException(422, f"{key} is not an observable field of this template")
    if o.type not in (f.get("types") or []):
        raise HTTPException(422, f"{f['label']} takes {', '.join(f.get('types') or [])}, not {o.type}")
    if not f.get("multiple"):
        db.execute(
            delete(TTPReportObservable).where(
                TTPReportObservable.ttp_report_id == t.id, TTPReportObservable.field_key == key
            )
        )


def add_observable(db: Session, p: Principal, t: TTPReport, data: Mapping[str, Any]) -> Observable:
    """File an observable on the report: an existing one (`observable_id`) or one confirmed from
    `type`, `subtype`, and `value`, under the template field `field_key` (empty for general
    support). Filing it under a field drops its general-support row; `ioc` also flags it.

    Raises:
        HTTPException: 422 when the field is not an observable field of the template or does not
            take the observable's type.
    """
    require_team_edit(db, p, t)
    o = _observable_for(db, p, t, data)
    key = (data.get("field_key") or "").strip()
    if key:
        _make_room_in_field(db, t, o, key)
    db.execute(
        delete(TTPReportObservable).where(
            TTPReportObservable.ttp_report_id == t.id,
            TTPReportObservable.observable_id == o.id,
            TTPReportObservable.field_key == SUPPORT_FIELD_KEY,
        )
    )
    if not db.get(TTPReportObservable, (t.id, o.id, key)):
        db.add(TTPReportObservable(ttp_report_id=t.id, observable_id=o.id, field_key=key))
        db.flush()
    # a team's flag never overrides the Intel cell's decision; the value is still filed (SPEC 2.5)
    if data.get("ioc") and not obs_service.intel_decided(o):
        obs_service.set_ioc(db, p, db.get_one(Organization, t.org_id), o, action=IocAction.FLAG)
    touch_ttp(db, t)
    return o


def remove_observable(db: Session, p: Principal, t: TTPReport, obs_id: str, *, field_key: str | None = None) -> None:
    """Unfile an observable: from one field (`field_key`, "" for general support) or everywhere."""
    require_team_edit(db, p, t)
    q = delete(TTPReportObservable).where(
        TTPReportObservable.ttp_report_id == t.id, TTPReportObservable.observable_id == obs_id
    )
    if field_key is not None:
        q = q.where(TTPReportObservable.field_key == field_key)
    db.execute(q)
    touch_ttp(db, t)


# ---- evidence and events ------------------------------------------------------------------


def add_evidence_link(db: Session, t: TTPReport, evidence_id: str) -> None:
    """Link an evidence item, once (flushed)."""
    if not db.get(TTPReportEvidence, (t.id, evidence_id)):
        db.add(TTPReportEvidence(ttp_report_id=t.id, evidence_id=evidence_id))
        db.flush()


def add_evidence(db: Session, p: Principal, t: TTPReport, ev_id: str) -> None:
    """Link an evidence item from any board in the workspace (422 otherwise)."""
    require_team_edit(db, p, t)
    ev = db.get(Evidence, ev_id)
    inv = db.get(Investigation, ev.investigation_id) if ev else None
    if not ev or not inv or inv.workspace_id != t.workspace_id:
        raise HTTPException(422, f"Evidence {ev_id} is not on this board")
    add_evidence_link(db, t, ev_id)
    touch_ttp(db, t)


def remove_evidence(db: Session, p: Principal, t: TTPReport, ev_id: str) -> None:
    """Unlink an evidence item."""
    require_team_edit(db, p, t)
    db.execute(
        delete(TTPReportEvidence).where(TTPReportEvidence.ttp_report_id == t.id, TTPReportEvidence.evidence_id == ev_id)
    )
    touch_ttp(db, t)


def _widen_time_range(t: TTPReport, e: Event) -> None:
    if not e.occurred_at:
        return
    if not t.first_seen or e.occurred_at < t.first_seen:
        t.first_seen = e.occurred_at
    if not t.last_seen or e.occurred_at > t.last_seen:
        t.last_seen = e.occurred_at


def add_event(db: Session, p: Principal, t: TTPReport, event_id: str) -> None:
    """Cite an event, from this board or an adjacent one in the workspace, with its evidence and
    its source and target systems; the report's time range widens to take it in."""
    require_team_edit(db, p, t)
    e = db.get(Event, event_id)
    inv = db.get(Investigation, e.investigation_id) if e else None
    if not e or not inv or inv.workspace_id != t.workspace_id:
        raise HTTPException(422, "That event is not on this board")
    if not db.get(TTPReportEvent, (t.id, e.id)):
        db.add(TTPReportEvent(ttp_report_id=t.id, event_id=e.id))
        db.flush()
    for eid in e.evidence_ids or []:
        add_evidence_link(db, t, eid)
    add_event_systems(db, t, e)
    _widen_time_range(t, e)
    touch_ttp(db, t)


def remove_event(db: Session, p: Principal, t: TTPReport, event_id: str) -> None:
    """Stop citing an event (its evidence and systems stay)."""
    require_team_edit(db, p, t)
    db.execute(delete(TTPReportEvent).where(TTPReportEvent.ttp_report_id == t.id, TTPReportEvent.event_id == event_id))
    touch_ttp(db, t)
