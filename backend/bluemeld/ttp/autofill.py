"""Report as TTP: what a new report takes from the events and cards it is made from. The time range,
systems, and evidence come from the events (and the cards' evidence); observables are filed under
the template fields they can be told apart for (From:/To: lines tell a sender from a recipient),
and the rest are general support. An empty behavior and title are written from the events, the behavior
from what people wrote on them."""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.checks import CHECK_NOT_CITED
from ..boards.models import Card, CardKind, Event, Evidence, Investigation, Precision, Technique
from ..boards.service import card_text
from ..boards.suggestions import log_descriptions
from ..environment import systems as sys_service
from ..environment.models import System
from ..observables import taxonomy as tx
from ..observables.models import InvestigationObservable, Observable, ObservableMention
from . import templates
from .constants import FieldKind
from .links import add_event_systems, add_evidence_link
from .models import SystemRole, TTPReport, TTPReportEvent, TTPReportObservable, TTPReportSystem

BEHAVIOR_MAX_CHARS: Final = 2000
# The observable type whose internal addresses are never what an IOC-hinted field asks for.
IP_TYPE: Final = "ip"

# An observable with the text just before its mention on a card ("" when it has no context).
Placement = tuple[Observable, str]


# ---- the selection ------------------------------------------------------------------------


def selected_events(db: Session, inv: Investigation, ids: Sequence[str]) -> list[Event]:
    """The selected events, from any board in the investigation's workspace (422 otherwise)."""
    events: list[Event] = []
    for eid in ids:
        e = db.get(Event, eid)
        if not e or db.get_one(Investigation, e.investigation_id).workspace_id != inv.workspace_id:
            raise HTTPException(422, f"Event {eid} is not on this board")
        events.append(e)
    return events


def selected_cards(db: Session, inv: Investigation, ids: Sequence[str]) -> list[Card]:
    """The selected cards, live ones on this board only, and no checks (422 otherwise)."""
    cards: list[Card] = []
    for cid in ids:
        c = db.get(Card, cid)
        if not c or c.investigation_id != inv.id or c.deleted_at:
            raise HTTPException(422, f"Card {cid} is not on this board")
        if c.kind == CardKind.CHECK:
            raise HTTPException(422, CHECK_NOT_CITED)
        cards.append(c)
    return cards


# ---- time range, events, systems, and evidence --------------------------------------------


def _set_time_range(t: TTPReport, events: Sequence[Event]) -> None:
    """The events' time range, at the precision of the first one."""
    times = [e.occurred_at for e in events if e.occurred_at]
    if times:
        t.first_seen, t.last_seen = min(times), max(times)
        t.precision = next((e.precision for e in events if e.occurred_at == t.first_seen), Precision.SECOND)


def cite_events(db: Session, t: TTPReport, events: Sequence[Event]) -> None:
    """Cite the events: the report's time range (and its precision) and their systems."""
    _set_time_range(t, events)
    for e in dict.fromkeys(events):
        db.add(TTPReportEvent(ttp_report_id=t.id, event_id=e.id))
        db.flush()
        add_event_systems(db, t, e)


def _event_evidence_ids(events: Sequence[Event]) -> list[str]:
    return [i for e in events for i in (e.evidence_ids or [])]


def link_evidence(db: Session, t: TTPReport, events: Sequence[Event], cards: Sequence[Card]) -> None:
    """Link the events' evidence and the cards' evidence that still exists."""
    ev_ids = _event_evidence_ids(events) + [c.evidence_id for c in cards if c.evidence_id]
    for eid in dict.fromkeys(ev_ids):
        if db.get(Evidence, eid):
            add_evidence_link(db, t, eid)
    db.flush()


# ---- observables into template fields -----------------------------------------------------


def file_observables(db: Session, t: TTPReport, events: Sequence[Event], cards: Sequence[Card]) -> None:
    """File the observables into template fields where they can be told apart. Mentions with the
    text before them come first (From:/To: tell sender from recipient), from the selected cards
    and the cards behind the events (where each was made, and the excerpts that are its
    evidence); then the events' own observables."""
    fields = templates.resolve(db, t.org_id, t.attack_id)
    _place(db, t, fields, _card_mentions(db, events, cards) + _event_observables(db, events))


def _evidence_cards(db: Session, events: Sequence[Event]) -> list[str]:
    """The cards the events' evidence was excerpted from."""
    if not events:
        return []
    ev_cards = db.scalars(
        select(Evidence.card_id).where(Evidence.id.in_(_event_evidence_ids(events)), Evidence.card_id.is_not(None))
    ).all()
    return [c for c in ev_cards if c]


def _context_cards(db: Session, events: Sequence[Event], cards: Sequence[Card]) -> list[str]:
    return [c.id for c in cards] + [e.card_id for e in events if e.card_id] + _evidence_cards(db, events)


def _card_mentions(db: Session, events: Sequence[Event], cards: Sequence[Card]) -> list[Placement]:
    context_cards = list(dict.fromkeys(_context_cards(db, events, cards)))
    pairs: list[Placement] = []
    for card_inv in sorted({c.investigation_id for cid in context_cards if (c := db.get(Card, cid))}):
        on_board = [cid for cid in context_cards if db.get_one(Card, cid).investigation_id == card_inv]
        pairs += _card_observables(db, db.get_one(Investigation, card_inv), on_board)
    return pairs


def _card_observables(db: Session, inv: Investigation, card_ids: Sequence[str]) -> list[Placement]:
    """Confirmed observables mentioned on the cards, with the text just before each mention
    (so From:/To: can tell sender from recipient)."""
    confirmed = {
        (o.type, o.value): o
        for _, o in db.execute(
            select(InvestigationObservable, Observable)
            .join(Observable, Observable.id == InvestigationObservable.observable_id)
            .where(InvestigationObservable.investigation_id == inv.id)
        ).all()
    }
    out: list[Placement] = []
    for cid in card_ids:
        card = db.get(Card, cid)
        if card:
            out += _mentions_on(db, card, confirmed)
    return out


