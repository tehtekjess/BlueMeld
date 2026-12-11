"""A team's plan as one of its investigations shows it (SPEC 2.21): the questions the investigation serves, and the
technical questions of theirs that it works."""

from __future__ import annotations

from collections.abc import Collection, Mapping
from typing import Literal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import TypedDict

from ..boards.models import Investigation
from ..core.models import Workspace
from ..core.principal import Principal
from . import links, question_order
from .link_views import linked_to
from .models import PlanHypothesis
from .question_views import PlanQuestionOut, ser_questions
from .row_models import PlanRow, PlanSource, PlanStep


class PlanParentOut(TypedDict):
    """What a question sits under, in words."""

    kind: Literal["hypothesis", "requirement"]
    text: str


class BoardPlanRowOut(TypedDict):
    """A technical question an investigation works."""

    id: str
    text: str
    number: int  # its place on the question's investigation plan, from one
    answered: bool
    outcomes: list[str]  # what has come of each of its queries and actions


class BoardPlanQuestionOut(PlanQuestionOut):
    """A question an investigation serves: as the plan lists it, with what it sits under in words, and the technical
    questions of its investigation plan that the investigation works."""

    under: PlanParentOut
    worked_rows: list[BoardPlanRowOut]


class BoardPlanOut(TypedDict):
    """What an investigation has to do with its team's plan."""

    questions: list[BoardPlanQuestionOut]  # the ones it serves, in the order they are worked
    links: bool  # whether the reader may change which those are


def ser_board_plan(db: Session, p: Principal, ws: Workspace, inv: Investigation) -> BoardPlanOut:
    """The questions on the team's plan that an investigation serves."""
    questions = ser_questions(db, p, ws, question_order.listed(linked_to(db, inv)))
    under = {q["hypothesis_id"] for q in questions if q["hypothesis_id"]}
    texts = db.execute(select(PlanHypothesis.id, PlanHypothesis.text).where(PlanHypothesis.id.in_(under))).tuples()
    words = dict(texts.all())
    worked = _worked(db, inv, [q["id"] for q in questions])
    return {
        "questions": [{**q, "under": _under(q, words), "worked_rows": worked.get(q["id"], [])} for q in questions],
        "links": links.may_link(db, p, ws, inv),
    }


def _worked(db: Session, inv: Investigation, question_ids: Collection[str]) -> dict[str, list[BoardPlanRowOut]]:
    """The technical questions of these questions that an investigation works, by the question's id and in order; a
    question with none is left out."""
    in_order = func.row_number().over(partition_by=PlanRow.question_id, order_by=(PlanRow.position, PlanRow.id))
    placed = (
        select(PlanRow.id, in_order.label("number")).where(PlanRow.question_id.in_(question_ids)).subquery("placed")
    )
    rows = db.execute(
        select(PlanRow, placed.c.number)
        .join(placed, placed.c.id == PlanRow.id)
        .where(PlanRow.investigation_id == inv.id)
        .order_by(placed.c.number)
    ).tuples()
    worked = rows.all()
    outcomes = _outcomes(db, [row.id for row, _ in worked])
    out: dict[str, list[BoardPlanRowOut]] = {}
    for row, number in worked:
        shown: BoardPlanRowOut = {
            "id": row.id,
            "text": row.text,
            "number": number,
            "answered": bool(row.answered_at),
            "outcomes": outcomes.get(row.id, []),
        }
        out.setdefault(row.question_id, []).append(shown)
    return out


def _outcomes(db: Session, row_ids: Collection[str]) -> dict[str, list[str]]:
    """What has come of the queries and actions of these technical questions, in their order, by the technical
    question's id; one with none is left out."""
    found = db.execute(
        select(PlanSource.row_id, PlanStep.outcome)
        .join(PlanStep, PlanStep.source_id == PlanSource.id)
        .where(PlanSource.row_id.in_(row_ids))
        .order_by(PlanSource.position, PlanStep.position)
    ).tuples()
    out: dict[str, list[str]] = {}
    for row_id, outcome in found.all():
        out.setdefault(row_id, []).append(outcome)
    return out


def _under(q: PlanQuestionOut, hypotheses: Mapping[str, str]) -> PlanParentOut:
    """What a question sits under: a hypothesis, whose words are among these, or else a requirement."""
    if q["requirement"] is not None:
        return {"kind": "requirement", "text": q["requirement"]["text"]}
    return {"kind": "hypothesis", "text": hypotheses.get(q["hypothesis_id"] or "", "")}
