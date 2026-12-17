"""The timeline: creating, editing and deleting events, resolving their endpoints and observables,
and suggesting events from text.

An event body is a plain mapping (the API takes it as JSON); `EventField` names its keys. A TTP
report under review freezes the events it cites for the team.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timezone
from enum import StrEnum
from http import HTTPStatus
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict

from ..cop.containment import activity_changed
from ..core.audit import audit
from ..core.models import PrincipalKind
from ..core.principal import Principal
from ..db import utcnow
from ..environment import systems as sys_service
from ..environment.containment import compromised
from ..environment.models import System
from ..observables import service as obs_service
from ..realtime import publish
from ..ttp.models import UNDER_REVIEW, TTPReport, TTPReportEvent
from .cards import known_names, notify_overlaps, post_card, post_record
from .checks import CHECK_HOLDS_NO_EVENTS
from .event_ends import ENDPOINT_TYPES
from .evidence import promote_evidence
from .guards import is_read_only, require_postable, touch
from .models import (
    CONFIDENCE,
    EVENT_KINDS,
    PRECISIONS,
    AuthorRole,
    Card,
    CardKind,
    CreatedVia,
    Event,
    EventKind,
    Evidence,
    Investigation,
    Precision,
)
from .suggestions import EventSuggestion, suggest_events

DESCRIPTION_MAX_CHARS: Final = 5000
# Cards whose content becomes evidence behind an event made from them.
EVIDENCE_CARD_KINDS: Final = frozenset({CardKind.EXCERPT, CardKind.NOTE, CardKind.IMAGE, CardKind.FILE, CardKind.QUERY})


class EventField(StrEnum):
    """The keys an event body may carry. `destination`, `actor` and `observable_ids` are the v1
    spellings of `target`, `principal` and `observables`."""

    OCCURRED_AT = "occurred_at"
    PRECISION = "precision"
    KIND = "kind"
    SOURCE = "source"
    TARGET = "target"
    DESTINATION = "destination"
    PRINCIPAL = "principal"
    ACTOR = "actor"
    OBSERVABLES = "observables"
    OBSERVABLE_IDS = "observable_ids"
    DESCRIPTION_ANALYST = "description_analyst"
    DESCRIPTION_MANAGEMENT = "description_management"
    EVIDENCE_IDS = "evidence_ids"
    CONFIDENCE = "confidence"
    CARD_ID = "card_id"


class EndpointSpec(TypedDict, total=False):
    """An event's source, target, principal or observable as the event body gives it: a system
    or observable id, or an observable {type, value} (`kind` is the v1 spelling of `type`)."""

    system_id: str
    observable_id: str
    type: str
    kind: str
    value: str
    subtype: str | None


@dataclass(frozen=True)
class _EventEdit:
    """An event being written, with the request's session and principal and its board."""

    db: Session
    p: Principal
    inv: Investigation
    ev: Event


# ---- reading the body ---------------------------------------------------------------------


def parse_time(v: object) -> datetime | None:
    """Parse a time from a request: ISO 8601 (a trailing `Z` allowed) or a datetime; empty means
    unknown. A time without a zone is UTC.

    Raises:
        HTTPException: 422 for anything else.
    """
    if v is None or (isinstance(v, str) and not v):
        return None
    if isinstance(v, datetime):
        return v
    s = str(v).strip().replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(s)
    except ValueError as e:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY,
            f'"{v}" is not a time BlueMeld can read; write it in ISO 8601, such as 2026-09-20T10:00:00Z',
        ) from e
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _named_observable(spec: EndpointSpec) -> tuple[str, str] | None:
    """The observable {type, value} a spec names, or None when either is missing."""
    type_ = spec.get("type") or spec.get("kind")
    value = (spec.get("value") or "").strip()
    return (type_, value) if type_ and value else None


def resolve_endpoint(db: Session, p: Principal, inv: Investigation, spec: EndpointSpec | str | None) -> str | None:
    """The system an event's source or target names: a {system_id}, or an observable
    {type, value} that names a system (confirmed on the board unless it is closed).

    Raises:
        HTTPException: 422 for a system outside the workspace, or an observable type that
            cannot name a system.
    """
    if not spec:
        return None
    if isinstance(spec, str):
        spec = {"system_id": spec}
    if spec.get("system_id"):
        return _system_in_workspace(db, inv, spec["system_id"])
    named = _named_observable(spec)
    if named is None:
        return None
    type_, value = named
    if type_ not in ENDPOINT_TYPES:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, "Source and target must be a system, or an ip, host, domain, or url"
        )
    s = sys_service.resolve_system(db, inv.workspace_id, type_, value, p=p)
    if not is_read_only(inv):
        obs_service.confirm(db, p, inv, type_=type_, value=value)
    return s.id


