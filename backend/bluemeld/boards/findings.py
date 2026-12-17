"""Add findings: what a search or a tool found, pasted with where it came from.

`preview_findings` reads the text for the values and events it holds, and says of each value
whether the board already has it, whether it names one of the team's systems, whether it is too
common to signal anything, and whether a value like it is usually an IOC.

`save_findings` then saves it all at once: the search as a query card (with the time
span it searched and a link to it, when given), the output as an excerpt card (replying to the query)
that becomes evidence, the chosen values tagged with that evidence, and the chosen events, each made
from the card. A search that found nothing is a check instead (`checks`).

Saving is all or nothing: the caller commits once, and when any part is refused nothing is saved
(the bytes stored for the evidence are deleted when the transaction ends without a commit,
`evidence._discard_uncommitted`). Live updates go out with that commit.
"""

from __future__ import annotations

import re
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and these shapes are returned
# by routes (boards/routes/findings.py).
from typing_extensions import TypedDict

from ..core.principal import Principal
from ..core.request_errors import InputError
from ..environment.known_systems import known_system_names
from ..observables import taxonomy as tx
from ..observables.internal_names import is_own_name
from ..observables.models import InvestigationObservable, Observable
from ..serialize import iso
from .adjacency import workspace_noise
from .cards import EXTRACT_MAX_CHARS, confirm_observable, known_names, post_card
from .events import EventField, create_event
from .evidence import CAPTION_MAX_CHARS, RAW_TEXT_MAX_CHARS, TEXT_MIME, guess_evidence_type, promote_evidence
from .extractor import extract_observables, unique_observables
from .guards import require_postable
from .models import Card, CardKind, Event, EvidenceType, Investigation
from .searches import Search, search_meta
from .suggestions import EventSuggestion, suggest_events

# The most events and values one save takes (one event's are `constants.MAX_EVENT_VALUES`), and the
# longest texts.
MAX_FINDING_EVENTS: Final = 200
MAX_FINDING_VALUES: Final = 500
SOURCE_MAX_CHARS: Final = 120
TEXT_MAX_CHARS: Final = RAW_TEXT_MAX_CHARS

# The guessed caption: what the evidence is, by its type.
_WHAT: Final[Mapping[str, str]] = {
    EvidenceType.EMAIL: "Email",
    EvidenceType.EDR: "EDR output",
    EvidenceType.SIEM_QUERY: "Search results",
    EvidenceType.LOG: "Log excerpt",
    EvidenceType.NOTE: "Notes",
}
_WHAT_ELSE: Final = "Pasted output"
_RE_SUBJECT_LINE = re.compile(r"(?mi)^subject:[ \t]*(\S[^\n]*)$")
# An ISO time as the API writes it, cut to the minute: "2026-10-01T10:00".
_MINUTE_CHARS: Final = 16
_DATE_CHARS: Final = 10
NO_TEXT: Final = "Paste what you found"
NO_SOURCE: Final = "Say where you found this"
SEARCH_WITHOUT_QUERY: Final = "Give the search you ran: the time span and the link belong to its query card"


class PreviewValue(TypedDict):
    """A value found in the text, and what the board and the workspace already know of it."""

    type: str
    subtype: str | None
    value: str
    on_board: bool  # the board has confirmed it already
    known_system: bool  # it names one of the team's own systems, one in blue space
    common: bool  # marked common, or on so many boards that it signals nothing (adjacency noise)
    ioc_candidate: bool  # a value of this kind is usually an IOC, and this one is not the organization's own


class FindingsPreview(TypedDict):
    """What the text holds: its values, the events its timestamped lines suggest, and the type and
    caption its evidence would get."""

    observables: list[PreviewValue]
    events: list[EventSuggestion]
    evidence_type: str
    caption: str


class FindingValue(TypedDict):
    """A value to tag, and whether to flag it as an IOC."""

    type: str
    subtype: str | None
    value: str
    ioc: bool


@dataclass(frozen=True)
class Findings:
    """What `save_findings` saves. A caption of None is the guessed one; each event is an event
    body (`events.EventField`) without a card or evidence. The search details go on the query card,
    so they need a query."""

    source: str
    text: str
    query: str = ""
    search: Search = Search()
    caption: str | None = None
    values: Sequence[FindingValue] = ()
    events: Sequence[Mapping[str, Any]] = ()


