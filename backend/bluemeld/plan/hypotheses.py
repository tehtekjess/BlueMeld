"""A team's hypotheses: what it thinks the actor did, each under one ATT&CK tactic (SPEC 2.21).

Management and the Intel cell add, change and remove them; anyone else who reads the plan suggests one, or a change to
one, for them to approve (`suggested.py` holds the rules of that). Every function here that changes something takes the
team's row first, and none commits."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from enum import StrEnum
from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Tactic
from ..core.audit import audit
from ..core.models import Workspace
from ..core.principal import Principal
from ..core.scoping import not_found, require
from ..core.written_text import checked_text
from ..db import utcnow
from ..requirements.models import Requirement
from . import service, suggested, supports
from .models import VERDICTS, PlanHypothesis
from .suggested import ItemState

MAX_TEXT_CHARS: Final = 1000
MAX_WHY_CHARS: Final = 2000
# How many hypotheses may be on one team's plan at once.
MAX_CURRENT: Final = 100


class HypothesisField(StrEnum):
    """What an edit may set. A suggested change names the ones it sets by these (`change_fields`); it never sets the
    verdict."""

    TACTIC = "tactic"
    TEXT = "text"
    WHY = "why"
    REQUIREMENTS = "requirement_ids"
    VERDICT = "verdict"


@dataclass(frozen=True)
class NewHypothesis:
    """A hypothesis as it is sent."""

    tactic: str
    text: str
    why: str = ""
    requirement_ids: Sequence[str] = ()


@dataclass(frozen=True)
class Edit:
    """What an edit asks for; None for what it leaves alone."""

    tactic: str | None = None
    text: str | None = None
    why: str | None = None
    verdict: str | None = None
    requirement_ids: Sequence[str] | None = None


@dataclass(frozen=True)
class _Difference:
    """What an edit would change of a hypothesis: the columns, with their new values, and the requirements it would be
    left with (None when those stay as they are)."""

    values: Mapping[str, str]
    supports: set[str] | None

    def fields(self) -> list[str]:
        """The names of what it changes."""
        return [*self.values, *([HypothesisField.REQUIREMENTS] if self.supports is not None else [])]


# ---- what is sent, checked --------------------------------------------------------------------------------


def _checked_words(text: str) -> str:
    return checked_text(text, limit=MAX_TEXT_CHARS, empty="Write the hypothesis", what="the hypothesis")


def _checked_why(why: str) -> str:
    return checked_text(why, limit=MAX_WHY_CHARS, empty=None, what="why you think so")


def _check_tactic(db: Session, tactic: str) -> None:
    """422 for a tactic the server's ATT&CK catalog doesn't hold."""
    if db.scalar(select(Tactic.id).where(Tactic.shortname == tactic)) is None:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Choose a tactic from the ATT&CK matrix")


def _checked_verdict(verdict: str) -> str:
    if verdict not in VERDICTS:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, "Choose whether the hypothesis is being tested, supported or refuted"
        )
    return verdict


def _difference(db: Session, h: PlanHypothesis, wanted: Edit) -> _Difference:
    """What an edit would change of a hypothesis, checked. What it sends as it already is, such as a tactic that has
    since left the catalog, is not a change.

    Raises:
        HTTPException: 422 when it changes nothing, or for a value that isn't one the field takes.
    """
    sent: dict[str, str] = {}
    if wanted.tactic is not None:
        sent[HypothesisField.TACTIC] = wanted.tactic
    if wanted.text is not None:
        sent[HypothesisField.TEXT] = _checked_words(wanted.text)
    if wanted.why is not None:
        sent[HypothesisField.WHY] = _checked_why(wanted.why)
    if wanted.verdict is not None:
        sent[HypothesisField.VERDICT] = _checked_verdict(wanted.verdict)
    values = {name: value for name, value in sent.items() if getattr(h, name) != value}
    if HypothesisField.TACTIC in values:
        _check_tactic(db, values[HypothesisField.TACTIC])
    difference = _Difference(values, _supports_changed(db, h, wanted.requirement_ids))
    if not difference.fields():
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "The hypothesis already says that")
    return difference


def _supports_changed(db: Session, h: PlanHypothesis, req_ids: Sequence[str] | None) -> set[str] | None:
    """The requirements an edit would leave a hypothesis with, the new ones checked; None when it leaves them as they
    are."""
    if req_ids is None:
        return None
    have, wanted = supports.tied(db, h.id), supports.with_off_list(db, h, req_ids)
    supports.check_on_list(db, h.org_id, wanted - have)
    return None if wanted == have else wanted


def _check_room(db: Session, ws: Workspace) -> None:
    """409 when the plan holds as many hypotheses as it may. Call it with the team's row held."""
    if suggested.current_count(db, PlanHypothesis, ws.id) >= MAX_CURRENT:
        raise HTTPException(HTTPStatus.CONFLICT, f"Keep to {MAX_CURRENT} hypotheses: remove one first")


