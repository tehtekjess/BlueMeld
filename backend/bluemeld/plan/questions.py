"""A team's questions: what it has to find out, each under one of its hypotheses or straight under a requirement
(SPEC 2.21).

Management and the Intel cell add, change, move and remove them; anyone else who reads the plan suggests one, or a
change to one, for them to approve (`suggested.py` holds the rules of that). The order they are worked in, who owns
each and their answers are in `question_order.py`, `question_owners.py` and `question_answers.py`. Every function here
that changes something takes the team's row first, and none commits. (The questions one team asks another are in
`linkchart/questions.py`.)"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum
from functools import partial
from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..core.models import Workspace
from ..core.principal import Principal
from ..core.written_text import checked_text
from . import assumptions, question_order, service, suggested
from .models import PlanLevel, PlanQuestion
from .question_parents import Parent, require_one, require_open, require_still_open

MAX_TEXT_CHARS: Final = 1000
# How many questions may be on one team's plan at once.
MAX_CURRENT: Final = 300
# What an edit that leaves a question where it is would put it under.
NOWHERE: Final = Parent()


class QuestionField(StrEnum):
    """What an edit may set. A suggested change names the ones it sets by these (`change_fields`)."""

    TEXT = "text"
    HYPOTHESIS = "hypothesis_id"
    REQUIREMENT = "requirement_id"


@dataclass(frozen=True)
class NewQuestion:
    """A question as it is sent, and the assumption it would test, if it is made from one."""

    text: str
    parent: Parent
    level: str = PlanLevel.MEDIUM
    known_id: str | None = None


@dataclass(frozen=True)
class Edit:
    """What an edit asks for: None for the words, or NOWHERE for what it sits under, leaves them alone."""

    text: str | None = None
    parent: Parent = NOWHERE


# ---- what is sent, checked --------------------------------------------------------------------------------


def _checked_words(text: str) -> str:
    return checked_text(text, limit=MAX_TEXT_CHARS, empty="Write the question", what="the question")


def _difference(db: Session, ws: Workspace, q: PlanQuestion, wanted: Edit) -> dict[str, str]:
    """What an edit would change of a question, checked: the fields, with their new values. What it sends as it
    already is, such as a requirement that has since closed, is not a change.

    Raises:
        HTTPException: 422 when it changes nothing, or for a value that isn't one the field takes; 404 or 409 for a
            hypothesis that is not on the plan.
    """
    if wanted.parent != NOWHERE:
        require_one(wanted.parent)
    sent: dict[str, str | None] = {
        QuestionField.TEXT: None if wanted.text is None else _checked_words(wanted.text),
        QuestionField.HYPOTHESIS: wanted.parent.hypothesis_id,
        QuestionField.REQUIREMENT: wanted.parent.requirement_id,
    }
    values = {name: value for name, value in sent.items() if value is not None and getattr(q, name) != value}
    if not values:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "The question already says that")
    require_open(db, ws, _moved_to(values))
    return values


def _moved_to(values: Mapping[str, str]) -> Parent:
    """What setting these fields would put a question under; NOWHERE when it stays where it is."""
    return Parent(values.get(QuestionField.HYPOTHESIS), values.get(QuestionField.REQUIREMENT))


def _check_not_full(db: Session, ws: Workspace) -> None:
    """409 when the plan holds as many questions as it may. Call it with the team's row held."""
    suggested.check_not_full(db, PlanQuestion, ws.id, most=MAX_CURRENT)


# ---- adding and changing ----------------------------------------------------------------------------------


def add(db: Session, p: Principal, ws: Workspace, new: NewQuestion) -> PlanQuestion:
    """Add a question to the team's plan, at the end of its level: on it at once for Management and the Intel cell, as
    a suggestion for anyone else. One made from an assumption tests it.

    Raises:
        HTTPException: 422 for an empty or long text, an unknown level, not exactly one thing to sit under, or a
            requirement that is not on the list; 404 or 409 for a hypothesis that is not on the plan; 409 when the
            plan is full, or as many suggestions as may wait are waiting; and what `assumptions.untested` refuses.
    """
    words = _checked_words(new.text)
    question_order.check_level(new.level)
    require_one(new.parent)
    suggested.hold(db, ws)
    require_open(db, ws, new.parent)
    assumption = assumptions.untested(db, ws, new.known_id) if new.known_id is not None else None
    q = PlanQuestion(
        org_id=ws.org_id,
        workspace_id=ws.id,
        hypothesis_id=new.parent.hypothesis_id,
        requirement_id=new.parent.requirement_id,
        text=words,
        level=new.level,
        created_by=p.id,
    )
    detail = {"assumption": assumption.id} if assumption else {}
    if service.decides(p):
        _check_not_full(db, ws)
        q.position = question_order.end_of(db, ws.id, q.level)
        suggested.add(db, p, q, **detail)
    else:
        suggested.suggest(db, p, q, **detail)
    if assumption:
        assumptions.test_with(db, assumption, q)
    service.announce(db, ws.id)
    return q


