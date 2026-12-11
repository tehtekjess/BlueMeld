"""A question's investigation plan as the API shows it (SPEC 2.21): the question, what it sits under, and its technical
questions whole."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import TypedDict

from ..boards.models import Technique
from ..core.models import Workspace
from ..core.principal import Principal
from ..serialize import iso, names_for
from . import rows as plan_rows
from . import service
from .card_views import PlanCardOut, cited
from .hypothesis_views import PlanHypothesisOut, ser_hypotheses
from .link_views import PlanQuestionInvestigationOut, boards
from .models import PlanHypothesis, PlanQuestion
from .question_views import PlanQuestionOut, PlanQuestionRequirementOut, ser_questions
from .row_models import PlanRow, PlanSource, PlanStep
from .views import PlanPerson, person


class PlanTechniqueOut(TypedDict):
    """A technique of ATT&CK that a technical question looks for."""

    id: str  # T1059, T1059.001
    name: str | None  # null for one the server's catalog doesn't hold


class PlanStepOut(TypedDict):
    """A query or an action on a source, and what came of it."""

    id: str
    what: str
    looking_for: str
    outcome: str
    note: str
    by: PlanPerson | None  # who recorded its result last; null before anyone does
    at: str | None
    cards: list[PlanCardOut]  # the ones its result cites, of those the reader may see


class PlanSourceOut(TypedDict):
    """A source a technical question is looked into, with its queries and actions in order."""

    id: str
    name: str
    gap: str  # what is missing from it; empty when nothing is
    steps: list[PlanStepOut]


class PlanRowAnswerOut(TypedDict):
    """The answer to a technical question."""

    text: str
    by: PlanPerson
    at: str | None


class PlanRowOut(TypedDict):
    """A technical question of an investigation plan."""

    id: str
    text: str
    why: str
    ttps: list[PlanTechniqueOut]
    sources: list[PlanSourceOut]
    # the investigation that works it; null when none does, and when one does that the reader may not open
    investigation: PlanQuestionInvestigationOut | None
    answer: PlanRowAnswerOut | None
    version: int  # what saving it sends back


class PlanRowsOut(TypedDict):
    """A question's investigation plan."""

    question: PlanQuestionOut
    # what it sits under: one of the two; the other is null
    hypothesis: PlanHypothesisOut | None
    requirement: PlanQuestionRequirementOut | None
    rows: list[PlanRowOut]
    works: bool  # whether the reader adds and changes rows, and records results
    decides: bool  # whether the reader answers the question, as `GET /plan/list` says
    orders: bool  # whether the reader sets its priority and its owner


@dataclass(frozen=True)
class _Beside:
    """What is read for several rows at once: what is under them, who they name, what their techniques are called,
    and, of those the reader may see, the investigations that work them and the cards their results cite."""

    parts: plan_rows.Parts
    names: Mapping[str, str]
    techniques: Mapping[str, str]
    investigations: Mapping[str, PlanQuestionInvestigationOut]
    cards: Mapping[str, list[PlanCardOut]]


def _beside(db: Session, p: Principal, ws: Workspace, rows: Sequence[PlanRow]) -> _Beside:
    parts = plan_rows.parts_of(db, rows)
    people = [row.answered_by for row in rows] + [step.done_by for step in parts.all_steps()]
    ids = {ttp for row in rows for ttp in row.ttps}
    named = select(Technique.attack_id, Technique.name).where(Technique.attack_id.in_(ids))
    return _Beside(
        parts=parts,
        names=names_for(db, people),
        techniques=dict(db.execute(named).tuples().all()),
        investigations=boards(db, p, ws, {row.investigation_id for row in rows if row.investigation_id}),
        cards=cited(db, p, ws, [row.id for row in rows]),
    )


def _ser_step(step: PlanStep, beside: _Beside) -> PlanStepOut:
    return {
        "id": step.id,
        "what": step.what,
        "looking_for": step.looking_for,
        "outcome": step.outcome,
        "note": step.note,
        "by": person(beside.names, step.done_by) if step.done_by else None,
        "at": iso(step.done_at),
        "cards": beside.cards.get(step.id, []),
    }


def _ser_source(source: PlanSource, beside: _Beside) -> PlanSourceOut:
    return {
        "id": source.id,
        "name": source.name,
        "gap": source.gap,
        "steps": [_ser_step(step, beside) for step in beside.parts.steps.get(source.id, ())],
    }


def _ser_row(row: PlanRow, beside: _Beside) -> PlanRowOut:
    answer: PlanRowAnswerOut | None = (
        {"text": row.answer, "by": person(beside.names, row.answered_by), "at": iso(row.answered_at)}
        if row.answered_at
        else None
    )
    return {
        "id": row.id,
        "text": row.text,
        "why": row.why,
        "ttps": [{"id": ttp, "name": beside.techniques.get(ttp)} for ttp in row.ttps],
        "sources": [_ser_source(source, beside) for source in beside.parts.sources.get(row.id, ())],
        "investigation": beside.investigations.get(row.investigation_id or ""),
        "answer": answer,
        "version": row.version,
    }


def ser_rows(db: Session, p: Principal, ws: Workspace, rows: Sequence[PlanRow]) -> list[PlanRowOut]:
    """The team's technical questions as this reader sees them, each with its sources and their queries and actions.
    It runs as many queries for many as for one."""
    beside = _beside(db, p, ws, rows)
    return [_ser_row(row, beside) for row in rows]


def ser_investigation_plan(db: Session, p: Principal, ws: Workspace, q: PlanQuestion) -> PlanRowsOut:
    """The investigation plan of a question on the team's plan."""
    (question,) = ser_questions(db, p, ws, [q])
    hypothesis = db.get(PlanHypothesis, q.hypothesis_id) if q.hypothesis_id else None
    return {
        "question": question,
        "hypothesis": ser_hypotheses(db, [hypothesis])[0] if hypothesis else None,
        "requirement": question["requirement"],
        "rows": ser_rows(db, p, ws, plan_rows.rows_of(db, q)),
        "works": service.works(p, ws),
        "decides": service.decides(p),
        "orders": service.orders(p, ws),
    }
