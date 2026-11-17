"""The board's summary and timeline in the coach's prompt (SPEC 5): what the team has written up, and every event
in order with the evidence it cites, so the coach knows which events have evidence behind them. The team wrote
both, so both are wrapped in <untrusted>, and the events' descriptions count as the team's words for the guard."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Event, Investigation
from ..environment.models import System
from ..observables.models import Observable
from .wrapping import untrusted

# The newest events the timeline lists, the characters it takes at most (the oldest go first), and the longest
# description of one.
MAX_TIMELINE_EVENTS: Final = 100
MAX_TIMELINE_CHARS: Final = 8_000
MAX_EVENT_CHARS: Final = 200
ELLIPSIS: Final = "…"
NO_EVIDENCE: Final = "no evidence"
TIME_FORMAT: Final = "%Y-%m-%d %H:%MZ"


@dataclass(frozen=True)
class Timeline:
    """The timeline block, and the events' descriptions (the team's words)."""

    block: str
    descriptions: list[str]


def summary_block(inv: Investigation) -> str:
    """The board's summary and assessment, as the team wrote them."""
    confidence = f" (confidence {inv.assessment_confidence})" if inv.assessment_confidence else ""
    texts = [("Summary", inv.summary), (f"Assessment{confidence}", inv.assessment)]
    lines = [f"{name}: {text.strip()}" for name, text in texts if text and text.strip()]
    head = "SUMMARY AND ASSESSMENT (the team's own):\n"
    return head + (untrusted("\n".join(lines)) if lines else "(none written yet)")


def timeline(db: Session, inv: Investigation) -> Timeline:
    """Every event on the board, oldest first and those without a time last, each with its id, time, kind,
    hosts, account or process, and the evidence it cites ("no evidence" when none)."""
    events = db.scalars(
        select(Event)
        .where(Event.investigation_id == inv.id)
        .order_by(Event.occurred_at.is_(None), Event.occurred_at, Event.created_at, Event.id)
    ).all()
    beyond = max(len(events) - MAX_TIMELINE_EVENTS, 0)  # older than the newest ones: left out, and counted
    events = list(events)[-MAX_TIMELINE_EVENTS:]
    labels = _labels(db, events)
    principals = _principals(db, events)
    lines = [_event_line(ev, labels, principals) for ev in events]
    head = (
        "TIMELINE (oldest first, events without a time last; each event's id in square brackets, then the evidence "
        f'it cites by id, or "{NO_EVIDENCE}"):\n'
    )
    kept, cut = _within_limit(lines)
    left_out = beyond + cut
    omitted = f"… {left_out} earlier events omitted …\n" if left_out else ""
    block = head + (omitted + untrusted("\n".join(kept)) if kept else "(no events yet)")
    return Timeline(block, [ev.description_analyst for ev in events if ev.description_analyst])


def _labels(db: Session, events: Sequence[Event]) -> dict[str, str]:
    ids = {i for ev in events for i in (ev.source_system_id, ev.target_system_id) if i}
    return {s.id: s.label for s in db.scalars(select(System).where(System.id.in_(ids))).all()}


def _principals(db: Session, events: Sequence[Event]) -> dict[str, str]:
    ids = {ev.principal_observable_id for ev in events if ev.principal_observable_id}
    return {o.id: f"{o.type} {o.value}" for o in db.scalars(select(Observable).where(Observable.id.in_(ids))).all()}


def _event_line(ev: Event, labels: dict[str, str], principals: dict[str, str]) -> str:
    when = ev.occurred_at.strftime(TIME_FORMAT) if ev.occurred_at else "time unknown"
    source = labels.get(ev.source_system_id or "", "-")
    target = labels.get(ev.target_system_id or "", "-")
    who = principals.get(ev.principal_observable_id or "", "-")
    evidence = ", ".join(ev.evidence_ids) if ev.evidence_ids else NO_EVIDENCE
    return f"- [{ev.id}] {when} {ev.kind} from={source} to={target} by={who} | evidence: {evidence} | {_cut(ev)}"


def _cut(ev: Event) -> str:
    """The event's description on one line, cut to `MAX_EVENT_CHARS`."""
    text = " ".join((ev.description_analyst or "").split())
    return text if len(text) <= MAX_EVENT_CHARS else text[: MAX_EVENT_CHARS - 1] + ELLIPSIS


def _within_limit(lines: list[str]) -> tuple[list[str], int]:
    """The newest lines that fit in `MAX_TIMELINE_CHARS`, oldest first, and how many older ones were left out."""
    kept: list[str] = []
    size = 0
    for line in reversed(lines):
        size += len(line) + 1
        if size > MAX_TIMELINE_CHARS and kept:
            break
        kept.append(line)
    return list(reversed(kept)), len(lines) - len(kept)
