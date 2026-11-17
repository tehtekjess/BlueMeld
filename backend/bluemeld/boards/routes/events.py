"""Board routes for the timeline: listing, creating, editing and deleting events, and event
suggestions from a card or pasted text."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core.models import AccessMode, ApiScope
from ...core.principal import Principal, current_principal
from ...core.scoping import get_event, get_investigation
from ...db import get_db
from ...reports.assemble import event_dict, load_event_context, sort_events
from ...serialize import names_for
from ...ttp.models import UNDER_REVIEW, TTPReport, TTPReportEvent
from .. import service
from ..checks import CHECK_HOLDS_NO_EVENTS
from ..models import Card, CardKind, Event, Investigation
from ..suggestions import EventSuggestion

router = APIRouter()


def _frozen_events(db: Session, ids: list[str]) -> dict[str, str]:
    """For each event a TTP report under review cites, that report's id."""
    if not ids:
        return {}
    return dict(
        db.execute(
            select(TTPReportEvent.event_id, TTPReport.id)
            .join(TTPReport, TTPReport.id == TTPReportEvent.ttp_report_id)
            .where(TTPReportEvent.event_id.in_(ids), TTPReport.status.in_(UNDER_REVIEW))
        )
        .tuples()
        .all()
    )


def _event_out(db: Session, ev: Event) -> dict[str, Any]:
    ctx = load_event_context(db, [ev])
    return {
        **event_dict(ev, *ctx, names=names_for(db, [ev.created_by])),
        "frozen_by": _frozen_events(db, [ev.id]).get(ev.id),
    }


@router.get("/investigations/{inv_id}/events")
def list_events(
    inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    """The board's timeline: timed events in order, then untimed ones; `frozen_by` names the TTP
    report under review that cites an event."""
    inv = get_investigation(db, p, inv_id, scope=ApiScope.EVENTS_READ)
    events = sort_events(db.scalars(select(Event).where(Event.investigation_id == inv.id)).all())
    ctx = load_event_context(db, events)
    names = names_for(db, [e.created_by for e in events])
    frozen = _frozen_events(db, [e.id for e in events])
    return [{**event_dict(e, *ctx, names=names), "frozen_by": frozen.get(e.id)} for e in events]


@router.post("/investigations/{inv_id}/events", status_code=201)
def create_event(
    inv_id: str,
    body: dict[str, Any] = Body(...),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Body: occurred_at, precision, kind, source/target ({system_id} or an observable
    {type, value}), principal ({observable_id} or {type, value}), observables, description_analyst,
    description_management, evidence_ids, confidence, card_id."""
    inv = get_investigation(db, p, inv_id, AccessMode.TEAM)
    ev = service.create_event(db, p, inv, body)
    db.commit()
    return _event_out(db, ev)


@router.patch("/events/{event_id}")
def patch_event(
    event_id: str,
    body: dict[str, Any] = Body(...),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Edit an event: the team (not while a TTP report under review cites it), or the Intel lead,
    who may only rewrite its description for management while the board is open (409 once it is
    closed or merged)."""
    ev, inv = get_event(db, p, event_id)
    if p.in_workspace(inv.workspace_id):
        service.update_event(db, p, inv, ev, changes=body)
    elif p.is_intel_lead:
        service.require_postable(inv)
        service.update_management_description(db, p, inv, ev, changes=body)
    else:
        raise HTTPException(HTTPStatus.FORBIDDEN, "You are not allowed to do this")
    db.commit()
    return _event_out(db, ev)


@router.delete("/events/{event_id}")
def delete_event(
    event_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """Delete an event (the team); its cards stay. A frozen event, or the containment an
    executed action request recorded, cannot be deleted (409)."""
    ev, inv = get_event(db, p, event_id, AccessMode.TEAM)
    service.delete_event(db, p, inv, ev)
    db.commit()
    return {"ok": True}


class SuggestIn(BaseModel):
    """The text to suggest events from: pasted `text`, or a card on the board."""

    text: str | None = None
    card_id: str | None = None


class SuggestionOut(EventSuggestion):
    """A suggested event, and whether the card already has an event with that description."""

    already_added: bool
    card_id: str | None


def _suggestion_text(db: Session, inv: Investigation, body: SuggestIn) -> str:
    """The text to suggest events from: the text sent, or the card's (422 for a card on another
    board, or a check, which holds no events)."""
    if not body.card_id:
        return body.text or ""
    card = db.get(Card, body.card_id)
    if not card or card.investigation_id != inv.id:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That card is not on this board")
    if card.kind == CardKind.CHECK:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, CHECK_HOLDS_NO_EVENTS)
    return service.card_text(db, card)


@router.post("/investigations/{inv_id}/events/suggest")
def suggest(
    inv_id: str, body: SuggestIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[SuggestionOut]:
    """Events suggested from each timestamped line of the text or card (a pasted email is one
    delivery), marking those already added from this card."""
    inv = get_investigation(db, p, inv_id, AccessMode.TEAM)
    suggestions = service.suggestions_for(db, inv, _suggestion_text(db, inv, body))
    existing = {
        (e.card_id, e.description_analyst)
        for e in db.scalars(select(Event).where(Event.investigation_id == inv.id)).all()
    }
    return [
        {**s, "already_added": (body.card_id, s["description_analyst"]) in existing, "card_id": body.card_id}
        for s in suggestions
    ]
