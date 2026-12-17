"""Shared views of board facts: events over systems (with principals and observables),
evidence, and action requests. TTP reports assemble these in `ttp/assemble.py`."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from types import MappingProxyType
from typing import Any, Final, TypeVar

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic (FastAPI response models) accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict

from ..actions.models import ActionRequest, ActionType
from ..boards.models import Event, Evidence, EvidenceKind, Investigation, Precision
from ..environment import systems as sys_service
from ..environment.models import System
from ..observables.fields import ObservableCore, core_fields
from ..observables.models import Observable
from ..serialize import iso

# (systems by canonical id, observables by id, canonical system id map), as `event_dict` takes them
EventContext = tuple[dict[str, System], dict[str, Observable], dict[str, str]]

# Evidence.kind of pasted text (the others are image and file); only text evidence has a body to show.
MAX_EVIDENCE_TEXT_CHARS: Final = 4000
# The key of a text item's body in an evidence dict (and so in a version snapshot).
EVIDENCE_TEXT_KEY: Final = "text"
_NO_NAMES: Final[Mapping[str, str]] = MappingProxyType({})

RowT = TypeVar("RowT")


class SystemRef(TypedDict):
    """A system as an event or report names it."""

    system_id: str
    label: str
    band: str
    kind: str


class ObservableRef(ObservableCore):
    """An observable as an event or report names it, with its taxonomy label and IOC state."""

    observable_id: str


def system_ref(s: System | None) -> SystemRef | None:
    """The system's reference, or None for no system."""
    if not s:
        return None
    return {"system_id": s.id, "label": s.label, "band": s.band, "kind": s.kind}


def obs_ref(o: Observable | None) -> ObservableRef | None:
    """The observable's reference, or None for no observable."""
    if not o:
        return None
    return {"observable_id": o.id, **core_fields(o)}


def _get(rows: Mapping[str, RowT], key: str | None) -> RowT | None:
    return rows.get(key or "")


def _obs_refs(observables: Mapping[str, Observable], ids: Iterable[str]) -> list[ObservableRef]:
    return [r for r in (obs_ref(observables.get(i)) for i in ids) if r]


def _contained(ev: Event, cmap: Mapping[str, str]) -> list[str] | None:
    """The systems the executed action behind the event cut off, each once; None when no action is."""
    if ev.contained_system_ids is None:
        return None
    return list(dict.fromkeys(cmap.get(i, i) for i in ev.contained_system_ids))


