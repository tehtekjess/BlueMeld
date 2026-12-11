"""A team's plan as one of its investigations shows it (SPEC 2.21): the questions the investigation serves."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Literal

from sqlalchemy import select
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


class PlanParentOut(TypedDict):
    """What a question sits under, in words."""

    kind: Literal["hypothesis", "requirement"]
    text: str


class BoardPlanQuestionOut(PlanQuestionOut):
    """A question an investigation serves: as the plan lists it, with what it sits under in words."""

    under: PlanParentOut


class BoardPlanOut(TypedDict):
    """What an investigation has to do with its team's plan."""

    questions: list[BoardPlanQuestionOut]  # the ones it serves, in the order they are worked
    links: bool  # whether the reader may change which those are


def ser_board_plan(db: Session, p: Principal, ws: Workspace, inv: Investigation) -> BoardPlanOut:
    """The questions on the team's plan that an investigation serves."""
    rows = ser_questions(db, p, ws, question_order.listed(linked_to(db, inv)))
    under = {q["hypothesis_id"] for q in rows if q["hypothesis_id"]}
    texts = db.execute(select(PlanHypothesis.id, PlanHypothesis.text).where(PlanHypothesis.id.in_(under))).tuples()
    words = dict(texts.all())
    return {
        "questions": [{**q, "under": _under(q, words)} for q in rows],
        "links": links.may_link(db, p, ws, inv),
    }


def _under(q: PlanQuestionOut, hypotheses: Mapping[str, str]) -> PlanParentOut:
    """What a question sits under: a hypothesis, whose words are among these, or else a requirement."""
    if q["requirement"] is not None:
        return {"kind": "requirement", "text": q["requirement"]["text"]}
    return {"kind": "hypothesis", "text": hypotheses.get(q["hypothesis_id"] or "", "")}
