"""The technical questions of a question's investigation plan (SPEC 2.21): its rows, each written and saved whole.

The team and the Intel cell add, change and remove them. Each of those takes the team's row and the question's first,
as every change to a plan does, so a question keeps to as many rows as it may and takes none once it is off the plan.
What came of a row's queries, and its answer, are in `row_results.py`. Nothing here commits."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from http import HTTPStatus
from typing import Final, NamedTuple, TypeVar

from fastapi import HTTPException
from sqlalchemy import case, delete, exists, func, or_, select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.locks import lock
from ..core.models import Workspace
from ..core.principal import Principal
from ..core.scoping import not_found
from ..db import utcnow
from . import service, suggested
from .access import get_row
from .models import PlanQuestion
from .row_content import RowContent, SourceContent, checked, stored
from .row_models import PlanRow, PlanSource, PlanStep, StepOutcome

# How many technical questions a question may have.
MAX_ROWS: Final = 50

PlanRowPart = PlanSource | PlanStep
PartT = TypeVar("PartT", PlanSource, PlanStep)


# ---- reading ----------------------------------------------------------------------------------------------


def rows_of(db: Session, q: PlanQuestion) -> list[PlanRow]:
    """A question's technical questions, in order."""
    rows = select(PlanRow).where(PlanRow.question_id == q.id).order_by(PlanRow.position, PlanRow.id)
    return list(db.scalars(rows).all())


@dataclass(frozen=True)
class Parts:
    """What sits under some rows, in order: the sources by their row's id, and the steps by their source's."""

    sources: Mapping[str, Sequence[PlanSource]]
    steps: Mapping[str, Sequence[PlanStep]]

    def all_sources(self) -> list[PlanSource]:
        """The sources, whatever row they are on."""
        return [source for each in self.sources.values() for source in each]

    def all_steps(self) -> list[PlanStep]:
        """The steps, whatever source they are on, in the order of the sources."""
        return [step for source in self.all_sources() for step in self.steps.get(source.id, ())]


def parts_of(db: Session, rows: Sequence[PlanRow]) -> Parts:
    """The sources of these rows, and the queries and actions on them."""
    sources: dict[str, list[PlanSource]] = {}
    of_rows = select(PlanSource).where(PlanSource.row_id.in_([row.id for row in rows]))
    for source in db.scalars(of_rows.order_by(PlanSource.position, PlanSource.id)).all():
        sources.setdefault(source.row_id, []).append(source)
    steps: dict[str, list[PlanStep]] = {}
    of_sources = select(PlanStep).where(PlanStep.source_id.in_([s.id for each in sources.values() for s in each]))
    for step in db.scalars(of_sources.order_by(PlanStep.position, PlanStep.id)).all():
        steps.setdefault(step.source_id, []).append(step)
    return Parts(sources, steps)


def parts_under(db: Session, question_ids: Sequence[str]) -> Parts:
    """The sources of every technical question of these questions, and the queries and actions on them: read through
    the questions, so that the statements bind as many values for a plan of 300,000 sources as for one of a few."""
    sources: dict[str, list[PlanSource]] = {}
    of_rows = select(PlanSource).join(PlanRow, PlanRow.id == PlanSource.row_id)
    of_rows = of_rows.where(PlanRow.question_id.in_(question_ids)).order_by(PlanSource.position, PlanSource.id)
    for source in db.scalars(of_rows).all():
        sources.setdefault(source.row_id, []).append(source)
    steps: dict[str, list[PlanStep]] = {}
    of_sources = select(PlanStep).join(PlanSource, PlanSource.id == PlanStep.source_id)
    of_sources = of_sources.join(PlanRow, PlanRow.id == PlanSource.row_id).where(PlanRow.question_id.in_(question_ids))
    for step in db.scalars(of_sources.order_by(PlanStep.position, PlanStep.id)).all():
        steps.setdefault(step.source_id, []).append(step)
    return Parts(sources, steps)


def row_of(db: Session, step: PlanStep) -> PlanRow:
    """The row a query or an action is on."""
    row = db.scalar(
        select(PlanRow).join(PlanSource, PlanSource.row_id == PlanRow.id).where(PlanSource.id == step.source_id)
    )
    if row is None:
        raise not_found("The query or action was not found")
    return row


