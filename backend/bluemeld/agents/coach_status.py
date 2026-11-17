"""A person's coach (SPEC 5): whether it is still answering their last question, how much of their model allowance
is left, and whether they asked for the question bank instead of a model.

**Busy.** While a question a person asked (an @coach, the Ask dialog, a rewrite) is queued, they can't ask
another: one at a time per person. A run that fails without saying so stays queued, so a run counts only for
`BUSY_LIMIT` after it was asked: no person is ever locked out for longer than that."""

from __future__ import annotations

from datetime import timedelta
from enum import StrEnum
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session
from typing_extensions import TypedDict

from ..core.models import Organization, User
from ..core.principal import Principal
from ..db import utcnow
from ..serialize import iso
from .adapter import models_usable
from .allowance import WINDOWS, Window, limit, used
from .models import AgentMessage, AgentName, AgentStatus, CoachTrigger

# How long a person's question, still queued, keeps them from asking another.
BUSY_LIMIT: Final = timedelta(minutes=3)
# The questions a person asks themselves: only these hold their coach.
ASKED: Final = (CoachTrigger.ON_DEMAND, CoachTrigger.REWRITE)
BUSY: Final = "The coach is still answering your last question; ask again once it has answered"


class CoachSource(StrEnum):
    """What a person's coach answers from: a model (when the policy allows one), or the question bank."""

    MODEL = "model"
    BANK = "bank"


COACH_SOURCES: Final = tuple(CoachSource)


class BusyOut(TypedDict):
    """The question the coach is still answering: on which board, since when, and until when it holds them."""

    investigation_id: str | None
    since: str
    until: str


class AllowanceOut(TypedDict):
    """The person's model allowance and what they have used of it; a limit of 0 is no limit."""

    per_hour: int
    used_hour: int
    per_day: int
    used_day: int


class CoachStatusOut(TypedDict):
    """The caller's coach: busy or not, whether a model may answer, their choice, and their allowance."""

    busy: BusyOut | None
    model_available: bool
    source: str
    paused: bool
    allowance: AllowanceOut


def busy_run(db: Session, user_id: str) -> AgentMessage | None:
    """The question `user_id` asked that the coach is still answering, asked within `BUSY_LIMIT`; None when
    their coach is free."""
    return db.scalars(
        select(AgentMessage)
        .where(
            AgentMessage.user_id == user_id,
            AgentMessage.agent == AgentName.COACH,
            AgentMessage.status == AgentStatus.QUEUED,
            AgentMessage.trigger.in_(ASKED),
            AgentMessage.created_at >= utcnow() - BUSY_LIMIT,
        )
        .order_by(AgentMessage.created_at.desc(), AgentMessage.id.desc())
        .limit(1)
    ).first()


def source_of(db: Session, p: Principal) -> CoachSource:
    """What the caller's coach answers from: their own choice, else a model (a service account has none)."""
    user = db.get(User, p.id) if p.is_user else None
    return CoachSource.BANK if user is not None and user.coach_source == CoachSource.BANK else CoachSource.MODEL


def save_source(db: Session, p: Principal, source: CoachSource) -> None:
    """Save the caller's choice (the caller is a person, and commits). Not audited: it changes only their coach."""
    user = db.get(User, p.id)
    assert user is not None  # nosec B101  # a signed-in person's row exists (sessions cascade with it)
    user.coach_source = source


def status(db: Session, org: Organization, p: Principal) -> CoachStatusOut:
    """The caller's coach, as the board shows it."""
    run = busy_run(db, p.id)
    busy: BusyOut | None = None
    if run is not None:
        busy = {
            "investigation_id": run.investigation_id,
            "since": iso(run.created_at),
            "until": iso(run.created_at + BUSY_LIMIT),
        }
    return {
        "busy": busy,
        "model_available": models_usable(org.model_policy),
        "source": source_of(db, p),
        "paused": org.coach_paused,
        "allowance": {
            "per_hour": limit(org, Window.HOUR),
            "used_hour": used(db, p.id, WINDOWS[Window.HOUR][2]),
            "per_day": limit(org, Window.DAY),
            "used_day": used(db, p.id, WINDOWS[Window.DAY][2]),
        },
    }
