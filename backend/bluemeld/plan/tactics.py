"""The ATT&CK tactics of a team's plan (SPEC 2.21): the ones there are, and the ones the team expects to find nothing
under.

Management or the Intel cell marks a tactic as not expected, with the reason, while no hypothesis on the plan is under
it. The mark goes when they take it off, or when a hypothesis on the plan comes to be under the tactic. Every function
here that changes something holds the team's row, or is called with it held, and none commits."""

from __future__ import annotations

from collections.abc import Mapping
from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Tactic
from ..core.audit import audit
from ..core.models import Workspace
from ..core.principal import Principal
from ..core.written_text import checked_text
from ..db import utcnow
from . import service, suggested
from .models import PlanHypothesis, PlanUnexpectedTactic
from .suggested import ItemState

MAX_REASON_CHARS: Final = 300


def catalog_names(db: Session) -> dict[str, str]:
    """Every tactic of the server's ATT&CK catalog, by its shortname, with its name, in the matrix's order."""
    return {t.shortname: t.name for t in db.scalars(select(Tactic).order_by(Tactic.order, Tactic.id)).all()}


def in_words(tactic: str) -> str:
    """A tactic that has left the catalog, named by its shortname in words: "initial-access" is "Initial access"."""
    return tactic.replace("-", " ").capitalize()


def name_in(catalog: Mapping[str, str], tactic: str) -> str:
    """A tactic's name in the catalog (`catalog_names`), or its shortname in words when the catalog has lost it."""
    return catalog.get(tactic) or in_words(tactic)


def check_in_catalog(db: Session, tactic: str) -> None:
    """422 for a tactic the server's ATT&CK catalog doesn't hold."""
    if db.scalar(select(Tactic.id).where(Tactic.shortname == tactic)) is None:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Choose a tactic from the ATT&CK matrix")


def not_expected(db: Session, ws_id: str) -> dict[str, PlanUnexpectedTactic]:
    """The marks on the tactics the team expects to find nothing under, by tactic."""
    marks = db.scalars(select(PlanUnexpectedTactic).where(PlanUnexpectedTactic.workspace_id == ws_id)).all()
    return {mark.tactic: mark for mark in marks}


def _mark_on(db: Session, ws_id: str, tactic: str) -> PlanUnexpectedTactic | None:
    """The mark on a tactic as it is now. Call it with the team's row held."""
    return db.get(PlanUnexpectedTactic, (ws_id, tactic), populate_existing=True)


def _require_none_under(db: Session, ws_id: str, tactic: str) -> None:
    """409 while a hypothesis on the plan is under a tactic. Call it with the team's row held."""
    under = select(PlanHypothesis.id).where(
        PlanHypothesis.workspace_id == ws_id,
        PlanHypothesis.state == ItemState.CURRENT,
        PlanHypothesis.tactic == tactic,
    )
    if db.scalars(under.limit(1)).first() is not None:
        raise HTTPException(HTTPStatus.CONFLICT, "Move or remove the hypotheses under this tactic first")


def mark_not_expected(db: Session, p: Principal, ws: Workspace, tactic: str, *, reason: str) -> None:
    """Mark a tactic as not expected, or say why again: whoever changes the reason is the one who says so. The reason
    it already has changes nothing.

    Raises:
        HTTPException: 403 for anyone but Management and the Intel cell; 422 for an unknown tactic, or a reason that
            is empty or long; 409 while a hypothesis on the plan is under the tactic.
    """
    service.require_decider(db, p, "say that a tactic is not expected")
    check_in_catalog(db, tactic)
    reason = checked_text(reason, limit=MAX_REASON_CHARS, empty="Say why the tactic is not expected", what="the reason")
    suggested.hold(db, ws)
    _require_none_under(db, ws.id, tactic)
    mark = _mark_on(db, ws.id, tactic)
    if mark is None:
        mark = PlanUnexpectedTactic(workspace_id=ws.id, tactic=tactic, org_id=ws.org_id)
        db.add(mark)
    elif mark.reason == reason:
        return
    mark.reason, mark.marked_by, mark.marked_at = reason, p.id, utcnow()
    db.flush()  # written while the team's row is held, and not at the commit (`suggested.hold`)
    audit(
        db,
        p,
        "plan.tactic_not_expected",
        target_type="plan_tactic",
        target_id=tactic,
        workspace_id=ws.id,
        reason=reason,
    )
    service.announce(db, ws.id)


def mark_expected(db: Session, p: Principal, ws: Workspace, tactic: str) -> None:
    """Take the mark off a tactic.

    Raises:
        HTTPException: 403 for anyone but Management and the Intel cell; 409 when the tactic isn't marked.
    """
    service.require_decider(db, p, "say that a tactic is expected")
    suggested.hold(db, ws)
    mark = _mark_on(db, ws.id, tactic)
    if mark is None:
        raise HTTPException(HTTPStatus.CONFLICT, "The tactic is not marked as not expected")
    _clear(db, p, mark)
    service.announce(db, ws.id)


def expect_under(db: Session, p: Principal, h: PlanHypothesis) -> None:
    """Take the mark, if it has one, off the tactic of a hypothesis that has come to be on the plan under it. Call it
    with the team's row held; the caller announces the change."""
    mark = _mark_on(db, h.workspace_id, h.tactic)
    if mark is not None:
        _clear(db, p, mark, hypothesis=h.id)


def _clear(db: Session, p: Principal, mark: PlanUnexpectedTactic, **detail: object) -> None:
    db.delete(mark)
    db.flush()  # as in `mark_not_expected`
    audit(
        db,
        p,
        "plan.tactic_expected",
        target_type="plan_tactic",
        target_id=mark.tactic,
        workspace_id=mark.workspace_id,
        **detail,
    )
