"""What a question on a team's plan sits under: one of the team's hypotheses, or a requirement on the incident's list
(SPEC 2.21). Call these with the team's row held, so what they check about the plan stays true until the commit."""

from __future__ import annotations

from dataclasses import dataclass
from http import HTTPStatus

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.models import Workspace
from ..requirements import service as requirements
from ..requirements.models import LIVE_STATUSES, Requirement
from . import suggested
from .access import get_hypothesis
from .models import PlanHypothesis, PlanQuestion
from .suggested import ItemState


@dataclass(frozen=True)
class Parent:
    """What a question sits under, or would be moved to: a hypothesis or a requirement, by its id."""

    hypothesis_id: str | None = None
    requirement_id: str | None = None


def require_one(parent: Parent) -> None:
    """422 unless it names one hypothesis or one requirement, and not both."""
    if (parent.hypothesis_id is None) == (parent.requirement_id is None):
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Put the question under one hypothesis or one requirement")


def require_open(db: Session, ws: Workspace, parent: Parent) -> None:
    """Refuse to put a question under anything but a hypothesis on the team's plan, or a requirement on the list. Each
    is read again here, in case the request read it before it held the team's row.

    Raises:
        HTTPException: 404 for a hypothesis that is not on the team's plan, 409 for one that is waiting for approval;
            422 for a requirement that is not on the list.
    """
    if parent.hypothesis_id is not None:
        h = get_hypothesis(db, ws, parent.hypothesis_id)
        db.refresh(h)
        suggested.require_current(h)
    if parent.requirement_id is not None:
        db.get(Requirement, parent.requirement_id, populate_existing=True)
        requirements.fileable(db, ws.org_id, parent.requirement_id)


def require_still_open(db: Session, parent: Parent) -> None:
    """409 when what a suggestion would put a question under has left the plan, or the list, since it was suggested."""
    if parent.hypothesis_id is not None:
        h = db.get(PlanHypothesis, parent.hypothesis_id, populate_existing=True)
        if h is None or h.state != ItemState.CURRENT:
            raise HTTPException(HTTPStatus.CONFLICT, "The hypothesis it would sit under is no longer on the plan")
    if parent.requirement_id is not None:
        r = db.get(Requirement, parent.requirement_id, populate_existing=True)
        if r is None or r.status not in LIVE_STATUSES:
            raise HTTPException(HTTPStatus.CONFLICT, "The requirement it would sit under is no longer on the list")


# ---- from a hypothesis ------------------------------------------------------------------------------------


def require_none_under(db: Session, h: PlanHypothesis) -> None:
    """409 while questions on the plan sit under a hypothesis."""
    under = select(func.count()).where(PlanQuestion.hypothesis_id == h.id, PlanQuestion.state == ItemState.CURRENT)
    if db.scalar(under):
        raise HTTPException(HTTPStatus.CONFLICT, "Move or remove its questions first")


def waiting_under(db: Session, h: PlanHypothesis) -> list[PlanQuestion]:
    """The suggestions that would put a question under a hypothesis: new ones, and changes that would move one to
    it."""
    waiting = select(PlanQuestion).where(PlanQuestion.hypothesis_id == h.id, PlanQuestion.state == ItemState.SUGGESTED)
    return list(db.scalars(waiting.order_by(PlanQuestion.id)).all())
