"""What the coach panel on a team's plan reads (SPEC 5): the person's coach there, and their own runs on that plan.

A run is shown as it was made: a review's checks as they were when it was asked for. Why a run failed is a sentence
for the person, never the model's error (which may name an endpoint); the exchange log keeps that."""

from __future__ import annotations

from datetime import timedelta
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import TypedDict

from ..core.models import Workspace
from ..core.principal import Principal, org_of
from ..db import utcnow
from ..serialize import iso
from .coach_status import AllowanceOut, BusyOut, allowance_of, busy_of, source_of
from .models import AgentMessage, AgentName, AgentStatus, CoachTrigger
from .plan_coach import PLAN_TRIGGERS, model_answers, team_mode
from .plan_records import CoachObservation, PlanCheck, PlanReviewRecord

# The person's runs the panel shows: the newest, from the last day.
MAX_RUNS: Final = 20
RUNS_SPAN: Final = timedelta(hours=24)
# Why a run ended without an answer, in words for the person.
FAILED_REVIEW: Final = (
    "The model could not review the plan just now, so it has the checks alone; try again in a few minutes"
)
FAILED_ANSWER: Final = "The model could not answer just now; ask again in a few minutes"
NO_MODEL_ANSWER: Final = (
    "No model may answer under this organization's model policy any more, so the coach didn't answer"
)
DROPPED: Final = "The coach was paused before it could answer"


class PlanCoachRunOut(TypedDict):
    """One run of the person's on the plan: a review (its checks, and once a model has answered, what it observed and
    one other reading), or a question and its answer (Markdown)."""

    id: int
    kind: str  # review or ask
    question: str | None
    status: str  # AgentStatus: queued until it has run
    asked_at: str
    checks: list[PlanCheck] | None  # a review's, as they were when it was asked for
    alone: str | None  # ChecksAlone: why a review has its checks alone, as it was then
    observations: list[CoachObservation]
    reading: str | None
    answer: str | None
    model: str | None
    error: str | None  # a sentence for the person


class PlanCoachOut(TypedDict):
    """The person's coach on a team's plan: its mode, whether a model may answer them now, what they chose to have it
    answer from, whether it is paused or still answering their last question, their model allowance, and their runs on
    this plan, newest first."""

    mode: str
    model_available: bool
    source: str
    paused: bool
    busy: BusyOut | None
    allowance: AllowanceOut
    runs: list[PlanCoachRunOut]


def plan_coach_view(db: Session, p: Principal, ws: Workspace) -> PlanCoachOut:
    """The panel's state for the person on this team's plan."""
    org = org_of(db, p)
    runs = db.scalars(
        select(AgentMessage)
        .where(
            AgentMessage.user_id == p.id,
            AgentMessage.workspace_id == ws.id,
            AgentMessage.investigation_id.is_(None),
            AgentMessage.agent == AgentName.COACH,
            AgentMessage.trigger.in_(PLAN_TRIGGERS),
            AgentMessage.created_at >= utcnow() - RUNS_SPAN,
        )
        .order_by(AgentMessage.created_at.desc(), AgentMessage.id.desc())
        .limit(MAX_RUNS)
    ).all()
    return {
        "mode": team_mode(db, ws),
        "model_available": model_answers(db, p, org),
        "source": source_of(db, p),
        "paused": org.coach_paused,
        "busy": busy_of(db, p.id),
        "allowance": allowance_of(db, org, p.id),
        "runs": [ser_run(run) for run in runs],
    }


def ser_run(run: AgentMessage) -> PlanCoachRunOut:
    """A run as the panel shows it."""
    review = run.trigger == CoachTrigger.PLAN_REVIEW
    answered = run.status in (AgentStatus.OK, AgentStatus.REDACTED)
    return {
        "id": run.id,
        "kind": "review" if review else "ask",
        "question": run.question,
        "status": run.status,
        "asked_at": iso(run.created_at),
        **_review_parts(run.review if review else None, answered=answered),
        "answer": run.response if not review and answered else None,
        "model": run.model,
        "error": _failed(run, review=review),
    }


class _ReviewParts(TypedDict):
    """What a run shows of its review; a question's run has none."""

    checks: list[PlanCheck] | None
    alone: str | None
    observations: list[CoachObservation]
    reading: str | None


def _review_parts(record: PlanReviewRecord | None, *, answered: bool) -> _ReviewParts:
    """A review's checks and why it has them alone, and, once a model has answered, its observations and reading."""
    if record is None:
        return {"checks": None, "alone": None, "observations": [], "reading": None}
    return {
        "checks": list(record["checks"]),
        "alone": record.get("alone"),
        "observations": list(record["observations"]) if answered else [],
        "reading": record["reading"] if answered else None,
    }


def _failed(run: AgentMessage, *, review: bool) -> str | None:
    """Why the run ended without an answer, for the person; None when it answered, is still queued, or (a review)
    ended with its checks alone, which the panel words by its status."""
    if run.status == AgentStatus.ERROR:
        return FAILED_REVIEW if review else FAILED_ANSWER
    if run.status == AgentStatus.DROPPED:
        return DROPPED
    if run.status == AgentStatus.OFFLINE and not review:
        return NO_MODEL_ANSWER
    return None
