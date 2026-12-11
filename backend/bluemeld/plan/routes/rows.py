"""Plan routes: a question's investigation plan, its technical questions, the investigation each is worked in, what came
of their queries with the cards it cites, and their answers (SPEC 2.21)."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ...core.models import Workspace
from ...core.principal import Principal, current_principal
from ...db import get_db
from ...serialize import OkOut
from .. import row_cards, row_results, row_work, rows, suggested
from ..access import get_plan_workspace, get_question, get_row, get_step
from ..link_fields import PlanLinksIn
from ..row_content import RowContent, SourceContent, StepContent
from ..row_models import PlanRow
from ..row_views import PlanRowOut, PlanRowsOut, ser_investigation_plan, ser_rows
from .fields import RowId

router = APIRouter()


class PlanStepIn(BaseModel):
    """A query or an action. One that has an `id` is stored already and keeps its result, whatever is sent here; a new
    one may come with its result."""

    id: RowId | None = None
    what: str
    looking_for: str = ""
    outcome: str | None = None
    note: str | None = None

    def content(self) -> StepContent:
        """The step, as the service takes it."""
        return StepContent(self.what, self.looking_for, id=self.id, outcome=self.outcome, note=self.note)


class PlanSourceIn(BaseModel):
    """A source, with its queries and actions in order. One that has an `id` is stored already."""

    id: RowId | None = None
    name: str
    gap: str = ""
    steps: list[PlanStepIn] = Field(default_factory=list)

    def content(self) -> SourceContent:
        """The source, as the service takes it."""
        return SourceContent(self.name, self.gap, tuple(step.content() for step in self.steps), id=self.id)


class PlanRowIn(BaseModel):
    """A technical question whole: its words, why it is asked, its TTPs (technique ids), and its sources in order."""

    text: str
    why: str = ""
    ttps: list[str] = Field(default_factory=list)
    sources: list[PlanSourceIn] = Field(default_factory=list)

    def content(self) -> RowContent:
        """The technical question, as the service takes it."""
        return RowContent(self.text, self.why, tuple(self.ttps), tuple(source.content() for source in self.sources))


class PlanRowEditIn(PlanRowIn):
    """A technical question whole, as its editor leaves it, with the version it was opened at."""

    version: int


def _out(db: Session, p: Principal, ws: Workspace, row: PlanRow) -> PlanRowOut:
    return ser_rows(db, p, ws, [row])[0]


@router.get("/workspaces/{ws_id}/plan/questions/{pq_id}/rows")
def investigation_plan(
    ws_id: str, pq_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> PlanRowsOut:
    """A question's investigation plan: the question, what it sits under, its technical questions whole, and what the
    reader may do."""
    ws = get_plan_workspace(db, p, ws_id)
    q = get_question(db, ws, pq_id)
    suggested.require_current(q)
    return ser_investigation_plan(db, p, ws, q)


@router.post("/workspaces/{ws_id}/plan/questions/{pq_id}/rows", status_code=201)
def add_plan_row(
    ws_id: str,
    pq_id: str,
    body: PlanRowIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanRowOut:
    """Add a technical question to a question's investigation plan, as its last (the team and the Intel cell)."""
    ws = get_plan_workspace(db, p, ws_id)
    row = rows.add(db, p, ws, get_question(db, ws, pq_id), sent=body.content())
    db.commit()
    return _out(db, p, ws, row)


@router.put("/workspaces/{ws_id}/plan/rows/{row_id}")
def save_plan_row(
    ws_id: str,
    row_id: str,
    body: PlanRowEditIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanRowOut:
    """Save a technical question whole (the team and the Intel cell): the sources, queries and actions that are sent
    with their ids stay, with their results; those sent without are new; and those left out go. 409 when somebody saved
    it, or recorded a result on it, since the `version` that is sent."""
    ws = get_plan_workspace(db, p, ws_id)
    row = get_row(db, ws, row_id)
    rows.save(db, p, ws, row, sent=body.content(), version=body.version)
    db.commit()
    return _out(db, p, ws, row)


@router.delete("/workspaces/{ws_id}/plan/rows/{row_id}")
def remove_plan_row(
    ws_id: str, row_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Remove a technical question, with its sources and their results (the team and the Intel cell)."""
    ws = get_plan_workspace(db, p, ws_id)
    rows.remove(db, p, ws, get_row(db, ws, row_id))
    db.commit()
    return {"ok": True}


class PlanRowAnswerIn(BaseModel):
    """The answer to a technical question; empty to take it back."""

    text: str


@router.put("/workspaces/{ws_id}/plan/rows/{row_id}/answer")
def answer_plan_row(
    ws_id: str,
    row_id: str,
    body: PlanRowAnswerIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanRowOut:
    """Answer a technical question, or take its answer back (the team and the Intel cell)."""
    ws = get_plan_workspace(db, p, ws_id)
    row = get_row(db, ws, row_id)
    row_results.answer(db, p, ws, row, text=body.text)
    db.commit()
    return _out(db, p, ws, row)


class PlanStepResultIn(BaseModel):
    """What came of a query or an action; what is left out, or null, stays as it is."""

    outcome: str | None = None
    note: str | None = None


@router.patch("/workspaces/{ws_id}/plan/steps/{step_id}")
def record_plan_step(
    ws_id: str,
    step_id: str,
    body: PlanStepResultIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanRowOut:
    """Record what came of a query or an action (the team and the Intel cell). Returns the technical question it is
    on."""
    ws = get_plan_workspace(db, p, ws_id)
    step = get_step(db, ws, step_id)
    row = row_results.record(db, p, ws, step, outcome=body.outcome, note=body.note)
    db.commit()
    return _out(db, p, ws, row)


class PlanRowInvestigationIn(BaseModel):
    """The investigation that works a technical question; null for none."""

    investigation_id: RowId | None


@router.put("/workspaces/{ws_id}/plan/rows/{row_id}/investigation")
def work_plan_row(
    ws_id: str,
    row_id: str,
    body: PlanRowInvestigationIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanRowOut:
    """Say which of the question's investigations works a technical question, or that none does (the team and the Intel
    cell). Its results no longer cite the cards of the one that worked it before."""
    ws = get_plan_workspace(db, p, ws_id)
    row = get_row(db, ws, row_id)
    row_work.work_in(db, p, ws, row, inv_id=body.investigation_id)
    db.commit()
    return _out(db, p, ws, row)


@router.put("/workspaces/{ws_id}/plan/steps/{step_id}/cards")
def cite_plan_cards(
    ws_id: str,
    step_id: str,
    body: PlanLinksIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> PlanRowOut:
    """Cite cards as what came of a query or an action, from the investigation that works its technical question, and
    leave others out (the team and the Intel cell). Returns the technical question it is on."""
    ws = get_plan_workspace(db, p, ws_id)
    step = get_step(db, ws, step_id)
    row = row_cards.cite(db, p, ws, step, change=body.change())
    db.commit()
    return _out(db, p, ws, row)