class SavedFindings(TypedDict):
    """What `save_findings` made."""

    card_id: str
    query_card_id: str | None
    evidence_id: str
    observable_ids: list[str]
    event_ids: list[str]


# ---- the preview --------------------------------------------------------------------------


def preview_findings(db: Session, inv: Investigation, text: str, *, source: str = "") -> FindingsPreview:
    """The values and suggested events in the text, the evidence type it would be saved as, and a
    caption for it. Nothing is saved."""
    names = known_names(db, inv.workspace_id)
    found = extract_observables(text[:EXTRACT_MAX_CHARS], names.hosts, internal_domains=names.internal_domains)
    values = unique_observables(found)
    events = suggest_events(text, names.hosts, limit=MAX_FINDING_EVENTS, internal_domains=names.internal_domains)
    evidence_type = _evidence_type(text)
    return {
        "observables": _described(db, inv, values, names.internal_domains),
        "events": events,
        "evidence_type": evidence_type,
        "caption": guess_caption(text, evidence_type, [e["occurred_at"] for e in events], source=source),
    }


def _evidence_type(text: str) -> str:
    """The type the text's evidence gets when its excerpt card is promoted (`promote_evidence`)."""
    return guess_evidence_type(None, TEXT_MIME, text, CardKind.EXCERPT)


def _described(
    db: Session, inv: Investigation, values: Sequence[tuple[str, str | None, str]], internal_domains: Sequence[str]
) -> list[PreviewValue]:
    """Each value, with what the board and the workspace know of it (`PreviewValue`)."""
    pairs = [(t, v) for t, _, v in values]
    rows = _workspace_observables(db, inv.workspace_id, pairs)
    on_board = _on_board(db, inv, [o.id for o in rows.values()])
    noise = workspace_noise(db, inv.workspace_id) if rows else set()
    systems = known_system_names(db, inv.workspace_id, pairs)
    out: list[PreviewValue] = []
    for t, st, v in values:
        o = rows.get((t, v))
        out.append(
            {
                "type": t,
                "subtype": st,
                "value": v,
                "on_board": o is not None and o.id in on_board,
                "known_system": (t, v) in systems,
                "common": o is not None and (o.common or o.id in noise),
                "ioc_candidate": tx.ioc_candidate(t, v) and not is_own_name(t, v, internal_domains),
            }
        )
    return out


def _workspace_observables(
    db: Session, ws_id: str, pairs: Collection[tuple[str, str]]
) -> dict[tuple[str, str], Observable]:
    """The workspace's observables for these (type, value) pairs, by pair."""
    if not pairs:
        return {}
    wanted = set(pairs)
    rows = db.scalars(
        select(Observable).where(Observable.workspace_id == ws_id, Observable.value.in_({v for _, v in wanted}))
    ).all()
    return {(o.type, o.value): o for o in rows if (o.type, o.value) in wanted}


def _on_board(db: Session, inv: Investigation, observable_ids: Collection[str]) -> set[str]:
    """Which of the observables the board has confirmed."""
    if not observable_ids:
        return set()
    return set(
        db.scalars(
            select(InvestigationObservable.observable_id).where(
                InvestigationObservable.investigation_id == inv.id,
                InvestigationObservable.observable_id.in_(observable_ids),
            )
        ).all()
    )


def guess_caption(text: str, evidence_type: str, times: Sequence[str], *, source: str = "") -> str:
    """A caption for pasted output: what it is and where it came from, then an email's subject, or
    how many lines it has and the times they span ("Log excerpt from Splunk: 12 lines, 2026-10-01
    10:00 to 10:05 UTC")."""
    what = _WHAT.get(evidence_type, _WHAT_ELSE)
    source = source.strip()
    head = f"{what} from {source}" if source and source.lower() != what.lower() else what
    subject = _RE_SUBJECT_LINE.search(text) if evidence_type == EvidenceType.EMAIL else None
    if subject:
        return f'{head}: "{subject.group(1).strip()}"'[:CAPTION_MAX_CHARS]
    lines = sum(1 for line in text.splitlines() if line.strip())
    detail = f"{lines} line" if lines == 1 else f"{lines} lines"
    span = _span(times)
    return f"{head}: {detail}{', ' + span if span else ''}"[:CAPTION_MAX_CHARS]