def event_dict(
    ev: Event,
    systems: Mapping[str, System],
    observables: Mapping[str, Observable],
    cmap: Mapping[str, str],
    *,
    names: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    """An event as the API shows it, with its systems resolved to their canonical system.

    Args:
        ev: The event.
        systems: Systems by canonical id (the first part of `load_event_context`).
        observables: Observables by id (the second part).
        cmap: Merged system ids to their canonical id (the third part).
        names: User display names by id, for `created_by_name`; without it the name is None.
    """
    src = cmap.get(ev.source_system_id or "", ev.source_system_id)
    tgt = cmap.get(ev.target_system_id or "", ev.target_system_id)
    return {
        "id": ev.id,
        "investigation_id": ev.investigation_id,
        "occurred_at": iso(ev.occurred_at),
        "precision": ev.precision if ev.occurred_at else Precision.UNKNOWN,
        "kind": ev.kind,
        "source": system_ref(_get(systems, src)),
        "target": system_ref(_get(systems, tgt)),
        "source_system_id": src,
        "target_system_id": tgt,
        "principal": obs_ref(_get(observables, ev.principal_observable_id)),
        "observables": _obs_refs(observables, ev.observable_ids or []),
        "description_analyst": ev.description_analyst,
        "description_management": ev.description_management,
        "evidence_ids": list(ev.evidence_ids or []),
        "confidence": ev.confidence,
        "created_via": ev.created_via,
        "card_id": ev.card_id,
        "action_request_id": ev.action_request_id,
        "contained_system_ids": _contained(ev, cmap),
        "created_by": ev.created_by,
        "created_by_name": _get(names or _NO_NAMES, ev.created_by),
        "created_at": iso(ev.created_at),
        "updated_at": iso(ev.updated_at),
    }


def cited_event_dict(
    ev: Event, systems: Mapping[str, System], observables: Mapping[str, Observable], cmap: Mapping[str, str]
) -> dict[str, Any]:
    """The event as a report carries it (`event_dict`): of the systems an isolated range held, only those
    that are its ends, since a version shows Management no other system of the team's map (SPEC 4.15)."""
    e = event_dict(ev, systems, observables, cmap)
    if e["contained_system_ids"] is None:
        return e
    ends = (e["source_system_id"], e["target_system_id"])
    return {**e, "contained_system_ids": [i for i in e["contained_system_ids"] if i in ends]}


def sort_events(events: Iterable[Event]) -> list[Event]:
    """Timed events in time order (ties by creation, then id), then the untimed ones in creation order."""
    timed = sorted([e for e in events if e.occurred_at], key=lambda e: (e.occurred_at, e.created_at, e.id))
    untimed = sorted([e for e in events if not e.occurred_at], key=lambda e: (e.created_at, e.id))
    return timed + untimed


def load_event_context(db: Session, events: Sequence[Event]) -> EventContext:
    """(systems by canonical id, observables by id, canonical map) for `event_dict`."""
    cmap = _canonical_map(db, events)
    return _systems(db, events, cmap), _observables(db, events), cmap


def _canonical_map(db: Session, events: Sequence[Event]) -> dict[str, str]:
    """Merged system ids to their canonical id, across the events' workspaces."""
    cmap: dict[str, str] = {}
    if not events:
        return cmap
    inv_ids = {e.investigation_id for e in events}
    for ws in set(db.scalars(select(Investigation.workspace_id).where(Investigation.id.in_(inv_ids))).all()):
        cmap.update(sys_service.canonical_map(db, ws))
    return cmap


def _systems(db: Session, events: Sequence[Event], cmap: Mapping[str, str]) -> dict[str, System]:
    ids = {cmap.get(i, i) for e in events for i in (e.source_system_id, e.target_system_id) if i}
    if not ids:
        return {}
    return {s.id: s for s in db.scalars(select(System).where(System.id.in_(ids))).all()}


def _observables(db: Session, events: Sequence[Event]) -> dict[str, Observable]:
    ids = {i for e in events for i in ([e.principal_observable_id] + list(e.observable_ids or [])) if i}
    if not ids:
        return {}
    return {o.id: o for o in db.scalars(select(Observable).where(Observable.id.in_(ids))).all()}


def evidence_dict(
    e: Evidence, names: Mapping[str, str], referenced_by: list[str] | None = None, *, include_text: bool = False
) -> dict[str, Any]:
    """Evidence metadata as the API shows it; with `include_text`, the start of a live text item's body."""
    return {
        "id": e.id,
        "investigation_id": e.investigation_id,
        "kind": e.kind,
        "evidence_type": e.evidence_type,
        "filename": e.filename,
        "mime": e.mime,
        "caption": e.caption,
        "sha256": e.sha256,
        "size": e.size,
        "uploaded_by": e.uploaded_by,
        "uploaded_by_name": names.get(e.uploaded_by or ""),
        "created_at": iso(e.created_at),
        "tombstoned": e.tombstoned_at is not None,
        "tombstoned_at": iso(e.tombstoned_at),
        "management_visible": e.management_visible,
        "card_id": e.card_id,
        "referenced_by": referenced_by or [],
        **(_evidence_text(e) if include_text else {}),
    }


def _evidence_text(e: Evidence) -> dict[str, str]:
    if e.kind != EvidenceKind.TEXT or e.tombstoned_at:
        return {}
    return {EVIDENCE_TEXT_KEY: (e.raw_text or "")[:MAX_EVIDENCE_TEXT_CHARS]}


def management_evidence_items(items: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """A version snapshot's evidence as Management sees it, on the version page and in the PDF and
    DOCX exports: only the items the Intel lead marked management-visible and that are not
    tombstoned, never with their raw text."""
    return [
        {k: v for k, v in e.items() if k != EVIDENCE_TEXT_KEY}
        for e in items
        if e.get("management_visible") and not e.get("tombstoned")
    ]


def action_request_dict(a: ActionRequest, atypes: Mapping[str, ActionType]) -> dict[str, Any]:
    """An action request as a report shows it, named by its action type when the type is known."""
    atype = atypes.get(a.action_type_id)
    return {
        "id": a.id,
        "action": atype.label if atype else a.action_type_id,
        "action_key": atype.key if atype else None,
        "target": a.target,
        "target_system_id": a.target_system_id,
        "target_observable_id": a.target_observable_id,
        "ttp_report_id": a.ttp_report_id,
        "scope": a.approved_scope or a.scope,
        "urgency": a.urgency,
        "status": a.status,
        "remediation_id": a.remediation_id,
        "raised_at": iso(a.raised_at),
        "executed_at": iso(a.executed_at),
        "outcome": a.outcome,
        "history": a.history or [],
    }
