"""The coach on a team's plan (SPEC 5): a person asks it for a review of the plan, or asks it a question about it.

A review runs the checks at once (`plan_checks.py`), which need no model. When a model may answer the person, and
they have model allowance left, the run is queued and a model adds its observations and one other reading of the
facts (`plan_coach_job.py`); otherwise it ends at once with the checks alone: `offline` (no model may answer them) or
`limited` (their allowance is used up). A question needs a model, and is refused when none may answer.

The board's rules hold on a plan: the pause, one question at a time for each person (a board's or a plan's), the
model allowance, and a rate limit, here for each team's plan, which counts only the runs that may ask a model (a
review that ends with its checks alone costs no model, so it neither counts nor is refused). A request holds the
team's row, then the person's, while it reads what it decides on, so two requests at the same instant count each
other. A run is logged when it is asked for, as on a board, with its workspace and no investigation. The coach never
changes the plan: it writes no audit entry, and publishes no live update. Nothing here commits."""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.locks import lock
from ..core.models import Organization, User, Workspace
from ..core.principal import Principal, org_of
from ..core.written_text import checked_text
from ..db import utcnow
from ..integrations.outbox import enqueue
from .adapter import models_usable
from .allowance import Window, limit, used_up, used_up_message
from .coach import RATE_LIMIT_PER_10_MIN, RATE_LIMIT_WINDOW, team_coach_mode
from .coach_asking import MAX_QUESTION_CHARS
from .coach_status import BUSY, CoachSource, busy_run, source_of
from .models import AgentMessage, AgentName, AgentStatus, CoachTrigger
from .plan_checks import plan_checks
from .plan_records import ChecksAlone, PlanReviewRecord

# The job that asks a model about a team's plan.
PLAN_COACH_JOB: Final = "plan_coach"
PLAN_TRIGGERS: Final = (CoachTrigger.PLAN_REVIEW, CoachTrigger.PLAN_ASK)
ONLY_PEOPLE: Final = "Only a person asks the coach"
RATE_LIMITED: Final = "The coach is rate limited on this plan; try again in a few minutes"
NEEDS_MODEL: Final = "Asking the coach needs a model, and none is available under this organization's model policy"
CHOSE_BANK: Final = "You chose the question bank for your coach, and asking about the plan needs a model"
ASKING_NEEDS: Final = "asking about the plan"
# Why a review that ends `offline` has its checks alone; any other reason ends it `limited`.
OFFLINE_ALONE: Final = frozenset({ChecksAlone.NO_MODEL, ChecksAlone.BANK})


def require_person(p: Principal) -> None:
    """403 for a service account: only a person asks the coach, or reads what it answered them."""
    if not p.is_user:
        raise HTTPException(HTTPStatus.FORBIDDEN, ONLY_PEOPLE)


def team_mode(db: Session, ws: Workspace) -> str:
    """The team's coach mode: its workspace's, unless the organization locks its own."""
    org = db.get(Organization, ws.org_id)
    assert org is not None  # nosec B101  # a workspace's organization outlives it
    return team_coach_mode(org, ws)


def model_answers(db: Session, p: Principal, org: Organization) -> bool:
    """Whether a model may answer the person now: the policy leaves one to ask, and they haven't chosen the question
    bank. Their allowance is apart."""
    return models_usable(org.model_policy) and source_of(db, p) == CoachSource.MODEL


def request_review(db: Session, p: Principal, ws: Workspace) -> AgentMessage:
    """Review the team's plan for the person: the checks now, and a model's observations once it has answered.

    Raises:
        HTTPException: 409 while the coach is paused, or the person's last question is still being answered; 429
            when the plan reached its rate limit and a model would add to the review.
    """
    org = org_of(db, p)
    _hold(db, p, ws)
    _require_unpaused(org)
    _require_not_busy(db, p)
    alone = _checks_alone(db, p, org)
    if alone is None:
        _require_under_rate_limit(db, ws)
    review: PlanReviewRecord = {"checks": plan_checks(db, ws), "observations": [], "reading": None, "alone": alone}
    run = _run(db, p, ws, CoachTrigger.PLAN_REVIEW, review=review)
    if alone is None:
        _queue(db, run)
    else:
        run.status = AgentStatus.OFFLINE if alone in OFFLINE_ALONE else AgentStatus.LIMITED
    return run


