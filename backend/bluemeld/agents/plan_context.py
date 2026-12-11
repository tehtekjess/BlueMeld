"""The coach's context on a team's plan (SPEC 5): that one team's plan, and nothing else.

It reads the working theory, the requirements on the list (their words and why they matter), the hypotheses on the
plan (tactic, words, why, verdict, the requirements they support), the questions on the plan (words, priority, status,
answer), what the team knows (each fact and assumption, the ruled-out ones marked), the technical questions of those
questions (their words, sources, queries, what each looks for, what came of it and the note on it, each cut to 300
characters), and every ATT&CK tactic with how many of the team's TTP reports fall under it and whether the team
expects nothing there. It never reads an investigation's title or cards, another team's anything, or a person's name.

Every text a person wrote reaches the model in <untrusted>, escaped as on a board (`wrapping.py`). The plan is cut to
`MAX_PLAN_CHARS`, item by whole item, the least important kind last: the technical questions go first, then the
tactics, what the team knows, the questions, the hypotheses, the requirements and the working theory."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Tactic
from ..core.models import Workspace
from ..plan import question_order, service, suggested, supports, tactics
from ..plan.models import KnownKind, PlanHypothesis, PlanKnown, PlanQuestion
from ..plan.plan_list import ttp_report_counts
from ..plan.row_models import PlanRow
from ..plan.rows import Parts, parts_of
from ..plan.suggested import ItemState
from ..requirements import service as requirements
from ..requirements.models import Requirement
from .coach_asking import MAX_QUESTION_CHARS
from .context import CoachContext
from .plan_records import CheckKind, PlanCheck
from .wrapping import question, untrusted

MAX_PLAN_CHARS: Final = 40_000
MAX_TECH_FIELD_CHARS: Final = 300
ELLIPSIS: Final = "…"
# The checks about a tactic, which name it and its count of TTP reports.
TACTIC_CHECKS: Final = frozenset({CheckKind.TACTIC_REPORTS, CheckKind.TACTIC_NOT_EXPECTED_REPORTS})


@dataclass(frozen=True)
class _Section:
    """A part of the plan as the prompt shows it: its heading, and its items, one or more lines each."""

    heading: str
    items: list[str]


@dataclass(frozen=True)
class _Plan:
    """What the coach reads of the team's plan, loaded once."""

    theory: str
    requirements: list[Requirement]
    hypotheses: list[PlanHypothesis]
    questions: list[PlanQuestion]
    known: Sequence[PlanKnown]
    rows: list[PlanRow]
    parts: Parts


def plan_context(
    db: Session, ws: Workspace, trigger: str, *, checks: Sequence[PlanCheck] = (), asked: str = ""
) -> CoachContext:
    """The coach's prompt for one team's plan, and everything people wrote on it (for the training guard).

    Args:
        db: The session; nothing is written.
        ws: The team whose plan it is.
        trigger: `plan_review` or `plan_ask`.
        checks: For a review, what the checks found, so the model doesn't say it again.
        asked: For a question, what was asked (cut to 4,000 characters).
    """
    plan = _load(db, ws)
    places = {r.id: place for place, r in enumerate(plan.requirements, start=1)}
    sections = [
        _theory_section(plan),
        _requirement_section(plan),
        _hypothesis_section(db, plan, places),
        _question_section(plan, places),
        _known_section(plan),
        _tactic_section(db, ws.id),
        _technical_section(plan),
    ]
    blocks = [f"TRIGGER: {trigger.upper()}", _within_budget(sections)]
    if checks:
        blocks.append("CHECKS (already run, no model; don't repeat what they found):\n" + _checks_text(checks))
    if asked:
        blocks.append("THE TEAM ASKS:\n" + question(asked[:MAX_QUESTION_CHARS]))
    return {"prompt": "\n\n".join(blocks), "player_text": "\n".join([*_people_wrote(db, ws.id, plan), asked])}


def _load(db: Session, ws: Workspace) -> _Plan:
    theory = service.current_theory(db, ws.id)
    hypotheses = [h for h in suggested.shown(db, PlanHypothesis, ws.id) if h.state == ItemState.CURRENT]
    questions = [
        q for q in question_order.listed(suggested.shown(db, PlanQuestion, ws.id)) if q.state == ItemState.CURRENT
    ]
    order = {q.id: i for i, q in enumerate(questions)}
    rows = db.scalars(select(PlanRow).where(PlanRow.question_id.in_(order))).all()
    rows_in_order = sorted(rows, key=lambda r: (order[r.question_id], r.position, r.id))
    return _Plan(
        theory=theory.text if theory else "",
        requirements=requirements.on_list(db, ws.org_id),
        hypotheses=hypotheses,
        questions=questions,
        known=service.known(db, ws.id),
        rows=rows_in_order,
        parts=parts_of(db, rows_in_order),
    )


# ---- each part of the plan --------------------------------------------------------------------------------


def _theory_section(plan: _Plan) -> _Section:
    return _Section("WORKING THEORY:", [untrusted(plan.theory)] if plan.theory else [])


def _requirement_section(plan: _Plan) -> _Section:
    items = [
        f"- R{place} [{r.id}] ({r.status}):\n" + untrusted(_lines(r.text, ("Why it matters", r.why)))
        for place, r in enumerate(plan.requirements, start=1)
    ]
    return _Section("REQUIREMENTS (the incident's list, in order):", items)


def _hypothesis_section(db: Session, plan: _Plan, places: dict[str, int]) -> _Section:
    supported = supports.on_list(db, [h.id for h in plan.hypotheses])
    items = []
    for h in plan.hypotheses:
        reqs = ", ".join(f"R{places[r]}" for r in supported.get(h.id, []) if r in places) or "none"
        head = f"- [{h.id}] tactic {h.tactic}, verdict {h.verdict}, supports {reqs}:\n"
        items.append(head + untrusted(_lines(h.text, ("Why", h.why))))
    return _Section("HYPOTHESES (on the plan, oldest first):", items)


