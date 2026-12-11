"""A team's questions as the API shows them, each with the change waiting for approval on it and the investigations
that work it (SPEC 2.21)."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import TypedDict

from ..core.models import Workspace
from ..core.principal import Principal
from ..requirements.models import LIVE_STATUSES, Requirement
from ..serialize import iso, names_for
from . import rows as plan_rows
from . import suggested
from .link_views import PlanQuestionInvestigationOut, worked_in
from .models import PlanQuestion, PlanQuestionStatus
from .questions import QuestionField
from .views import PlanItemOut, PlanPerson, person, ser_item


class PlanQuestionChangeOut(TypedDict):
    """A change suggested to a question, waiting for approval: what it would set, null for what it leaves alone. One
    that moves the question sets one of the two ids."""

    id: str
    text: str | None
    hypothesis_id: str | None
    requirement_id: str | None
    by: PlanPerson
    at: str | None


class PlanQuestionRequirementOut(TypedDict):
    """The requirement a question sits straight under."""

    id: str
    text: str
    on_list: bool  # false once the requirement has closed


class PlanQuestionAnswerOut(TypedDict):
    """A question's answer: the current one, or while the question is reopened, the earlier one."""

    text: str
    by: PlanPerson
    at: str | None


class PlanQuestionReopenedOut(TypedDict):
    """Why a question was said not to be actually answered."""

    why: str
    by: PlanPerson
    at: str | None


class PlanQuestionOut(PlanItemOut):
    """A question on a team's plan, or suggested and waiting for approval."""

    text: str
    # what it sits under: a hypothesis or a requirement; the other is null
    hypothesis_id: str | None
    requirement: PlanQuestionRequirementOut | None
    level: str
    status: str
    owner: PlanPerson | None
    answer: PlanQuestionAnswerOut | None
    reopened: PlanQuestionReopenedOut | None
    rows: int  # the technical questions on its investigation plan
    rows_answered: int  # how many of them are answered
    rows_started: int  # how many are answered, or have a query that has been started
    change: PlanQuestionChangeOut | None
    investigations: list[PlanQuestionInvestigationOut]  # the ones that work it, of those the reader may open


@dataclass(frozen=True)
class _Beside:
    """What is read for several questions at once: who they name, the requirements they sit under, how far their
    technical questions have come, and the investigations that work each."""

    names: Mapping[str, str]
    requirements: Mapping[str, Requirement]
    rows: Mapping[str, plan_rows.RowCounts]
    investigations: Mapping[str, list[PlanQuestionInvestigationOut]]


def _beside(db: Session, p: Principal, ws: Workspace, rows: Sequence[PlanQuestion]) -> _Beside:
    people = [who for q in rows for who in (q.created_by, q.decided_by, q.owner_id, q.answered_by, q.reopened_by)]
    under = {q.requirement_id for q in rows if q.requirement_id}
    requirements = db.scalars(select(Requirement).where(Requirement.id.in_(under))).all()
    return _Beside(
        names=names_for(db, people),
        requirements={r.id: r for r in requirements},
        rows=plan_rows.counts(db, [q.id for q in rows]),
        investigations=worked_in(db, p, ws, [q.id for q in rows]),
    )


def _ser_change(change: PlanQuestion, beside: _Beside) -> PlanQuestionChangeOut:
    return {
        "id": change.id,
        "text": change.text if QuestionField.TEXT in change.change_fields else None,
        "hypothesis_id": change.hypothesis_id,
        "requirement_id": change.requirement_id,
        "by": person(beside.names, change.created_by),
        "at": iso(change.created_at),
    }


def _ser_requirement(q: PlanQuestion, beside: _Beside) -> PlanQuestionRequirementOut | None:
    r = beside.requirements.get(q.requirement_id or "")
    return {"id": r.id, "text": r.text, "on_list": r.status in LIVE_STATUSES} if r else None


def _ser_answer(q: PlanQuestion, beside: _Beside) -> PlanQuestionAnswerOut | None:
    if q.answered_at is None:
        return None
    return {"text": q.answer, "by": person(beside.names, q.answered_by), "at": iso(q.answered_at)}


def _ser_reopened(q: PlanQuestion, beside: _Beside) -> PlanQuestionReopenedOut | None:
    if q.status != PlanQuestionStatus.REOPENED:
        return None
    return {"why": q.reopened_why, "by": person(beside.names, q.reopened_by), "at": iso(q.reopened_at)}


def _ser_question(q: PlanQuestion, change: PlanQuestion | None, beside: _Beside) -> PlanQuestionOut:
    rows = beside.rows.get(q.id, plan_rows.RowCounts())
    return {
        **ser_item(beside.names, q),
        "text": q.text,
        "hypothesis_id": q.hypothesis_id,
        "requirement": _ser_requirement(q, beside),
        "level": q.level,
        "status": q.status,
        "owner": person(beside.names, q.owner_id) if q.owner_id else None,
        "answer": _ser_answer(q, beside),
        "reopened": _ser_reopened(q, beside),
        "rows": rows.rows,
        "rows_answered": rows.answered,
        "rows_started": rows.started,
        "change": _ser_change(change, beside) if change else None,
        "investigations": beside.investigations.get(q.id, []),
    }


def ser_questions(db: Session, p: Principal, ws: Workspace, rows: Sequence[PlanQuestion]) -> list[PlanQuestionOut]:
    """The team's questions (not the changes suggested to them) as this reader sees them, each with the change waiting
    on it and the investigations that work it."""
    changes = suggested.waiting_changes(db, PlanQuestion, [q.id for q in rows])
    beside = _beside(db, p, ws, [*rows, *changes.values()])
    return [_ser_question(q, changes.get(q.id), beside) for q in rows]
