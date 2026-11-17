"""Requirements as the API shows them: whole to Management and the Intel cell; to the teams, only what is
asked and where it stands."""

from __future__ import annotations

from collections import Counter
from collections.abc import Mapping, Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import TypedDict

from ..core.models import Workspace
from ..linkchart.models import Question, QuestionStatus
from ..serialize import iso, names_for
from .models import Requirement, RequirementAnswer


class RequirementPerson(TypedDict):
    id: str | None
    name: str | None


class RequirementAnswerOut(TypedDict):
    """An answer the Intel cell gave: the current one, or one it replaced."""

    text: str
    confidence: str | None
    by: RequirementPerson
    at: str | None


class QuestionCounts(TypedDict):
    """The questions filed under a requirement: how many, and how many are still open."""

    open: int
    total: int


class RequirementOut(TypedDict):
    """A requirement, whole: Management's and the Intel cell's view."""

    id: str
    text: str
    why: str
    status: str
    answer: RequirementAnswerOut | None
    questions: QuestionCounts
    created_by: RequirementPerson
    created_at: str | None
    updated_at: str | None
    closed_at: str | None


class TeamRequirementOut(TypedDict):
    """A requirement as a team reads it: what is asked, and where it stands."""

    id: str
    text: str
    status: str


class FiledQuestionOut(TypedDict):
    """A question filed under a requirement, and the team it asked."""

    id: str
    text: str
    status: str
    workspace: RequirementPerson
    created_at: str | None
    answered_at: str | None


class RequirementDetailOut(RequirementOut):
    """A requirement with every answer it was given (newest first) and the questions filed under it."""

    answers: list[RequirementAnswerOut]
    filed: list[FiledQuestionOut]


def _person(user_id: str | None, names: Mapping[str, str]) -> RequirementPerson:
    return {"id": user_id, "name": names.get(user_id or "") if user_id else None}


def _current(r: Requirement, names: Mapping[str, str]) -> RequirementAnswerOut | None:
    """The current answer; none until the Intel cell answers."""
    if r.answered_at is None:
        return None
    return {"text": r.answer, "confidence": r.confidence, "by": _person(r.answered_by, names), "at": iso(r.answered_at)}


def _question_counts(db: Session, rows: Sequence[Requirement]) -> dict[str, QuestionCounts]:
    """The questions filed under each requirement, counted."""
    ids = [r.id for r in rows]
    filed = db.execute(select(Question.requirement_id, Question.status).where(Question.requirement_id.in_(ids))).all()
    total = Counter(req_id for req_id, _ in filed)
    still_open = Counter(req_id for req_id, status in filed if status == QuestionStatus.OPEN)
    return {req_id: {"open": still_open[req_id], "total": total[req_id]} for req_id in ids}


def ser_requirements(db: Session, rows: Sequence[Requirement]) -> list[RequirementOut]:
    """Requirements, whole, with their people named and their questions counted."""
    names = names_for(db, [r.created_by for r in rows] + [r.answered_by for r in rows])
    counts = _question_counts(db, rows) if rows else {}
    return [
        {
            "id": r.id,
            "text": r.text,
            "why": r.why,
            "status": r.status,
            "answer": _current(r, names),
            "questions": counts.get(r.id, {"open": 0, "total": 0}),
            "created_by": _person(r.created_by, names),
            "created_at": iso(r.created_at),
            "updated_at": iso(r.updated_at),
            "closed_at": iso(r.closed_at),
        }
        for r in rows
    ]


def ser_for_team(rows: Sequence[Requirement]) -> list[TeamRequirementOut]:
    """Requirements as the teams read them: no answers, no reasons, no people."""
    return [{"id": r.id, "text": r.text, "status": r.status} for r in rows]


def ser_detail(db: Session, r: Requirement) -> RequirementDetailOut:
    """A requirement with its answers, newest first, and the questions filed under it (newest first)."""
    answers = db.scalars(
        select(RequirementAnswer)
        .where(RequirementAnswer.requirement_id == r.id)
        .order_by(RequirementAnswer.answered_at.desc(), RequirementAnswer.id.desc())
    ).all()
    filed = db.scalars(
        select(Question).where(Question.requirement_id == r.id).order_by(Question.created_at.desc(), Question.id.desc())
    ).all()
    names = names_for(db, [a.answered_by for a in answers])
    teams = {
        w.id: w.name for w in db.scalars(select(Workspace).where(Workspace.id.in_({q.workspace_id for q in filed})))
    }
    return {
        **ser_requirements(db, [r])[0],
        "answers": [
            {"text": a.text, "confidence": a.confidence, "by": _person(a.answered_by, names), "at": iso(a.answered_at)}
            for a in answers
        ],
        "filed": [
            {
                "id": q.id,
                "text": q.text,
                "status": q.status,
                "workspace": {"id": q.workspace_id, "name": teams.get(q.workspace_id)},
                "created_at": iso(q.created_at),
                "answered_at": iso(q.answered_at),
            }
            for q in filed
        ],
    }
