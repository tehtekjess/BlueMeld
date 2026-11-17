"""What the offline coach wants to ask about (SPEC 5): each signal from the question or the board names a bank
kind, how much it matters (`Want.score`), why (`Want.reason`, for the exchange log) and the placeholder values it
brings (`placeholders.py`). `offline.py` picks the questions.

The signals, strongest first: the words and values of the investigator's question; what is missing on the board
(the gap checks); a hypothesis that changed lately; the hunt's next step (collect, tag, timeline, report, submit,
as the board's what's-next strip counts them); the newest events' behaviours; the newest observables; and whether
there is a TTP report yet."""

from __future__ import annotations

import ipaddress
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Final

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..boards.extractor import extract_observables
from ..boards.models import AuthorRole, Card, CardKind, CheckOutcome, Event, Evidence, Hypothesis, Investigation
from ..db import utcnow
from ..environment.mapping import INTERNAL_NETS
from ..environment.models import System
from ..observables.constants import BuiltinType
from ..observables.models import InvestigationObservable, Observable
from ..ttp.assemble import key_for
from ..ttp.form import compute_gaps, form
from ..ttp.models import TTPReport, TTPStatus
from .offline_hosts import Hosts
from .placeholders import OBSERVABLE_PLACEHOLDERS, TIME, event_words, time_words


@dataclass(frozen=True)
class Want:
    """A bank kind the coach wants to ask about, how much, why, the placeholder values it brings, and whether
    the question asked for it (rather than the board)."""

    kind: str
    score: int
    reason: str
    values: Mapping[str, str] = field(default_factory=dict)
    asked: bool = False


# How much each signal counts.
ASKED_ABOUT: Final = 100
NAMED_IN_QUESTION: Final = 95
GAP: Final = 70
HYPOTHESIS_CHANGED: Final = 60
NEXT_STEP: Final = 50
RECENT_BEHAVIOUR: Final = 45
RECENT_OBSERVABLE: Final = 40
NEW_BOARD_HOST: Final = 35
TECHNIQUE: Final = 30
RECENT_OBSERVABLES: Final = 4
RECENT_EVENTS: Final = 3
HYPOTHESIS_CHANGE_WINDOW: Final = timedelta(hours=2)
MIN_HYPOTHESES_FOR_CHANGE: Final = 2
# A board with this many cards and no hypothesis is asked for one, even before it has evidence.
CARDS_BEFORE_A_HYPOTHESIS: Final = 3

# The kind a technique question asks: `ttp-verify` once the board has a report, else `ttp-discovery`.
TECHNIQUE_KIND: Final = "technique"
# The step that names the report it is about.
SUBMIT_STEP: Final = "submit"
# Bank kinds for the behaviours an event can show.
BEHAVIOR_KINDS: Final = {
    "persistence": "behavior: persistence-like",
    "movement": "behavior: lateral-like",
    "execution": "behavior: execution-like",
    "exfil": "behavior: exfil-like",
}
# The words of a question that say what it is about, and the kind each asks (`technique` depends on the board).
QUESTION_WORDS: Final[list[tuple[re.Pattern[str], str, str]]] = [
    (
        re.compile(r"persist|scheduled task|schtasks|\bservices?\b|run key|startup|autorun|reboot|\bcron", re.I),
        "behavior: persistence-like",
        "persistence",
    ),
    (
        re.compile(r"lateral|\brdp\b|\bsmb\b|psexec|admin share|\bpivot|moved? to|remote service|winrm", re.I),
        "behavior: lateral-like",
        "lateral movement",
    ),
    (
        re.compile(r"powershell|\bscripts?\b|\bmacros?\b|execut|launch|command line|cmd\.exe|spawn", re.I),
        "behavior: execution-like",
        "execution",
    ),
    (
        re.compile(
            r"exfil|upload|\barchive|\bstag(ed|ing)\b|data (out|left)|\d+\s?[mg]b\b|transfer|7-?zip|\brar\b", re.I
        ),
        "behavior: exfil-like",
        "data leaving",
    ),
    (
        re.compile(r"beacon|\bc2\b|command and control|call(s|ed)? (home|back|out)|callback", re.I),
        "ip (external)",
        "C2",
    ),
    (re.compile(r"phish|attachment|\be-?mails?\b|invoice|\blure", re.I), "email", "phishing"),
    (re.compile(r"\baccounts?\b|credential|password|\blog ?on|\blogin|privilege", re.I), "user", "accounts"),
    (re.compile(r"\bscope|other hosts|spread|how many|anyone else|elsewhere|how far", re.I), "scope", "scope"),
    (re.compile(r"technique|att&?ck|\bttps?\b|mitre|which tactic", re.I), TECHNIQUE_KIND, "techniques"),
    (re.compile(r"\breport|submit|write[- ]?up|ready to|\bsummary", re.I), "report", "the report"),
]
# The hunt's steps (as the what's-next strip counts them), the kind each asks, and its words for the reason.
STEPS: Final = {
    "collect": "collecting evidence",
    "tag": "tagging the values that matter",
    "timeline": "building the timeline",
    "report": "drafting a TTP report",
    "submit": "finishing the report",
}
OPEN_REPORT_STATUSES: Final = frozenset({TTPStatus.DRAFT, TTPStatus.RETURNED})
WITH_MANAGEMENT: Final = frozenset({"with_management", "accepted"})