def _system_in_workspace(db: Session, inv: Investigation, system_id: str) -> str:
    s = db.get(System, system_id)
    if not s or s.workspace_id != inv.workspace_id:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That system is not in this workspace")
    return sys_service.canonical(db, s).id


def _resolve_observable(db: Session, p: Principal, inv: Investigation, spec: EndpointSpec | str | None) -> str | None:
    """The observable a principal or observable spec names; confirmed on the board unless it is
    closed."""
    if not spec:
        return None
    if isinstance(spec, str):
        spec = {"observable_id": spec}
    if spec.get("observable_id"):
        return obs_service.get_in_workspace(db, inv.workspace_id, spec["observable_id"]).id
    named = _named_observable(spec)
    if named is None:
        return None
    type_, value = named
    subtype = spec.get("subtype")
    if not is_read_only(inv):
        return obs_service.confirm(db, p, inv, type_=type_, value=value, subtype=subtype).link.observable_id
    return obs_service.get_or_create(db, inv.workspace_id, type_, value, subtype=subtype).id


def check_evidence_ids(db: Session, inv: Investigation, ids: Iterable[str] | None) -> list[str]:
    """The given evidence ids, each checked to be on this board, without repeats.

    Raises:
        HTTPException: 422 naming the first id that is not.
    """
    out = []
    for i in ids or []:
        ev = db.get(Evidence, i)
        if not ev or ev.investigation_id != inv.id:
            raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, f"Evidence {i} is not on this board")
        out.append(ev.id)
    return list(dict.fromkeys(out))


# ---- applying the body, field by field ----------------------------------------------------


def _apply_time(edit: _EventEdit, data: Mapping[str, Any]) -> None:
    """The time and its precision: no time is precision `unknown`, and a time is never `unknown`
    (one given without a precision, or with `unknown`, is precise to the second unless the event
    already had a precision)."""
    ev = edit.ev
    if EventField.OCCURRED_AT in data:
        ev.occurred_at = parse_time(data.get(EventField.OCCURRED_AT))
    precision = data.get(EventField.PRECISION)
    if precision and precision not in PRECISIONS:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, f"The precision must be one of {', '.join(PRECISIONS)}")
    if ev.occurred_at is None:
        ev.precision = Precision.UNKNOWN
    elif precision and precision != Precision.UNKNOWN:
        ev.precision = precision
    elif ev.precision in (None, Precision.UNKNOWN):
        ev.precision = Precision.SECOND


def _apply_kind(edit: _EventEdit, data: Mapping[str, Any]) -> None:
    kind = data.get(EventField.KIND)
    if kind:
        if kind not in EVENT_KINDS:
            raise HTTPException(
                HTTPStatus.UNPROCESSABLE_ENTITY, f"The event kind must be one of {', '.join(EVENT_KINDS)}"
            )
        edit.ev.kind = kind


def _apply_source(edit: _EventEdit, data: Mapping[str, Any]) -> None:
    if EventField.SOURCE in data:
        edit.ev.source_system_id = resolve_endpoint(edit.db, edit.p, edit.inv, data.get(EventField.SOURCE))


def _apply_target(edit: _EventEdit, data: Mapping[str, Any]) -> None:
    if EventField.TARGET in data or EventField.DESTINATION in data:
        spec = data.get(EventField.TARGET, data.get(EventField.DESTINATION))
        edit.ev.target_system_id = resolve_endpoint(edit.db, edit.p, edit.inv, spec)


def _apply_principal(edit: _EventEdit, data: Mapping[str, Any]) -> None:
    if EventField.PRINCIPAL in data or EventField.ACTOR in data:
        spec = data.get(EventField.PRINCIPAL, data.get(EventField.ACTOR))
        edit.ev.principal_observable_id = _resolve_observable(edit.db, edit.p, edit.inv, spec)


def _apply_observables(edit: _EventEdit, data: Mapping[str, Any]) -> None:
    if EventField.OBSERVABLE_IDS not in data and EventField.OBSERVABLES not in data:
        return
    ids: list[str] = []
    for spec in data.get(EventField.OBSERVABLES) or data.get(EventField.OBSERVABLE_IDS) or []:
        oid = _resolve_observable(edit.db, edit.p, edit.inv, spec)
        if oid:
            ids.append(oid)
    edit.ev.observable_ids = list(dict.fromkeys(ids))


