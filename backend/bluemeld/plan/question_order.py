"""The order a team works its questions in (SPEC 2.21): by level, the high ones first, and by place within a level.

Management, the Intel cell and the team's lead set it, a question at a time: one place up or down, to the top or the
bottom of its level, or to the end of another. Only a question on the plan has a place; a suggestion gets one when it is
approved. One that is answered keeps its place, and is passed over by the moves of those left to answer."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from enum import StrEnum
from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import ColumnElement, and_, func, select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.models import Workspace
from ..core.principal import Principal
from ..db import utcnow
from . import service, suggested
from .models import LEVELS, PlanQuestion, PlanQuestionStatus
from .suggested import ItemState


class Direction(StrEnum):
    """Which way a question moves in the order of work."""

    UP = "up"
    DOWN = "down"
    TOP = "top"
    BOTTOM = "bottom"


# How far each direction that moves a question one place goes: up is sooner.
_STEPS: Final[Mapping[str, int]] = {Direction.UP: -1, Direction.DOWN: 1}


def listed(shown: Sequence[PlanQuestion]) -> list[PlanQuestion]:
    """Of the rows a plan shows (`suggested.shown`), its questions: the ones on it, in the order they are worked, then
    the ones suggested, oldest first. A change isn't one: it is shown on the question it would change."""
    on_plan = [q for q in shown if q.state == ItemState.CURRENT]
    on_plan.sort(key=lambda q: (LEVELS.index(q.level), q.position or 0, q.id))
    return on_plan + [q for q in shown if suggested.is_waiting_new(q)]


def check_level(level: str) -> None:
    """422 for anything but a level."""
    if level not in LEVELS:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, "Choose whether the question's priority is high, medium or low"
        )


def _on_plan(ws_id: str) -> ColumnElement[bool]:
    return and_(PlanQuestion.workspace_id == ws_id, PlanQuestion.state == ItemState.CURRENT)


def end_of(db: Session, ws_id: str, level: str) -> int:
    """The place after the last question at a level. Call it with the team's row held."""
    last = db.scalar(select(func.max(PlanQuestion.position)).where(_on_plan(ws_id), PlanQuestion.level == level))
    return 0 if last is None else last + 1


def _start_of(db: Session, ws_id: str, level: str) -> int:
    """The place before the first question at a level, which may be below zero."""
    first = db.scalar(select(func.min(PlanQuestion.position)).where(_on_plan(ws_id), PlanQuestion.level == level))
    return 0 if first is None else first - 1


# ---- moving one -------------------------------------------------------------------------------------------


def move(db: Session, p: Principal, ws: Workspace, q: PlanQuestion, *, direction: str) -> None:
    """Move a question one place up or down, past the one beside it that is left to answer, or to the top or the bottom
    of its level. Up or down past the end of its level takes it into the next one, where it is the last or the first, so
    it keeps its place in the whole order.

    Raises:
        HTTPException: 403 for anyone but those who set the order; 404 when it is not on the plan; 409 for a
            suggestion, or when there is nowhere that way to go; 422 for an unknown direction.
    """
    service.require_orderer(db, p, ws, "set a question's priority")
    if direction not in tuple(Direction):
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY,
            "Choose whether the question moves up, down, to the top or to the bottom",
        )
    if direction in _STEPS:
        _move_one(db, ws, q, _STEPS[direction])
    else:
        _move_far(db, ws, q, top=direction == Direction.TOP)
    _moved(db, p, q, direction=direction)


def _move_one(db: Session, ws: Workspace, q: PlanQuestion, step: int) -> None:
    """Move a question one place, into the level above or below when none is left to answer that way at its own."""
    suggested.hold(db, ws)
    ids = _at_its_level(db, q, unanswered=True)
    there = ids.index(q.id) + step if ids else -1
    beside = db.get(PlanQuestion, ids[there]) if 0 <= there < len(ids) else None
    suggested.hold(db, ws, q, *([beside] if beside else []))
    suggested.require_current(q)
    if beside is not None:
        q.position, beside.position = beside.position, q.position
    else:
        _cross(db, q, step)


def _move_far(db: Session, ws: Workspace, q: PlanQuestion, *, top: bool) -> None:
    """Make a question the first or the last of its level; 409 when it is already."""
    suggested.hold_current(db, ws, q)
    if _at_its_level(db, q, unanswered=False)[0 if top else -1] == q.id:
        end = "top" if top else "bottom"
        raise HTTPException(HTTPStatus.CONFLICT, f"The question is already at the {end} of its priority")
    place = _start_of if top else end_of
    q.position = place(db, ws.id, q.level)


def _at_its_level(db: Session, q: PlanQuestion, *, unanswered: bool) -> list[str]:
    """The questions at the level this one is at, by id, in their order: with `unanswered`, this one and the others
    that are left to answer. None when it is no longer on the plan. Call it with the team's row held."""
    places = (
        db.execute(
            select(PlanQuestion.id, PlanQuestion.level, PlanQuestion.status)
            .where(_on_plan(q.workspace_id))
            .order_by(PlanQuestion.position, PlanQuestion.id)
        )
        .tuples()
        .all()
    )
    level = {i: at for i, at, _ in places}.get(q.id)  # as it is now: `q` was read before the team's row was held
    passed_over = (PlanQuestionStatus.ANSWERED,) if unanswered else ()
    return [i for i, at, status in places if at == level and (i == q.id or status not in passed_over)]


def _cross(db: Session, q: PlanQuestion, step: int) -> None:
    """Move the first or the last question at a level into the one above or below."""
    there = LEVELS.index(q.level) + step
    if not 0 <= there < len(LEVELS):
        end = "top" if step < 0 else "bottom"
        raise HTTPException(HTTPStatus.CONFLICT, f"The question is already at the {end} of the list")
    place = end_of if step < 0 else _start_of
    _put(q, LEVELS[there], place(db, q.workspace_id, LEVELS[there]))


def set_level(db: Session, p: Principal, ws: Workspace, q: PlanQuestion, *, level: str) -> None:
    """Give a question a priority: it goes to the end of that level. One that has it already keeps its place.

    Raises:
        HTTPException: 403 for anyone but those who set the order; 404 when it is not on the plan; 409 for a
            suggestion; 422 for an unknown level.
    """
    service.require_orderer(db, p, ws, "set a question's priority")
    check_level(level)
    suggested.hold_current(db, ws, q)
    if q.level == level:
        return
    _put(q, level, end_of(db, ws.id, level))
    _moved(db, p, q)


def _put(q: PlanQuestion, level: str, position: int) -> None:
    q.level, q.position, q.updated_at = level, position, utcnow()


def _moved(db: Session, p: Principal, q: PlanQuestion, **detail: object) -> None:
    audit(
        db,
        p,
        "plan.question_moved",
        target_type="plan_question",
        target_id=q.id,
        workspace_id=q.workspace_id,
        level=q.level,
        **detail,
    )
    service.announce(db, q.workspace_id)