def step_kind(step: str) -> str:
    """The bank kind of a hunt step: "step: collect"."""
    return f"step: {step}"


def is_internal_ip(value: str) -> bool:
    """Whether an IP observable, an address or a range, lies wholly in one internal block; a value that is
    neither is not shown to be internal."""
    try:
        net = ipaddress.ip_network(value, strict=False)
    except ValueError:
        return False
    first, last = net.network_address, net.broadcast_address
    return any(first.version == block.version and first in block and last in block for block in INTERNAL_NETS)


def observable_kind(type_: str, value: str) -> str:
    """The bank kind an observable asks: its type, an IP split by where it lies."""
    if type_ != BuiltinType.IP:
        return type_
    return "ip (internal)" if is_internal_ip(value) else "ip (external)"


def _values_of(type_: str, value: str) -> dict[str, str]:
    name = OBSERVABLE_PLACEHOLDERS.get(type_)
    return {name: value} if name else {}


# ---- the question ---------------------------------------------------------------------------------


def question_wants(message: str, has_reports: bool) -> list[Want]:
    """What the investigator's question asks about: its words, and the values it names."""
    wants: list[Want] = []
    for pattern, kind, words in QUESTION_WORDS:
        if pattern.search(message):
            if kind == TECHNIQUE_KIND:
                kind = "ttp-verify" if has_reports else "ttp-discovery"
            wants.append(Want(kind, ASKED_ABOUT, f"the question asks about {words}", asked=True))
    for found in extract_observables(message):
        kind = observable_kind(found.type, found.value)
        wants.append(
            Want(
                kind,
                NAMED_IN_QUESTION,
                f"the question names {found.value}",
                _values_of(found.type, found.value),
                asked=True,
            )
        )
    return wants


# ---- the board ------------------------------------------------------------------------------------


@dataclass
class Board:
    """What the signals read of one board, loaded once."""

    inv: Investigation
    observables: list[Observable]
    events: list[Event]
    hypotheses: list[Hypothesis]
    reports: list[TTPReport]
    checks: list[Card]
    evidence: int
    cards: int
    hosts: Hosts

    @classmethod
    def load(cls, db: Session, inv: Investigation, *, also_hosts: Sequence[str] = ()) -> Board:
        """The board's observables and events (newest first), hypotheses, live TTP reports, checks and counts, and
        its hosts' systems (with `also_hosts`, the hosts a question names)."""
        observables = db.scalars(
            select(Observable)
            .join(InvestigationObservable, InvestigationObservable.observable_id == Observable.id)
            .where(InvestigationObservable.investigation_id == inv.id)
            .order_by(InvestigationObservable.added_at.desc(), InvestigationObservable.id.desc())
        ).all()
        events = db.scalars(
            select(Event).where(Event.investigation_id == inv.id).order_by(Event.created_at.desc(), Event.id.desc())
        ).all()
        hypotheses = db.scalars(
            select(Hypothesis)
            .where(Hypothesis.investigation_id == inv.id)
            .order_by(Hypothesis.created_at.desc(), Hypothesis.id.desc())
        ).all()
        reports = db.scalars(
            select(TTPReport)
            .where(TTPReport.investigation_id == inv.id, TTPReport.status != TTPStatus.WITHDRAWN)
            .order_by(TTPReport.number)
        ).all()
        live_cards = select(Card).where(Card.investigation_id == inv.id, Card.deleted_at.is_(None))
        team_cards = live_cards.where(Card.author_role == AuthorRole.INVESTIGATOR)
        checks = db.scalars(
            live_cards.where(Card.kind == CardKind.CHECK).order_by(Card.created_at.desc(), Card.id.desc())
        ).all()
        evidence = db.scalar(
            select(func.count())
            .select_from(Evidence)
            .where(Evidence.investigation_id == inv.id, Evidence.tombstoned_at.is_(None))
        )
        cards = db.scalar(select(func.count()).select_from(team_cards.subquery()))
        host_names = [o.value for o in observables if o.type == BuiltinType.HOST]
        return cls(
            inv,
            list(observables),
            list(events),
            list(hypotheses),
            list(reports),
            list(checks),
            evidence or 0,
            cards or 0,
            Hosts.load(db, inv.workspace_id, [*host_names, *also_hosts], events),
        )

    def step(self) -> str | None:
        """The hunt's next step, as the what's-next strip counts it; None once every step is done."""
        done = {
            "collect": self.evidence > 0,
            "tag": bool(self.observables),
            "timeline": bool(self.events),
            "report": bool(self.reports),
            "submit": bool(self.reports) and not any(r.status in OPEN_REPORT_STATUSES for r in self.reports),
        }
        return next((step for step, finished in done.items() if not finished), None)