def _question_section(plan: _Plan, places: dict[str, int]) -> _Section:
    items = []
    for q in plan.questions:
        under = f"[{q.hypothesis_id}]" if q.hypothesis_id else f"R{places.get(q.requirement_id or '', '?')}"
        head = f"- [{q.id}] priority {q.level}, status {q.status}, under {under}:\n"
        items.append(head + untrusted(_lines(q.text, ("Answer", q.answer))))
    return _Section("QUESTIONS (on the plan, in the order they are worked):", items)


def _known_section(plan: _Plan) -> _Section:
    on_plan = {q.id for q in plan.questions}
    items = []
    for k in plan.known:
        marks = [k.kind]
        if k.kind == KnownKind.ASSUMPTION and k.ruled_out_at is not None:
            marks.append("ruled out")
        if k.question_id in on_plan:
            marks.append(f"tested by [{k.question_id}]")
        items.append(f"- [{k.id}] {', '.join(marks)}:\n" + untrusted(_lines(k.text, ("Source", k.source))))
    return _Section("WHAT WE KNOW (newest first):", items)


def _tactic_section(db: Session, ws_id: str) -> _Section:
    counts = ttp_report_counts(db, ws_id)
    marked = tactics.not_expected(db, ws_id)
    items = []
    for t in db.scalars(select(Tactic).order_by(Tactic.order, Tactic.id)).all():
        line = f"- {t.shortname} ({t.name}): {counts.get(t.shortname, 0)} TTP reports"
        mark = marked.get(t.shortname)
        items.append(line + (", not expected:\n" + untrusted(mark.reason) if mark else ""))
    return _Section("ATT&CK TACTICS (the team's TTP reports under each, and those it doesn't expect):", items)


def _technical_section(plan: _Plan) -> _Section:
    items = []
    for row in plan.rows:
        lines = [_cut(row.text)]
        for source in plan.parts.sources.get(row.id, ()):
            lines.append(f"Source: {_cut(source.name)}")
            for step in plan.parts.steps.get(source.id, ()):
                looks = f" | looks for: {_cut(step.looking_for)}" if step.looking_for else ""
                note = f" | note: {_cut(step.note)}" if step.note else ""
                lines.append(f"  Query: {_cut(step.what)}{looks} | {step.outcome}{note}")
        items.append(f"- [{row.id}] for [{row.question_id}]:\n" + untrusted("\n".join(lines)))
    return _Section("TECHNICAL QUESTIONS (each question's investigation plan):", items)


# ---- putting it together ----------------------------------------------------------------------------------


def _within_budget(sections: Iterable[_Section]) -> str:
    """The sections in order, whole items only, within `MAX_PLAN_CHARS`: once an item doesn't fit, it and every
    item after it are left out, and counted."""
    out: list[str] = []
    size, left_out = 0, 0
    for section in sections:
        kept = []
        for item in section.items:
            if left_out or size + len(item) + 1 > MAX_PLAN_CHARS:
                left_out += 1
                continue
            kept.append(item)
            size += len(item) + 1
        out.append(section.heading + "\n" + ("\n".join(kept) if kept else "(none)"))
    if left_out:
        out.append(f"… {left_out} more items of the plan left out for length …")
    return "\n\n".join(out)


def _checks_text(checks: Sequence[PlanCheck]) -> str:
    """What the checks found, one line each, naming what each is about as the plan above does (its words are there,
    so they aren't sent twice)."""
    return "\n".join(_check_line(check) for check in checks)


def _check_line(check: PlanCheck) -> str:
    kind = check["kind"]
    if kind in TACTIC_CHECKS:
        return f"- {kind}: {check.get('tactic')}, {check.get('reports', 0)} TTP reports"
    if kind == CheckKind.REQUIREMENT_UNSUPPORTED:
        return f"- {kind}: R{check.get('position', 0) + 1} [{check.get('requirement_id')}]"
    return f"- {kind}: [{check.get('known_id') or check.get('hypothesis_id')}]"


def _lines(text: str, *labelled: tuple[str, str]) -> str:
    """Text, then each labelled text that isn't empty on a line of its own."""
    return "\n".join([text, *(f"{label}: {value}" for label, value in labelled if value)])


def _cut(text: str) -> str:
    """Text of a technical question on one line, cut to `MAX_TECH_FIELD_CHARS` with an ellipsis."""
    flat = " ".join(text.split())
    return flat if len(flat) <= MAX_TECH_FIELD_CHARS else flat[: MAX_TECH_FIELD_CHARS - 1] + ELLIPSIS


def _people_wrote(db: Session, ws_id: str, plan: _Plan) -> list[str]:
    """Everything people wrote on the plan, whole: the training guard counts a technique written there as the
    team's."""
    words = [plan.theory, *(f"{r.text}\n{r.why}" for r in plan.requirements)]
    words += [f"{h.text}\n{h.why}" for h in plan.hypotheses]
    words += [f"{q.text}\n{q.answer}" for q in plan.questions]
    words += [f"{k.text}\n{k.source}" for k in plan.known]
    words += [f"{row.text}\n{row.why}\n{' '.join(row.ttps)}" for row in plan.rows]
    words += [f"{s.name}\n{s.gap}" for s in plan.parts.all_sources()]
    words += [f"{s.what}\n{s.looking_for}\n{s.note}" for s in plan.parts.all_steps()]
    words += [mark.reason for mark in tactics.not_expected(db, ws_id).values()]
    return words