def _apply_descriptions(edit: _EventEdit, data: Mapping[str, Any]) -> None:
    if EventField.DESCRIPTION_ANALYST in data:
        edit.ev.description_analyst = (data.get(EventField.DESCRIPTION_ANALYST) or "")[:DESCRIPTION_MAX_CHARS]
    if EventField.DESCRIPTION_MANAGEMENT in data:
        text = data.get(EventField.DESCRIPTION_MANAGEMENT)
        edit.ev.description_management = text[:DESCRIPTION_MAX_CHARS] if text else None


def _apply_evidence(edit: _EventEdit, data: Mapping[str, Any]) -> None:
    if EventField.EVIDENCE_IDS in data:
        edit.ev.evidence_ids = check_evidence_ids(edit.db, edit.inv, data.get(EventField.EVIDENCE_IDS))


def _apply_confidence(edit: _EventEdit, data: Mapping[str, Any]) -> None:
    confidence = data.get(EventField.CONFIDENCE)
    if confidence is None:
        return
    if confidence not in CONFIDENCE:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, f"The confidence must be one of {', '.join(CONFIDENCE)}")
    edit.ev.confidence = confidence


# In this order: the precision depends on the time, and endpoints are confirmed in body order.
_APPLIERS: Final[tuple[Callable[[_EventEdit, Mapping[str, Any]], None], ...]] = (
    _apply_time,
    _apply_kind,
    _apply_source,
    _apply_target,
    _apply_principal,
    _apply_observables,
    _apply_descriptions,
    _apply_evidence,
    _apply_confidence,
)


def _apply_fields(edit: _EventEdit, data: Mapping[str, Any]) -> None:
    """Write the fields the body carries onto the event; the others are left as they are."""
    for apply in _APPLIERS:
        apply(edit, data)
    edit.ev.updated_at = utcnow()


# ---- frozen events ------------------------------------------------------------------------


def event_frozen_by(db: Session, ev: Event) -> str | None:
    """The TTP report under review that cites the event, freezing it for the team."""
    row = db.scalar(
        select(TTPReport)
        .join(TTPReportEvent, TTPReportEvent.ttp_report_id == TTPReport.id)
        .where(TTPReportEvent.event_id == ev.id, TTPReport.status.in_(UNDER_REVIEW))
    )
    return row.id if row else None


def require_event_editable(db: Session, inv: Investigation, ev: Event) -> None:
    """Refuse a change to an event on a closed board, or one a TTP report under review cites.

    Raises:
        HTTPException: 409 in either case.
    """
    require_postable(inv)
    if event_frozen_by(db, ev):
        raise HTTPException(
            HTTPStatus.CONFLICT, "A TTP report under review cites this event; it is frozen until the report comes back"
        )


# ---- creating, editing, deleting ----------------------------------------------------------


def create_event(
    db: Session,
    p: Principal,
    inv: Investigation,
    data: Mapping[str, Any],
    *,
    created_via: str = CreatedVia.MANUAL,
    allow_locked: bool = False,
) -> Event:
    """Add an event to the timeline, with an event card on the stream. An event made from a card
    has that card's content as evidence behind it. A new edge on the map is announced, and so is
    any board the event's systems newly overlap.

    Args:
        db: The request's session; the caller commits.
        p: Who records the event.
        inv: The board.
        data: The event body (`EventField`); a missing time means unknown.
        created_via: How the event was made (`CreatedVia`).
        allow_locked: Record the event on a closed board too, with its card (an executed action
            request records its containment on the board it was raised from, closed or not).

    Raises:
        HTTPException: 409 when the board is merged, or closed (unless allowed); 422 for a bad
            field.
    """
    if not allow_locked:
        require_postable(inv)
    ev = Event(
        investigation_id=inv.id,
        created_by=p.id if p.kind != PrincipalKind.SYSTEM else None,
        created_via=created_via,
    )
    edit = _EventEdit(db, p, inv, ev)
    card_id = data.get(EventField.CARD_ID)
    if card_id:
        data = _from_card(edit, data, card_id)
    _apply_fields(edit, {EventField.OCCURRED_AT: data.get(EventField.OCCURRED_AT), **data})
    db.add(ev)
    db.flush()
    ev_card = (post_record if allow_locked else post_card)(
        db,
        p,
        inv,
        kind=CardKind.EVENT,
        body=ev.description_analyst,
        meta={"event_id": ev.id},
        role=AuthorRole.SYSTEM if p.kind == PrincipalKind.SYSTEM else None,
    )
    ev_card.event_id = ev.id
    if ev.source_system_id or ev.target_system_id:
        notify_overlaps(db, p, inv, system_ids=[i for i in (ev.source_system_id, ev.target_system_id) if i])
    publish(db, f"ws:{inv.workspace_id}", "map", investigation_id=inv.id)
    _tell_other_maps(db, inv, _compromises(ev))
    touch(db, inv, "events", event_id=ev.id)
    return ev