def _event_values(db: Session, ev: Event) -> dict[str, str]:
    """The placeholder values an event brings: itself, its time, and its host or account. A time or host the
    event lacks is empty, so a question about the event never takes another's ("the execution event at 14:40"
    when it has no time): a question that needs it is passed over."""
    system_id = ev.source_system_id or ev.target_system_id
    system = db.get(System, system_id) if system_id else None
    host = system.label if system else None
    values = {
        "event": event_words(ev.kind, host),
        "host": host or "",
        TIME: time_words(ev.occurred_at) if ev.occurred_at else "",
    }
    principal = db.get(Observable, ev.principal_observable_id) if ev.principal_observable_id else None
    if principal:
        values.update(_values_of(principal.type, principal.value))
    return values


def default_records(db: Session, board: Board) -> list[dict[str, str]]:
    """What fills a question whose signal brings no value of its own, in order: the newest observable of each
    type, each on its own, then the newest event with a time, with its host or account. A question takes all the
    things it names from one of them (`placeholders.fill_from`), so it never pairs values that don't belong
    together."""
    records: list[dict[str, str]] = []
    named: set[str] = set()
    for o in board.observables:  # newest first, so the first of each type is the newest
        values = _values_of(o.type, o.value)
        if values and not named.intersection(values):
            records.append(values)
            named.update(values)
    timed = next((ev for ev in board.events if ev.occurred_at), None)
    if timed:
        records.append({name: value for name, value in _event_values(db, timed).items() if value})
    return records


def general_values(db: Session, board: Board) -> dict[str, str]:
    """The values any question may pair with anything: the board's first TTP report."""
    return {"report": key_for(db, board.reports[0])} if board.reports else {}


def board_wants(db: Session, board: Board, trigger_open: bool) -> list[Want]:
    """What the board itself asks about: its gaps, a changed hypothesis, the next step, its newest events
    and observables, and techniques."""
    wants = gap_wants(db, board)
    if _hypothesis_changed(board):
        wants.append(Want("hypothesis-change", HYPOTHESIS_CHANGED, "the hypothesis changed in the last two hours"))
    step = board.step()
    if step:
        wants.append(
            Want(step_kind(step), NEXT_STEP, f"the board's next step is {STEPS[step]}", _step_values(db, board, step))
        )
    for i, ev in enumerate(board.events[:RECENT_EVENTS]):
        if ev.kind in BEHAVIOR_KINDS:
            reason = f"a recent event is {ev.kind} activity"
            wants.append(Want(BEHAVIOR_KINDS[ev.kind], RECENT_BEHAVIOUR - i, reason, _event_values(db, ev)))
    for i, o in enumerate(board.observables[:RECENT_OBSERVABLES]):
        reason = f"{o.value} is among the newest observables"
        wants.append(Want(observable_kind(o.type, o.value), RECENT_OBSERVABLE - i, reason, _values_of(o.type, o.value)))
    if trigger_open and not board.observables:
        wants.append(Want("host", NEW_BOARD_HOST, "a new board starts from its hosts"))
    if board.reports:
        wants.append(Want("ttp-verify", TECHNIQUE, "the board has a TTP report to verify"))
    else:
        wants.append(Want("ttp-discovery", TECHNIQUE, "there is no TTP report yet"))
    return wants