# ---- adding and changing --------------------------------------------------------------------------------


def add(db: Session, p: Principal, ws: Workspace, new: NewHypothesis) -> PlanHypothesis:
    """Add a hypothesis to the team's plan: on it at once for Management and the Intel cell, as a suggestion for anyone
    else.

    Raises:
        HTTPException: 422 for an unknown tactic, an empty or long text, a long reason, or a requirement that is not
            on the list; 409 when the plan is full, or as many suggestions as may wait are waiting.
    """
    words, why = _checked_words(new.text), _checked_why(new.why)
    _check_tactic(db, new.tactic)
    supports.check_on_list(db, ws.org_id, new.requirement_ids)
    suggested.hold(db, ws)
    h = PlanHypothesis(org_id=ws.org_id, workspace_id=ws.id, tactic=new.tactic, text=words, why=why, created_by=p.id)
    if service.decides(p):
        _check_room(db, ws)
        _store(db, h, ItemState.CURRENT, set(new.requirement_ids))
        audit(db, p, "plan.hypothesis_added", target_type="plan_hypothesis", target_id=h.id, workspace_id=ws.id)
    else:
        suggested.check_room(db, p, ws.id)
        _store(db, h, ItemState.SUGGESTED, set(new.requirement_ids))
        audit(db, p, "plan.hypothesis_suggested", target_type="plan_hypothesis", target_id=h.id, workspace_id=ws.id)
    service.announce(db, ws.id)
    return h


def _store(db: Session, h: PlanHypothesis, state: ItemState, req_ids: set[str]) -> None:
    h.state = state
    db.add(h)
    db.flush()  # the requirements it supports refer to it
    supports.set_tied(db, h, req_ids)


def edit(db: Session, p: Principal, ws: Workspace, h: PlanHypothesis, *, wanted: Edit) -> PlanHypothesis:
    """Change a hypothesis. Management and the Intel cell change one on the plan directly, and anyone else suggests a
    change to it; the person who suggested one that is waiting changes their own.

    Returns:
        The hypothesis on the plan, or the suggestion that takes the place of the person's own.

    Raises:
        HTTPException: 403 for a verdict from anyone but Management and the Intel cell; 404 for one no longer on the
            plan; 409 for someone else's suggestion, or when a suggestion can't be made; 422 when it changes nothing,
            or for a value that isn't one the field takes.
    """
    if wanted.verdict is not None:
        service.require_decider(db, p, "say whether a hypothesis holds")
    suggested.hold(db, ws, h)
    if suggested.is_waiting_new(h) and h.created_by == p.id and wanted.verdict is None:
        return _suggest_again(db, p, h, _difference(db, h, wanted))
    suggested.require_current(h)
    difference = _difference(db, h, wanted)
    if service.decides(p):
        _change(db, p, h, difference)
    else:
        _suggest_change(db, p, h, difference)
    service.announce(db, ws.id)
    return h