def _compromises(ev: Event) -> set[str]:
    """The system the event compromises, if any."""
    landed = compromised(ev.kind, ev.source_system_id, ev.target_system_id)
    return {landed} if landed else set()


def _tell_other_maps(db: Session, inv: Investigation, system_ids: set[str]) -> None:
    """What compromises a contained system ends its containment, on other teams' maps and the COP too."""
    if system_ids:
        activity_changed(db, inv, system_ids)


def _from_card(edit: _EventEdit, data: Mapping[str, Any], card_id: str) -> Mapping[str, Any]:
    """Tie the event to the card it is made from; the card's content (promoted to evidence if it
    is not already) is added to the event's evidence.

    Raises:
        HTTPException: 422 when the card is not on the board, or is a check.
    """
    card = edit.db.get(Card, card_id)
    if not card or card.investigation_id != edit.inv.id:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That card is not on this board")
    if card.kind == CardKind.CHECK:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, CHECK_HOLDS_NO_EVENTS)
    ev = edit.ev
    ev.card_id = card.id
    if ev.created_via == CreatedVia.MANUAL:
        ev.created_via = CreatedVia.CARD
    if not _is_evidence_source(card):
        return data
    evid = (
        edit.db.get(Evidence, card.evidence_id)
        if card.evidence_id
        else promote_evidence(edit.db, edit.p, edit.inv, card)
    )
    ids = list(data.get(EventField.EVIDENCE_IDS) or [])
    if evid and evid.id not in ids:
        ids.append(evid.id)
    return {**data, EventField.EVIDENCE_IDS: ids}


def _is_evidence_source(card: Card) -> bool:
    """Whether a card's content can stand behind an event: it is evidence already, or a team card
    with text."""
    return bool((card.kind in EVIDENCE_CARD_KINDS and card.body.strip()) or card.evidence_id)


def update_event(db: Session, p: Principal, inv: Investigation, ev: Event, *, changes: Mapping[str, Any]) -> Event:
    """The team edits an event; a moved edge is announced on the map.

    Raises:
        HTTPException: 409 when the board is closed or a TTP report under review cites the
            event; 422 for a bad field.
    """
    require_event_editable(db, inv, ev)
    before = (ev.source_system_id, ev.target_system_id)
    was, at = _compromises(ev), ev.occurred_at
    _apply_fields(_EventEdit(db, p, inv, ev), changes)
    if (_compromises(ev), ev.occurred_at) != (was, at):
        _tell_other_maps(db, inv, was | _compromises(ev))
    if (ev.source_system_id, ev.target_system_id) != before:
        publish(db, f"ws:{inv.workspace_id}", "map", investigation_id=inv.id)
    touch(db, inv, "events", event_id=ev.id)
    return ev


def update_management_description(
    db: Session, p: Principal, inv: Investigation, ev: Event, *, changes: Mapping[str, Any]
) -> Event:
    """The Intel lead rewrites an event's description for management. Nothing else in `changes`
    is applied, and an event a TTP report under review cites can still be edited."""
    allowed = {k: v for k, v in changes.items() if k == EventField.DESCRIPTION_MANAGEMENT}
    _apply_fields(_EventEdit(db, p, inv, ev), allowed)
    touch(db, inv, "events", event_id=ev.id)
    return ev


def delete_event(db: Session, p: Principal, inv: Investigation, ev: Event) -> None:
    """Delete an event; its cards stay, marked as having lost their event.

    Raises:
        HTTPException: 409 when the event is frozen or on a closed board, or records the
            containment of an executed action request.
    """
    require_event_editable(db, inv, ev)
    if ev.kind == EventKind.CONTAINMENT and ev.action_request_id:
        raise HTTPException(HTTPStatus.CONFLICT, "Containment events are recorded from executed action requests")
    for c in db.scalars(select(Card).where(Card.event_id == ev.id)).all():
        c.meta = {**(c.meta or {}), "event_deleted": True}
        c.event_id = None
    db.execute(delete(TTPReportEvent).where(TTPReportEvent.event_id == ev.id))
    _tell_other_maps(db, inv, _compromises(ev))
    db.delete(ev)
    audit(db, p, "event.deleted", target_type="event", target_id=ev.id, investigation_id=inv.id)
    touch(db, inv, "events")


def suggestions_for(db: Session, inv: Investigation, text: str) -> list[EventSuggestion]:
    """Events the extractor proposes from the text, knowing the workspace's machine names and its
    organization's internal DNS suffixes."""
    names = known_names(db, inv.workspace_id)
    return suggest_events(text, names.hosts, internal_domains=names.internal_domains)