class RowCounts(NamedTuple):
    """How many technical questions a question has, how many of them are answered, and how many are under way: answered,
    or with a query that has been started."""

    rows: int = 0
    answered: int = 0
    started: int = 0


def counts(db: Session, question_ids: Sequence[str]) -> dict[str, RowCounts]:
    """The counts of each of these questions; one with no technical question is left out."""
    ran = exists().where(
        PlanSource.row_id == PlanRow.id, PlanStep.source_id == PlanSource.id, PlanStep.outcome != StepOutcome.TODO
    )
    started = case((or_(PlanRow.answered_at.is_not(None), ran), 1))
    found = db.execute(
        select(PlanRow.question_id, func.count(), func.count(PlanRow.answered_at), func.count(started))
        .where(PlanRow.question_id.in_(question_ids))
        .group_by(PlanRow.question_id)
    ).tuples()
    return {question_id: RowCounts(*of_question) for question_id, *of_question in found.all()}


# ---- holding one ------------------------------------------------------------------------------------------


def hold_row(db: Session, ws: Workspace, row: PlanRow) -> None:
    """Hold a row until the commit, and read it again: 404 when it, or its question, has left the plan since the
    request read it. (`lock_and_reload` doesn't do: a row that is removed is deleted.)"""
    lock(db, row)
    if db.get(PlanRow, row.id, populate_existing=True) is None:
        raise not_found("The technical question was not found")
    get_row(db, ws, row.id)


# ---- adding, saving and removing one ----------------------------------------------------------------------


def add(db: Session, p: Principal, ws: Workspace, q: PlanQuestion, *, sent: RowContent) -> PlanRow:
    """Add a technical question to a question's investigation plan, as its last.

    Raises:
        HTTPException: 403 for anyone but the team and the Intel cell; 404 when the question is not on the plan; 409
            for a suggested question, or one with as many technical questions as it may have; 422 for what `checked`
            refuses; 404 for a source, query or action that names one already stored.
    """
    service.require_worker(db, p, ws)
    content = checked(sent)
    suggested.hold_current(db, ws, q)
    row = PlanRow(
        org_id=q.org_id,
        question_id=q.id,
        position=_next_place(db, q),
        text=content.text,
        why=content.why,
        ttps=list(content.ttps),
    )
    db.add(row)
    db.flush()
    _set_sources(db, p, row, content.sources, have=Parts({}, {}))
    _record(db, p, ws, "plan.row_added", row=row)
    return row


def _next_place(db: Session, q: PlanQuestion) -> int:
    """The place after a question's last row; 409 when it has as many as it may. Call it with the team's row held."""
    of_question = PlanRow.question_id == q.id
    if (db.scalar(select(func.count()).where(of_question)) or 0) >= MAX_ROWS:
        raise HTTPException(HTTPStatus.CONFLICT, f"Keep to {MAX_ROWS} technical questions: remove one first")
    last = db.scalar(select(func.max(PlanRow.position)).where(of_question))
    return 0 if last is None else last + 1


def save(db: Session, p: Principal, ws: Workspace, row: PlanRow, *, sent: RowContent, version: int) -> None:
    """Save a technical question whole, over the version its editor read. What came of its queries, and its answer,
    stay as they are.

    Raises:
        HTTPException: 403 for anyone but the team and the Intel cell; 404 when the row is gone, or for a source,
            query or action that isn't on it; 409 when it was saved, or a result recorded on it, since `version`; 422
            for what `checked` refuses.
    """
    service.require_worker(db, p, ws)
    content = checked(sent)
    _hold_with_question(db, ws, row)
    if row.version != version:
        raise HTTPException(
            HTTPStatus.CONFLICT, "Somebody saved this technical question meanwhile. See what changed, then save yours"
        )
    parts = parts_of(db, [row])
    before = stored(row, parts.sources.get(row.id, ()), parts.steps)
    if content == before:
        return
    row.text, row.why, row.ttps = content.text, content.why, list(content.ttps)
    _set_sources(db, p, row, content.sources, have=parts)
    row.version += 1
    _record(db, p, ws, "plan.row_changed", row=row)


def _hold_with_question(db: Session, ws: Workspace, row: PlanRow) -> None:
    """Take the team's row, the question's and then this one, as a change to the plan does."""
    suggested.hold_current(db, ws, db.get_one(PlanQuestion, row.question_id))
    hold_row(db, ws, row)