def _hypothesis_changed(board: Board) -> bool:
    hyps = board.hypotheses
    return len(hyps) >= MIN_HYPOTHESES_FOR_CHANGE and (utcnow() - hyps[0].created_at) < HYPOTHESIS_CHANGE_WINDOW


def _step_values(db: Session, board: Board, step: str) -> dict[str, str]:
    """The report the submit step is about: the first returned report, else the first draft."""
    if step != SUBMIT_STEP:
        return {}
    open_reports = sorted(
        (r for r in board.reports if r.status in OPEN_REPORT_STATUSES), key=lambda r: r.status != TTPStatus.RETURNED
    )
    return {"report": key_for(db, open_reports[0])} if open_reports else {}


# ---- the gap checks -------------------------------------------------------------------------------


def gap_wants(db: Session, board: Board) -> list[Want]:
    """What is missing on the board, each as a gap kind ("gap: event without evidence"), newest first."""
    wants: list[Want] = []
    for check in (
        _event_without_evidence,
        _event_without_time,
        _event_without_who,
        _host_without_role,
        _check_not_run,
        _no_hypothesis,
        _report_items_open,
        _no_management_summary,
    ):
        want = check(db, board)
        if want is not None:
            wants.append(want)
    return wants


def _event_without_evidence(db: Session, board: Board) -> Want | None:
    ev = next((e for e in board.events if not e.evidence_ids), None)
    if ev is None:
        return None
    values = _event_values(db, ev)
    when = f" at {values[TIME]}" if values[TIME] else ""
    return Want("gap: event without evidence", GAP, f"the event{when} has no evidence", values)


def _event_without_time(db: Session, board: Board) -> Want | None:
    ev = next((e for e in board.events if not e.occurred_at), None)
    if ev is None:
        return None
    return Want("gap: event without time", GAP, "an event has no time", _event_values(db, ev))


def _event_without_who(db: Session, board: Board) -> Want | None:
    ev = next(
        (e for e in board.events if not (e.source_system_id or e.target_system_id or e.principal_observable_id)),
        None,
    )
    if ev is None:
        return None
    return Want("gap: event without host or account", GAP, "an event names no host or account", _event_values(db, ev))


def _host_without_role(_db: Session, board: Board) -> Want | None:
    for o in board.observables:
        if o.type != BuiltinType.HOST:
            continue
        system = board.hosts.systems.get(o.value)
        if system is None or not system.role.strip():
            return Want(
                "gap: host without a role", GAP, f"{o.value} has no role on the Environment page", {"host": o.value}
            )
    return None


def _check_not_run(_db: Session, board: Board) -> Want | None:
    check = next((c for c in board.checks if (c.meta or {}).get("outcome") == CheckOutcome.COULD_NOT_CHECK), None)
    if check is None:
        return None
    meta = check.meta or {}
    source = " ".join(str(meta.get(key) or "").strip() for key in ("platform", "data_source")).strip()
    return Want(
        "gap: check not run", GAP, f"a check of {source or 'a source'} couldn't be run", {"data_source": source}
    )


def _no_hypothesis(_db: Session, board: Board) -> Want | None:
    if board.hypotheses or not (board.evidence or board.cards >= CARDS_BEFORE_A_HYPOTHESIS):
        return None
    return Want("gap: no hypothesis", GAP, "the board has findings but no hypothesis")


def _report_items_open(db: Session, board: Board) -> Want | None:
    for report in board.reports:
        if report.status not in OPEN_REPORT_STATUSES:
            continue
        open_items = compute_gaps(db, report, form(db, report))
        if open_items:
            key = key_for(db, report)
            reason = f"{key} has {len(open_items)} open template items"
            return Want("gap: report items open", GAP, reason, {"report": key, "count": str(len(open_items))})
    return None


def _no_management_summary(_db: Session, board: Board) -> Want | None:
    if (board.inv.management_summary or "").strip() or not any(r.status in WITH_MANAGEMENT for r in board.reports):
        return None
    return Want("gap: no management summary", GAP, "a report is with Management but the management summary is empty")


def hosts_named(message: str) -> list[str]:
    """The hosts the investigator's question names."""
    return [found.value for found in extract_observables(message) if found.type == BuiltinType.HOST] if message else []


def asked_values(wants: Sequence[Want]) -> dict[str, str]:
    """The values the question itself named, which every question may use before the board's own."""
    values: dict[str, str] = {}
    for w in wants:
        if w.score == NAMED_IN_QUESTION:
            values.update(w.values)
    return values