def _mentions_on(db: Session, card: Card, confirmed: Mapping[tuple[str, str], Observable]) -> list[Placement]:
    text = card_text(db, card)
    out: list[Placement] = []
    for m in db.scalars(
        select(ObservableMention).where(ObservableMention.card_id == card.id).order_by(ObservableMention.start)
    ).all():
        o = confirmed.get((m.type, m.value))
        if o is not None:
            line_start = text.rfind("\n", 0, m.start) + 1
            out.append((o, text[line_start : m.start]))
    return out


def _event_observables(db: Session, events: Sequence[Event]) -> list[Placement]:
    return [pair for e in events for pair in _observables_of(db, e)]


def _observables_of(db: Session, e: Event) -> list[Placement]:
    """An event's principal and its other observables, without context."""
    pairs: list[Placement] = []
    for oid in [e.principal_observable_id, *(e.observable_ids or [])]:
        o = db.get(Observable, oid) if oid else None
        if o:
            pairs.append((o, ""))
    return pairs


def _place(db: Session, t: TTPReport, fields: Sequence[Mapping[str, Any]], pairs: Sequence[Placement]) -> None:
    """An observable fills one field: the first placement wins, except that a mention with
    context can move one that was only filed as general support."""
    taken: dict[str, int] = {}
    placed: dict[str, TTPReportObservable] = {}
    for o, before in pairs:
        row = placed.get(o.id)
        if row is not None and row.field_key:
            continue
        key = _field_for(fields, o, before, taken)
        if row is not None:
            if key:
                row.field_key = key
                taken[key] = taken.get(key, 0) + 1
            continue
        taken[key] = taken.get(key, 0) + 1
        placed[o.id] = TTPReportObservable(ttp_report_id=t.id, observable_id=o.id, field_key=key)
        db.add(placed[o.id])


def _context_hit(before: str, word: str) -> bool:
    """`From: Accounts <x@y>` (a header line that starts with the word), `mail from=<x@y>`, or
    prose that names the value right after the word (`Email from x@y to a@b`)."""
    tok = before.lower()
    w = re.escape(word)
    return bool(re.match(rf"^\s*{w}\s*:", tok) or re.search(rf"(^|[^a-z]){w}\s*[:=]?\s*[\"'<]?$", tok.rstrip()))


def _accepts(f: Mapping[str, Any], o: Observable) -> bool:
    if f.get("kind") != FieldKind.OBSERVABLE or o.type not in (f.get("types") or []):
        return False
    return not f.get("subtypes") or o.subtype in f["subtypes"]


def _has_room_for(f: Mapping[str, Any], o: Observable, taken: Mapping[str, int]) -> bool:
    """Whether an observable field takes this observable and still has room for it."""
    if not _accepts(f, o):
        return False
    # an internal address is never the C2 or sender an IOC-hinted field asks for
    if o.type == IP_TYPE and f.get("ioc") and not tx.ioc_candidate(IP_TYPE, o.value):
        return False
    return bool(f.get("multiple")) or taken.get(f["key"], 0) == 0


def _field_for(fields: Sequence[Mapping[str, Any]], o: Observable, before: str, taken: Mapping[str, int]) -> str:
    """The template field an observable fills: the one field that accepts its type, or the one
    whose context word leads its line (From: -> sender, To: -> recipients). Otherwise it is
    general support and the drawer offers it as a candidate chip."""
    open_fits = [f for f in fields if _has_room_for(f, o, taken)]
    if not open_fits:
        return ""
    by_context = _named_by_context(open_fits, before)
    if len(by_context) == 1:
        return str(by_context[0]["key"])
    # one field fits: take it, unless the field names its context words and this text has others
    if len(open_fits) == 1 and (not open_fits[0].get("context") or not before.strip()):
        return str(open_fits[0]["key"])
    return ""


# ---- text ---------------------------------------------------------------------------------


def _named_by_context(fits: Sequence[Mapping[str, Any]], before: str) -> list[Mapping[str, Any]]:
    """The fields whose context words lead the text before the mention."""
    return [f for f in fits if any(_context_hit(before, c) for c in f.get("context", []))]


def default_behavior(db: Session, events: Sequence[Event]) -> str:
    """The events' analyst descriptions, joined (for a report created without a behavior). One that only
    repeats the log its event was made from is left out: a report says what happened in words, and the
    log is on its events."""
    logs: dict[str | None, frozenset[str]] = {None: frozenset()}
    for card_id in {e.card_id for e in events if e.card_id}:
        card = db.get(Card, card_id)
        logs[card_id] = log_descriptions(card_text(db, card)) if card else frozenset()
    described = ((e, (e.description_analyst or "").strip()) for e in events)
    return " ".join(d for e, d in described if d and d not in logs[e.card_id])[:BEHAVIOR_MAX_CHARS]


def default_title(db: Session, t: TTPReport, tech: Technique) -> str:
    """The technique's name, on the report's first target system when it names one."""
    tgt = next(
        iter(
            db.scalars(
                select(TTPReportSystem)
                .where(TTPReportSystem.ttp_report_id == t.id, TTPReportSystem.role == SystemRole.TARGET)
                .order_by(TTPReportSystem.system_id)
            ).all()
        ),
        None,
    )
    target = sys_service.canonical(db, db.get(System, tgt.system_id)) if tgt else None
    return f"{tech.name} on {target.label}" if target and target.label else f"{tech.name}"
