"""Requirements as the API shows them: whole to Management and the Intel cell; to the teams, what is asked and
where it stands on the list, and on a team's plan why it matters and the answers for the incident and the team.
Suggestions waiting for approval are listed apart from the list."""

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
    """An answer Management or the Intel cell gave: the current one, or one it replaced; for the incident (no
    `workspace`) or for one team."""

    text: str
    confidence: str | None
    by: RequirementPerson
    at: str | None
    workspace: RequirementPerson | None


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
    # the teams with an answer of their own, by name
    teams_answered: list[RequirementPerson]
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


class SuggestionOut(TypedDict):
    """A requirement suggested and waiting for Management's approval."""

    id: str
    text: str
    why: str
    by: RequirementPerson
    at: str | None


class PlanRequirementOut(TypedDict):
    """A requirement on the list as a team's plan shows it: why it matters, the incident's answer and this team's."""

    id: str
    text: str
    why: str
    status: str
    answer: RequirementAnswerOut | None
    team_answer: RequirementAnswerOut | None


class PlanRequirementsOut(TypedDict):
    """The requirements on a team's plan: the list in order, the suggestions waiting, and what the reader may do."""

    requirements: list[PlanRequirementOut]
    suggestions: list[SuggestionOut]
    # adds a requirement directly, and approves or declines a suggestion (Management); anyone else suggests
    adds: bool
    # answers a requirement, for the incident or for this team (Management and the Intel cell)
    answers: bool


class RequirementDetailOut(RequirementOut):
    """A requirement with every answer it was given (newest first) and the questions filed under it."""

    answers: list[RequirementAnswerOut]
    filed: list[FiledQuestionOut]


def _person(user_id: str | None, names: Mapping[str, str]) -> RequirementPerson:
    return {"id": user_id, "name": names.get(user_id or "") if user_id else None}


def _current(r: Requirement, names: Mapping[str, str]) -> RequirementAnswerOut | None:
    """The incident's current answer; none until it is answered."""
    if r.answered_at is None:
        return None
    return {
        "text": r.answer,
        "confidence": r.confidence,
        "by": _person(r.answered_by, names),
        "at": iso(r.answered_at),
        "workspace": None,
    }


def _answer(a: RequirementAnswer, names: Mapping[str, str], teams: Mapping[str, str]) -> RequirementAnswerOut:
    team: RequirementPerson | None = (
        {"id": a.workspace_id, "name": teams.get(a.workspace_id)} if a.workspace_id else None
    )
    return {
        "text": a.text,
        "confidence": a.confidence,
        "by": _person(a.answered_by, names),
        "at": iso(a.answered_at),
        "workspace": team,
    }


def _team_names(db: Session, ids: set[str | None]) -> dict[str, str]:
    wanted = {i for i in ids if i}
    if not wanted:
        return {}
    return {w.id: w.name for w in db.scalars(select(Workspace).where(Workspace.id.in_(wanted)))}


def _question_counts(db: Session, rows: Sequence[Requirement]) -> dict[str, QuestionCounts]:
    """The questions filed under each requirement, counted."""
    ids = [r.id for r in rows]
    filed = db.execute(select(Question.requirement_id, Question.status).where(Question.requirement_id.in_(ids))).all()
    total = Counter(req_id for req_id, _ in filed)
    still_open = Counter(req_id for req_id, status in filed if status == QuestionStatus.OPEN)
    return {req_id: {"open": still_open[req_id], "total": total[req_id]} for req_id in ids}


def _teams_answered(db: Session, rows: Sequence[Requirement]) -> dict[str, list[RequirementPerson]]:
    """For each requirement, the teams with an answer of their own, by name."""
    pairs = db.execute(
        select(RequirementAnswer.requirement_id, Workspace.id, Workspace.name)
        .join(Workspace, Workspace.id == RequirementAnswer.workspace_id)
        .where(RequirementAnswer.requirement_id.in_([r.id for r in rows]))
        .distinct()
        .order_by(Workspace.name, Workspace.id)
    ).all()
    out: dict[str, list[RequirementPerson]] = {}
    for req_id, ws_id, name in pairs:
        out.setdefault(req_id, []).append({"id": ws_id, "name": name})
    return out


def ser_requirements(db: Session, rows: Sequence[Requirement]) -> list[RequirementOut]:
    """Requirements, whole, with their people named, the teams with answers of their own, and their questions
    counted."""
    names = names_for(db, [r.created_by for r in rows] + [r.answered_by for r in rows])
    counts = _question_counts(db, rows) if rows else {}
    teams = _teams_answered(db, rows) if rows else {}
    return [
        {
            "id": r.id,
            "text": r.text,
            "why": r.why,
            "status": r.status,
            "answer": _current(r, names),
            "teams_answered": teams.get(r.id, []),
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


def ser_suggestions(db: Session, rows: Sequence[Requirement]) -> list[SuggestionOut]:
    """Suggestions waiting for approval, with who suggested each."""
    names = names_for(db, [r.created_by for r in rows])
    return [
        {"id": r.id, "text": r.text, "why": r.why, "by": _person(r.created_by, names), "at": iso(r.created_at)}
        for r in rows
    ]


def ser_for_plan(
    db: Session, rows: Sequence[Requirement], team: Mapping[str, RequirementAnswer]
) -> list[PlanRequirementOut]:
    """The list as a team's plan shows it; `team` holds the team's current answer to each requirement it has one
    for."""
    names = names_for(db, [r.answered_by for r in rows] + [a.answered_by for a in team.values()])
    teams = _team_names(db, {a.workspace_id for a in team.values()})
    out: list[PlanRequirementOut] = []
    for r in rows:
        mine = team.get(r.id)
        out.append(
            {
                "id": r.id,
                "text": r.text,
                "why": r.why,
                "status": r.status,
                "answer": _current(r, names),
                "team_answer": _answer(mine, names, teams) if mine else None,
            }
        )
    return out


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
    asked: set[str | None] = {q.workspace_id for q in filed}
    teams = _team_names(db, asked | {a.workspace_id for a in answers})
    return {
        **ser_requirements(db, [r])[0],
        "answers": [_answer(a, names, teams) for a in answers],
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