def _span(times: Sequence[str]) -> str:
    """The minutes the times (ISO, in UTC) span: "2026-10-01 10:00 to 10:05 UTC"; "" for none."""
    if not times:
        return ""
    first, last = (t[:_MINUTE_CHARS].replace("T", " ") for t in (min(times), max(times)))
    if first == last:
        return f"{first} UTC"
    if first[:_DATE_CHARS] == last[:_DATE_CHARS]:
        last = last[_DATE_CHARS + 1 :]
    return f"{first} to {last} UTC"


# ---- saving -------------------------------------------------------------------------------


def save_findings(db: Session, p: Principal, inv: Investigation, f: Findings) -> SavedFindings:
    """Save findings on the board in one transaction: the query card (when there is a query, with the
    source as its platform and the search details), the excerpt card replying to it with
    `meta.source`, its promotion to evidence, the values tagged with that evidence (flagged as IOCs
    as the organization's IOC mode has a hunter's flag count), and the events, each made from the
    card. With no caption given, the guessed one spans the events' times as saved, in UTC. The
    caller commits.

    Raises:
        InputError: No text, or no source; search details without a query, or a bad time span or
            link (422).
        HTTPException: 409 when the board is merged or closed; 422 for a value or event the board
            would refuse on its own (an event's message says which).
    """
    require_postable(inv)
    source = _checked_source(f)
    query_card, card = _post_cards(db, p, inv, f, source=source)
    evidence = promote_evidence(db, p, inv, card, caption=(f.caption or "")[:CAPTION_MAX_CHARS])
    observable_ids = [_tag(db, p, inv, v, evidence_id=evidence.id) for v in f.values]
    events = [_event(db, p, inv, e, card_id=card.id, number=n) for n, e in enumerate(f.events, 1)]
    if f.caption is None:
        times = [iso(e.occurred_at) for e in events if e.occurred_at]
        evidence.caption = guess_caption(f.text, evidence.evidence_type, times, source=source)
    return {
        "card_id": card.id,
        "query_card_id": query_card.id if query_card else None,
        "evidence_id": evidence.id,
        "observable_ids": list(dict.fromkeys(observable_ids)),
        "event_ids": [e.id for e in events],
    }


def _checked_source(f: Findings) -> str:
    """Where the findings were found, trimmed.

    Raises:
        InputError: Findings without text, or without a source.
    """
    if not f.text.strip():
        raise InputError(NO_TEXT)
    source = f.source.strip()
    if not source:
        raise InputError(NO_SOURCE)
    return source


def _post_cards(db: Session, p: Principal, inv: Investigation, f: Findings, *, source: str) -> tuple[Card | None, Card]:
    """The query card (none without a query) and the excerpt card replying to it.

    Raises:
        InputError: Search details without a query, or a bad time span or link.
    """
    query_card = None
    search = search_meta(f.search)
    if f.query.strip():
        query_card = post_card(db, p, inv, f.query, kind=CardKind.QUERY, meta={"platform": source, **search})
    elif search:
        raise InputError(SEARCH_WITHOUT_QUERY)
    reply_to_id = query_card.id if query_card else None
    card = post_card(db, p, inv, f.text, kind=CardKind.EXCERPT, reply_to_id=reply_to_id, meta={"source": source})
    return query_card, card


def _tag(db: Session, p: Principal, inv: Investigation, v: FindingValue, *, evidence_id: str) -> str:
    """Confirm a value on the board with the evidence behind it, flagged when asked (as the tag
    menu does); returns its observable's id."""
    link = confirm_observable(
        db,
        p,
        inv,
        type_=v["type"],
        value=v["value"],
        subtype=v.get("subtype"),
        evidence_ids=[evidence_id],
        ioc=v.get("ioc", False),
    )
    return link.observable_id


def _event(
    db: Session, p: Principal, inv: Investigation, spec: Mapping[str, Any], *, card_id: str, number: int
) -> Event:
    """Make an event from the card; a refusal names the event by its place in the list.

    Raises:
        HTTPException: as `events.create_event` does, its message starting "Event {number}: ".
    """
    try:
        return create_event(db, p, inv, {**spec, EventField.CARD_ID: card_id})
    except HTTPException as e:  # create_event still refuses with HTTPException: keep its status, name the event
        if not isinstance(e.detail, str):
            raise
        raise HTTPException(e.status_code, f"Event {number}: {e.detail}") from e