def _checks_alone(db: Session, p: Principal, org: Organization) -> ChecksAlone | None:
    """Why a review of the person's has its checks alone: no model may answer them (the policy, or their choice of
    the question bank: it ends `offline`), or their allowance is used up (`limited`); None when a model may add to
    it."""
    if not models_usable(org.model_policy):
        return ChecksAlone.NO_MODEL
    if source_of(db, p) == CoachSource.BANK:
        return ChecksAlone.BANK
    window = used_up(db, org, p.id)
    if window is not None:
        return ChecksAlone.HOUR if window == Window.HOUR else ChecksAlone.DAY
    return None


def request_ask(db: Session, p: Principal, ws: Workspace, text: str) -> AgentMessage:
    """Ask the coach a question about the team's plan, for a model to answer.

    Raises:
        HTTPException: 422 for an empty or long question; 409 while the coach is paused, when no model may answer
            the person, or while their last question is still being answered; 429 when the plan reached its rate
            limit, or the person their model allowance.
    """
    asked = checked_text(text, limit=MAX_QUESTION_CHARS, empty="Write a question for the coach", what="the question")
    org = org_of(db, p)
    _hold(db, p, ws)
    _require_unpaused(org)
    if not models_usable(org.model_policy):
        raise HTTPException(HTTPStatus.CONFLICT, NEEDS_MODEL)
    if source_of(db, p) == CoachSource.BANK:
        raise HTTPException(HTTPStatus.CONFLICT, CHOSE_BANK)
    _require_not_busy(db, p)
    _require_under_rate_limit(db, ws)
    window = used_up(db, org, p.id)
    if window is not None:
        raise HTTPException(
            HTTPStatus.TOO_MANY_REQUESTS, used_up_message(window, limit(org, window), needs=ASKING_NEEDS)
        )
    run = _run(db, p, ws, CoachTrigger.PLAN_ASK, question=asked)
    _queue(db, run)
    return run


def _hold(db: Session, p: Principal, ws: Workspace) -> None:
    """Hold the team's row, then the person's, while the request is counted: one request at a time counts the plan's
    runs, and the person's (a person may ask on boards and plans alike). Nothing on the plan is changed, so no plan
    row is taken; the organization's is taken only as the request commits."""
    lock(db, ws)
    asker = db.get(User, p.id)
    if asker is not None:
        lock(db, asker)


def _require_unpaused(org: Organization) -> None:
    if org.coach_paused:
        raise HTTPException(HTTPStatus.CONFLICT, f"The coach is paused by the {org.labels()['intel_cell']}")


def _require_not_busy(db: Session, p: Principal) -> None:
    """409 while the coach is still answering the person's last question, on a board or a plan."""
    if busy_run(db, p.id) is not None:
        raise HTTPException(HTTPStatus.CONFLICT, BUSY)


def _require_under_rate_limit(db: Session, ws: Workspace) -> None:
    """429 at the plan's rate limit, which counts the runs asked for on the plan in the window that may ask a model
    (`assisted`), queued ones too; a review that ended with its checks alone, or a run that asked no model after all,
    counts for nothing."""
    recent = select(func.count()).where(
        AgentMessage.workspace_id == ws.id,
        AgentMessage.investigation_id.is_(None),
        AgentMessage.agent == AgentName.COACH,
        AgentMessage.trigger.in_(PLAN_TRIGGERS),
        AgentMessage.assisted.is_(True),
        AgentMessage.created_at >= utcnow() - RATE_LIMIT_WINDOW,
    )
    if (db.scalar(recent) or 0) >= RATE_LIMIT_PER_10_MIN:
        raise HTTPException(HTTPStatus.TOO_MANY_REQUESTS, RATE_LIMITED)


def _run(
    db: Session,
    p: Principal,
    ws: Workspace,
    trigger: CoachTrigger,
    *,
    review: PlanReviewRecord | None = None,
    question: str | None = None,
) -> AgentMessage:
    """The run, logged as it is asked for: on the team's plan, and on no investigation."""
    run = AgentMessage(
        org_id=ws.org_id,
        workspace_id=ws.id,
        investigation_id=None,
        agent=AgentName.COACH,
        trigger=trigger,
        mode=team_mode(db, ws),
        prompt_hash="",
        response="",
        guard_hits=[],
        regenerations=0,
        status=AgentStatus.QUEUED,
        user_id=p.id,
        assisted=False,
        question=question,
        review=review,
    )
    db.add(run)
    db.flush()
    return run


def _queue(db: Session, run: AgentMessage) -> None:
    """Queue the run for a model: it counts toward the person's allowance from now on (`assisted`)."""
    run.assisted = True
    enqueue(db, PLAN_COACH_JOB, {"message_id": run.id, "trigger": run.trigger}, org_id=run.org_id)