def remove(db: Session, p: Principal, ws: Workspace, row: PlanRow) -> None:
    """Take a technical question off a question's investigation plan, with its sources and their results.

    Raises:
        HTTPException: 403 for anyone but the team and the Intel cell; 404 when it is gone.
    """
    service.require_worker(db, p, ws)
    _hold_with_question(db, ws, row)
    _record(db, p, ws, "plan.row_removed", row=row)
    db.delete(row)  # the database deletes what is under it
    db.flush()


def _record(db: Session, p: Principal, ws: Workspace, action: str, *, row: PlanRow) -> None:
    """Audit what was done with a row, and tell those who read the plan."""
    audit(db, p, action, target_type="plan_row", target_id=row.id, workspace_id=ws.id, question_id=row.question_id)
    service.announce(db, ws.id)


# ---- what is under it ---------------------------------------------------------------------------------------


def _set_sources(db: Session, p: Principal, row: PlanRow, wanted: Sequence[SourceContent], *, have: Parts) -> None:
    """Give a row these sources, with their queries and actions, in this order: the ones that name one it has keep it,
    with its result; the others are new; and what it has and they don't name goes."""
    sources = _chosen_sources(row, wanted, have)
    steps = _chosen_steps(row, wanted, have)
    for place, (source, content) in enumerate(zip(sources, wanted)):
        source.position, source.name, source.gap = place, content.name, content.gap
    db.add_all(sources)
    db.flush()  # a new source has its id, which its steps name
    for source, its_steps, content in zip(sources, steps, wanted):
        _set_steps(p, source, its_steps, content)
    kept = [step for its_steps in steps for step in its_steps]
    db.add_all(kept)
    db.flush()  # a step that changed sources has left its old one, which may go next
    _drop(db, PlanStep, have.all_steps(), kept)
    _drop(db, PlanSource, have.all_sources(), sources)


def _chosen_sources(row: PlanRow, wanted: Sequence[SourceContent], have: Parts) -> list[PlanSource]:
    """The sources that are wanted, one for one: the row's own, where they name one, and new ones."""
    own = {source.id: source for source in have.all_sources()}
    return [
        _kept(own, each.id, noun="source") if each.id else PlanSource(org_id=row.org_id, row_id=row.id)
        for each in wanted
    ]


def _chosen_steps(row: PlanRow, wanted: Sequence[SourceContent], have: Parts) -> list[list[PlanStep]]:
    """The queries and actions that are wanted of each source, as `_chosen_sources` chooses those."""
    own = {step.id: step for step in have.all_steps()}
    return [
        [_kept(own, k.id, noun="query or action") if k.id else PlanStep(org_id=row.org_id) for k in each.steps]
        for each in wanted
    ]


def _kept(have: Mapping[str, PartT], part_id: str, *, noun: str) -> PartT:
    """The source or the step that `part_id` names; 404 for one the row doesn't have."""
    if part_id not in have:
        raise not_found(f"The {noun} was not found")
    return have[part_id]


def _set_steps(p: Principal, source: PlanSource, steps: Sequence[PlanStep], wanted: SourceContent) -> None:
    for place, (step, content) in enumerate(zip(steps, wanted.steps)):
        step.source_id, step.position = source.id, place
        step.what, step.looking_for = content.what, content.looking_for
        if content.id is None:
            set_result(p, step, outcome=content.outcome or StepOutcome.TODO, note=content.note or "")


def set_result(p: Principal, step: PlanStep, *, outcome: str, note: str) -> bool:
    """Record what came of a query or an action, by whom and when; returns whether that changes anything (a new one
    starts as not started, with no note)."""
    if (step.outcome or StepOutcome.TODO, step.note or "") == (outcome, note):
        return False
    step.outcome, step.note, step.done_by, step.done_at = outcome, note, p.id, utcnow()
    return True


def _drop(
    db: Session, kind: type[PlanSource] | type[PlanStep], had: Sequence[PlanRowPart], kept: Sequence[PlanRowPart]
) -> None:
    """Delete the parts of a row that aren't kept."""
    gone = {part.id for part in had} - {part.id for part in kept}
    if gone:
        db.execute(delete(kind).where(kind.id.in_(gone)))
