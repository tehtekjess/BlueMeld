"""The links between a team's questions and its investigations as the API shows them (SPEC 2.21): the investigations
that work each question, and the ones that serve none. Which investigations a reader of the plan is shown is
`access.readable_boards` to say, here and nowhere else."""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence

from sqlalchemy import exists, func, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import TypedDict

from ..boards.models import EDITABLE_STATUSES, Investigation
from ..core.models import Workspace
from ..core.principal import Principal
from ..ttp.models import TTPReport, TTPStatus
from .access import readable_boards
from .models import PlanQuestion, PlanQuestionInvestigation
from .suggested import ItemState


class PlanInvestigationOut(TypedDict):
    """An investigation as a plan names it."""

    id: str
    number: int
    title: str
    status: str  # draft, open or closed


class PlanQuestionInvestigationOut(PlanInvestigationOut):
    """An investigation that works a question or a technical question, with how many TTP reports it has, the withdrawn
    ones left out."""

    ttp_reports: int


def ser_investigation(inv: Investigation) -> PlanInvestigationOut:
    """An investigation as a plan names it."""
    return {"id": inv.id, "number": inv.number, "title": inv.title, "status": inv.status}


def worked_in(
    db: Session, p: Principal, ws: Workspace, question_ids: Collection[str]
) -> dict[str, list[PlanQuestionInvestigationOut]]:
    """The investigations that work each of these questions, by the question's id and in their order, of those the
    reader may open; a question with none is left out."""
    rows = (
        db.execute(
            select(PlanQuestionInvestigation.question_id, Investigation)
            .join(Investigation, Investigation.id == PlanQuestionInvestigation.investigation_id)
            .where(PlanQuestionInvestigation.question_id.in_(question_ids), readable_boards(db, p, ws))
            .order_by(Investigation.number)
        )
        .tuples()
        .all()
    )
    reports = _report_counts(db, {inv.id for _, inv in rows})
    out: dict[str, list[PlanQuestionInvestigationOut]] = {}
    for question_id, inv in rows:
        out.setdefault(question_id, []).append({**ser_investigation(inv), "ttp_reports": reports.get(inv.id, 0)})
    return out


def boards(
    db: Session, p: Principal, ws: Workspace, inv_ids: Collection[str]
) -> dict[str, PlanQuestionInvestigationOut]:
    """These investigations by id, of those the reader may open."""
    found = db.scalars(select(Investigation).where(Investigation.id.in_(inv_ids), readable_boards(db, p, ws))).all()
    reports = _report_counts(db, {inv.id for inv in found})
    return {inv.id: {**ser_investigation(inv), "ttp_reports": reports.get(inv.id, 0)} for inv in found}


def _report_counts(db: Session, inv_ids: Collection[str]) -> Mapping[str, int]:
    """How many TTP reports each of these investigations has, the withdrawn ones left out."""
    counted = (
        select(TTPReport.investigation_id, func.count())
        .where(TTPReport.investigation_id.in_(inv_ids), TTPReport.status != TTPStatus.WITHDRAWN)
        .group_by(TTPReport.investigation_id)
    )
    return dict(db.execute(counted).tuples().all())


def unlinked(db: Session, p: Principal, ws: Workspace) -> list[PlanInvestigationOut]:
    """The team's investigations that are being worked (open, or a draft) and serve no question on its plan, in their
    order, of those the reader may open."""
    linked = exists().where(
        PlanQuestionInvestigation.investigation_id == Investigation.id,
        PlanQuestionInvestigation.question_id == PlanQuestion.id,
        PlanQuestion.state == ItemState.CURRENT,
    )
    rows = db.scalars(
        select(Investigation)
        .where(readable_boards(db, p, ws), Investigation.status.in_(EDITABLE_STATUSES), ~linked)
        .order_by(Investigation.number)
    ).all()
    return [ser_investigation(inv) for inv in rows]


def linked_to(db: Session, inv: Investigation) -> Sequence[PlanQuestion]:
    """The questions on the plan that an investigation is linked to, in no order."""
    return db.scalars(
        select(PlanQuestion)
        .join(PlanQuestionInvestigation, PlanQuestionInvestigation.question_id == PlanQuestion.id)
        .where(PlanQuestionInvestigation.investigation_id == inv.id, PlanQuestion.state == ItemState.CURRENT)
    ).all()
