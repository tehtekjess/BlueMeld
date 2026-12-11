"""The coach's checks of a team's plan (SPEC 5): what it finds without a model, so a review always has them.

They run in a fixed order, each kind in the order the plan shows its items:
- a tactic of the catalog with TTP reports and no hypothesis on the plan under it, and one marked not expected that
  has reports (both in the matrix's order). A TTP report with no technique keeps whatever tactic it was given, so a
  tactic outside the catalog raises nothing: the plan takes no hypothesis under it, and its name never reaches the
  model;
- an assumption that isn't ruled out and that no question on the plan tests (newest first, as the plan lists them);
- a hypothesis on the plan, still being tested, that no question on the plan sits under (oldest first);
- an open requirement on the list that no hypothesis on the plan supports and no question on the plan sits under
  (in the list's order).

Only what is on the plan counts: a hypothesis or a question waiting for approval neither raises nor settles a check.
Nothing here writes."""

from __future__ import annotations

from collections.abc import Sequence
from typing import TypeVar

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Tactic
from ..core.models import Workspace
from ..plan import service, tactics
from ..plan.models import KnownKind, PlanHypothesis, PlanHypothesisRequirement, PlanQuestion, Verdict
from ..plan.plan_list import ttp_report_counts
from ..plan.suggested import ItemState
from ..requirements import service as requirements
from ..requirements.models import RequirementStatus
from .plan_records import CheckKind, PlanCheck

RowT = TypeVar("RowT", PlanHypothesis, PlanQuestion)


def plan_checks(db: Session, ws: Workspace) -> list[PlanCheck]:
    """What the checks find on the team's plan now, in the order they run."""
    hypotheses = _on_plan(db, PlanHypothesis, ws.id)
    questions = _on_plan(db, PlanQuestion, ws.id)
    return [
        *_tactic_checks(db, ws.id, hypotheses),
        *_assumption_checks(db, ws.id, questions),
        *_hypothesis_checks(hypotheses, questions),
        *_requirement_checks(db, ws, hypotheses, questions),
    ]


def _on_plan(db: Session, kind: type[RowT], ws_id: str) -> list[RowT]:
    """The team's rows of one kind that are on the plan, oldest first."""
    rows = db.scalars(
        select(kind)
        .where(kind.workspace_id == ws_id, kind.state == ItemState.CURRENT)
        .order_by(kind.created_at, kind.id)
    )
    return list(rows.all())


def _tactic_checks(db: Session, ws_id: str, hypotheses: Sequence[PlanHypothesis]) -> list[PlanCheck]:
    """The catalog's tactics with TTP reports and no hypothesis on the plan under them, and those marked not expected
    that have reports, in the matrix's order."""
    counts = ttp_report_counts(db, ws_id)
    marked = tactics.not_expected(db, ws_id)
    covered = {h.tactic for h in hypotheses}
    catalog = db.scalars(select(Tactic.shortname).order_by(Tactic.order, Tactic.id)).all()
    with_reports = [t for t in catalog if counts.get(t, 0) > 0]
    uncovered: list[PlanCheck] = [
        {"kind": CheckKind.TACTIC_REPORTS, "tactic": t, "reports": counts[t]}
        for t in with_reports
        if t not in covered and t not in marked
    ]
    unexpected: list[PlanCheck] = [
        {"kind": CheckKind.TACTIC_NOT_EXPECTED_REPORTS, "tactic": t, "reports": counts[t]}
        for t in with_reports
        if t in marked
    ]
    return uncovered + unexpected


def _assumption_checks(db: Session, ws_id: str, questions: Sequence[PlanQuestion]) -> list[PlanCheck]:
    """The assumptions not ruled out that no question on the plan tests, newest first."""
    tests = {q.id for q in questions}
    return [
        {"kind": CheckKind.ASSUMPTION_UNTESTED, "known_id": item.id, "text": item.text}
        for item in service.known(db, ws_id)
        if item.kind == KnownKind.ASSUMPTION and item.ruled_out_at is None and item.question_id not in tests
    ]


def _hypothesis_checks(hypotheses: Sequence[PlanHypothesis], questions: Sequence[PlanQuestion]) -> list[PlanCheck]:
    """The hypotheses still being tested that no question on the plan sits under, oldest first."""
    asked = {q.hypothesis_id for q in questions}
    return [
        {"kind": CheckKind.HYPOTHESIS_NO_QUESTION, "hypothesis_id": h.id, "text": h.text, "tactic": h.tactic}
        for h in hypotheses
        if h.verdict == Verdict.TESTING and h.id not in asked
    ]


def _requirement_checks(
    db: Session, ws: Workspace, hypotheses: Sequence[PlanHypothesis], questions: Sequence[PlanQuestion]
) -> list[PlanCheck]:
    """The open requirements that no hypothesis on the plan supports and no question on the plan sits under, in the
    list's order, each with its place on the list (from 0), as the plan numbers them."""
    supported = set(
        db.scalars(
            select(PlanHypothesisRequirement.requirement_id).where(
                PlanHypothesisRequirement.hypothesis_id.in_([h.id for h in hypotheses])
            )
        ).all()
    )
    asked = {q.requirement_id for q in questions}
    return [
        {"kind": CheckKind.REQUIREMENT_UNSUPPORTED, "requirement_id": r.id, "position": place, "text": r.text}
        for place, r in enumerate(requirements.on_list(db, ws.org_id))
        if r.status == RequirementStatus.OPEN and r.id not in supported and r.id not in asked
    ]