def _change(db: Session, p: Principal, h: PlanHypothesis, difference: _Difference) -> None:
    for name, value in difference.values.items():
        setattr(h, name, value)
    if difference.supports is not None:
        supports.set_tied(db, h, difference.supports)
    h.updated_at = utcnow()
    audit(
        db,
        p,
        "plan.hypothesis_changed",
        target_type="plan_hypothesis",
        target_id=h.id,
        workspace_id=h.workspace_id,
        fields=difference.fields(),
    )


def _suggest_change(db: Session, p: Principal, h: PlanHypothesis, difference: _Difference) -> None:
    fields = difference.fields()
    change = suggested.suggest_change(db, p, h, fields=fields, values=difference.values)
    if difference.supports is not None:
        supports.set_tied(db, change, difference.supports)
    audit(
        db,
        p,
        "plan.hypothesis_change_suggested",
        target_type="plan_hypothesis",
        target_id=h.id,
        workspace_id=h.workspace_id,
        change=change.id,
        fields=fields,
    )


def _suggest_again(db: Session, p: Principal, old: PlanHypothesis, difference: _Difference) -> PlanHypothesis:
    """Suggest a hypothesis again in other words: a row of its own takes the waiting one's place, so nobody approves
    words they haven't seen."""
    suggested.settle(p, old, ItemState.WITHDRAWN)
    said: dict[str, str] = {"tactic": old.tactic, "text": old.text, "why": old.why, **difference.values}
    new = PlanHypothesis(org_id=old.org_id, workspace_id=old.workspace_id, created_by=p.id, **said)
    ties = difference.supports if difference.supports is not None else supports.tied(db, old.id)
    _store(db, new, ItemState.SUGGESTED, ties)
    audit(
        db,
        p,
        "plan.hypothesis_suggested",
        target_type="plan_hypothesis",
        target_id=new.id,
        workspace_id=old.workspace_id,
        replaces=old.id,
    )
    service.announce(db, old.workspace_id)
    return new


# ---- deciding -------------------------------------------------------------------------------------------


def approve(db: Session, p: Principal, ws: Workspace, h: PlanHypothesis) -> PlanHypothesis:
    """Approve a suggestion: a new hypothesis goes on the plan; a change is made to the one it names, the fields it sets
    and no others.

    Returns:
        The hypothesis that is on the plan.

    Raises:
        HTTPException: 403 for anyone but Management and the Intel cell; 409 when it is not waiting, or the plan is
            full.
    """
    service.require_decider(db, p, "approve or decline a suggested hypothesis")
    suggested.hold(db, ws, h)
    suggested.require_waiting(h)
    if h.changes_id is None:
        _check_room(db, ws)
        suggested.settle(p, h, ItemState.CURRENT)
        approved = h
    else:
        approved = _apply(db, h, h.changes_id)
        suggested.settle(p, h, ItemState.APPLIED)
    audit(
        db,
        p,
        "plan.hypothesis_approved",
        target_type="plan_hypothesis",
        target_id=approved.id,
        workspace_id=ws.id,
        **_as_change(h),
    )
    service.announce(db, ws.id)
    return approved


def _as_change(h: PlanHypothesis) -> dict[str, object]:
    """What the audit keeps of a suggested change: its own id, and the fields it sets."""
    return {"change": h.id, "fields": h.change_fields} if h.changes_id else {}


def _apply(db: Session, change: PlanHypothesis, target_id: str) -> PlanHypothesis:
    """Make an approved change to the hypothesis it names: the fields it sets, and no others."""
    target = db.get(PlanHypothesis, target_id)
    if target is None:
        raise not_found("The hypothesis was not found")
    for name in change.change_fields:
        if name == HypothesisField.REQUIREMENTS:
            supports.set_tied(db, target, supports.tied(db, change.id))
        else:
            setattr(target, name, getattr(change, name))
    target.updated_at = utcnow()
    return target