def edit(db: Session, p: Principal, ws: Workspace, q: PlanQuestion, *, wanted: Edit) -> PlanQuestion:
    """Change a question's words, or what it sits under. Management and the Intel cell change one on the plan directly,
    and anyone else suggests a change to it; the person who suggested one that is waiting changes their own.

    Returns:
        The question on the plan, or the suggestion that takes the place of the person's own.

    Raises:
        HTTPException: 404 for one no longer on the plan; 409 for someone else's suggestion, or when a suggestion can't
            be made; 422 when it changes nothing; and as `add` for what it sets.
    """
    suggested.hold(db, ws, q)
    if suggested.is_own_waiting(p, q):
        return _suggest_again(db, p, q, _difference(db, ws, q, wanted))
    suggested.require_current(q)
    values = _difference(db, ws, q, wanted)
    if service.decides(p):
        _set(q, values)
        suggested.changed(db, p, q, list(values))
    else:
        suggested.suggest_change(db, p, q, fields=list(values), values=values)
    service.announce(db, ws.id)
    return q


def _set(q: PlanQuestion, values: Mapping[str, str]) -> None:
    """Set these fields of a question. One that is put under something no longer sits under what it did."""
    if _moved_to(values) != NOWHERE:
        q.hypothesis_id = q.requirement_id = None
    for name, value in values.items():
        setattr(q, name, value)


def _suggest_again(db: Session, p: Principal, old: PlanQuestion, values: Mapping[str, str]) -> PlanQuestion:
    """Suggest a question again in other words, or under something else, in the place of the waiting one."""
    new = PlanQuestion(
        org_id=old.org_id,
        workspace_id=old.workspace_id,
        hypothesis_id=old.hypothesis_id,
        requirement_id=old.requirement_id,
        text=old.text,
        level=old.level,
        created_by=p.id,
    )
    _set(new, values)
    suggested.suggest_again(db, p, old, new)
    assumptions.follow(db, old, new)
    service.announce(db, old.workspace_id)
    return new


# ---- deciding ---------------------------------------------------------------------------------------------


def approve(db: Session, p: Principal, ws: Workspace, q: PlanQuestion) -> PlanQuestion:
    """Approve a suggestion: a new question goes on the plan, at the end of its level; a change is made to the one it
    names, the fields it sets and no others.

    Returns:
        The question that is on the plan.

    Raises:
        HTTPException: 403 for anyone but Management and the Intel cell; 409 when it is not waiting, the plan is full,
            or what it would sit under is no longer on the plan or the list.
    """
    service.require_decider(db, p, "approve or decline a suggested question")
    approved = suggested.approve(db, p, ws, q, join=partial(_join, db, ws), apply=partial(_apply, db))
    service.announce(db, ws.id)
    return approved


def _join(db: Session, ws: Workspace, q: PlanQuestion) -> None:
    """Give a suggested question its place on the plan."""
    _check_not_full(db, ws)
    require_still_open(db, Parent(q.hypothesis_id, q.requirement_id))
    q.position = question_order.end_of(db, ws.id, q.level)


def _apply(db: Session, change: PlanQuestion, target: PlanQuestion) -> None:
    """Make an approved change to the question it names."""
    values = {name: getattr(change, name) for name in change.change_fields}
    require_still_open(db, _moved_to(values))
    _set(target, values)


def decline(db: Session, p: Principal, ws: Workspace, q: PlanQuestion) -> None:
    """Decline a suggestion, a new question or a change; the plan stays as it is.

    Raises:
        HTTPException: 403 for anyone but Management and the Intel cell; 409 when it is not waiting.
    """
    service.require_decider(db, p, "approve or decline a suggested question")
    suggested.decline(db, p, ws, q)
    service.announce(db, ws.id)


def withdraw(db: Session, p: Principal, ws: Workspace, q: PlanQuestion) -> None:
    """Withdraw a suggestion the person made, a new question or a change; the plan stays as it is.

    Raises:
        HTTPException: 403 when someone else made it; 409 when it is not waiting.
    """
    suggested.withdraw(db, p, ws, q)
    service.announce(db, ws.id)


def remove(db: Session, p: Principal, ws: Workspace, q: PlanQuestion) -> None:
    """Take a question off the plan, for good; a change waiting on it is declined. Its answers are kept.

    Raises:
        HTTPException: 403 for anyone but Management and the Intel cell; 404 when it is not on the plan; 409 for a
            suggestion.
    """
    service.require_decider(db, p, "take a question off the plan")
    suggested.hold_current(db, ws, q)
    suggested.remove(db, p, q)
    service.announce(db, ws.id)