def decline(db: Session, p: Principal, ws: Workspace, h: PlanHypothesis) -> None:
    """Decline a suggestion, a new hypothesis or a change; the plan stays as it is.

    Raises:
        HTTPException: 403 for anyone but Management and the Intel cell; 409 when it is not waiting.
    """
    service.require_decider(db, p, "approve or decline a suggested hypothesis")
    suggested.hold(db, ws, h)
    suggested.require_waiting(h)
    suggested.settle(p, h, ItemState.DECLINED)
    audit(
        db,
        p,
        "plan.hypothesis_declined",
        target_type="plan_hypothesis",
        target_id=h.changes_id or h.id,
        workspace_id=ws.id,
        **_as_change(h),
    )
    service.announce(db, ws.id)


def withdraw(db: Session, p: Principal, ws: Workspace, h: PlanHypothesis) -> None:
    """Withdraw a suggestion the person made, a new hypothesis or a change; the plan stays as it is.

    Raises:
        HTTPException: 403 when someone else made it; 409 when it is not waiting.
    """
    require(h.created_by == p.id, "Only the person who suggested it withdraws it")
    suggested.hold(db, ws, h)
    suggested.require_waiting(h)
    suggested.settle(p, h, ItemState.WITHDRAWN)
    audit(
        db,
        p,
        "plan.hypothesis_withdrawn",
        target_type="plan_hypothesis",
        target_id=h.changes_id or h.id,
        workspace_id=ws.id,
        **_as_change(h),
    )
    service.announce(db, ws.id)


def remove(db: Session, p: Principal, ws: Workspace, h: PlanHypothesis) -> None:
    """Take a hypothesis off the plan; a change waiting on it is declined.

    Raises:
        HTTPException: 403 for anyone but Management and the Intel cell; 404 when it is not on the plan; 409 for a
            suggestion.
    """
    service.require_decider(db, p, "take a hypothesis off the plan")
    suggested.hold(db, ws, h)
    suggested.require_current(h)
    waiting = suggested.waiting_changes(db, PlanHypothesis, [h.id]).values()
    for change in waiting:
        suggested.settle(p, change, ItemState.DECLINED)
    suggested.settle(p, h, ItemState.REMOVED)
    audit(
        db,
        p,
        "plan.hypothesis_removed",
        target_type="plan_hypothesis",
        target_id=h.id,
        workspace_id=ws.id,
        declined=[change.id for change in waiting],
    )
    service.announce(db, ws.id)


# ---- from a requirement ---------------------------------------------------------------------------------


def set_supporting(db: Session, p: Principal, ws: Workspace, r: Requirement, *, hyp_ids: Sequence[str]) -> None:
    """Choose which of the team's hypotheses support a requirement: these, and no others.

    Raises:
        HTTPException: 403 for anyone but Management and the Intel cell; 404 for a hypothesis that is not on the plan;
            409 for one that is waiting for approval; 422 for a requirement that is not on the list.
    """
    service.require_decider(db, p, "choose which hypotheses support a requirement")
    suggested.hold(db, ws)
    db.refresh(r)  # one closed since the route read it is seen
    supports.check_on_list(db, ws.org_id, [r.id])
    rows = {h.id: h for h in suggested.shown(db, PlanHypothesis, ws.id)}
    for hyp_id in hyp_ids:
        if hyp_id not in rows:
            raise not_found("The hypothesis was not found")
        suggested.require_current(rows[hyp_id])
    changed = supports.set_supporting(
        db, r.id, [h for h in rows.values() if h.state == ItemState.CURRENT], set(hyp_ids)
    )
    if not changed:
        return
    for h in changed:
        h.updated_at = utcnow()
    audit(
        db,
        p,
        "plan.requirement_hypotheses_set",
        target_type="requirement",
        target_id=r.id,
        workspace_id=ws.id,
        hypotheses=sorted(set(hyp_ids)),
    )
    service.announce(db, ws.id)
