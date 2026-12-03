"""Suggested requirements (SPEC 2.19): anyone who reads the requirements, other than Management, suggests one;
Management approves it onto the list or declines it, and whoever suggested it may withdraw it while it waits. A
suggestion doesn't count toward the list's limit until it is approved."""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.locks import lock, lock_and_reload
from ..core.principal import Principal, org_of
from ..core.scoping import require
from ..core.written_text import checked_text
from ..db import utcnow
from .models import Requirement, RequirementStatus
from .service import MAX_REQUIREMENT_CHARS, MAX_WHY_CHARS, adds, announce, check_room, next_position

# How many suggestions may wait for approval at once, so a list Management has to read stays short.
MAX_WAITING: Final = 20


def waiting(db: Session, org_id: str) -> list[Requirement]:
    """The suggestions waiting for approval, oldest first."""
    return list(
        db.scalars(
            select(Requirement)
            .where(Requirement.org_id == org_id, Requirement.status == RequirementStatus.SUGGESTED)
            .order_by(Requirement.created_at, Requirement.id)
        ).all()
    )


def suggest(db: Session, p: Principal, text: str, why: str) -> Requirement:
    """Suggest a requirement for Management to approve. Suggestions are made one at a time per organization (its row
    is held until the commit), so two at once never pass the limit.

    Raises:
        HTTPException: 422 for an empty or long question, or a long reason; 409 when as many suggestions as may wait
            are waiting.
    """
    text = checked_text(text, limit=MAX_REQUIREMENT_CHARS, empty="Write what needs to be known", what="the requirement")
    why = checked_text(why, limit=MAX_WHY_CHARS, empty=None, what="why it matters")
    org = org_of(db, p)
    lock(db, org)
    count = select(func.count()).where(
        Requirement.org_id == p.org_id, Requirement.status == RequirementStatus.SUGGESTED
    )
    if int(db.scalar(count) or 0) >= MAX_WAITING:
        management = org.labels()["management"]
        raise HTTPException(
            HTTPStatus.CONFLICT,
            f"{MAX_WAITING} suggested requirements are waiting for approval: {management} approves or declines them "
            "before more are suggested",
        )
    r = Requirement(org_id=p.org_id, text=text, why=why, status=RequirementStatus.SUGGESTED, created_by=p.id)
    db.add(r)
    db.flush()
    audit(db, p, "requirement.suggested", target_type="requirement", target_id=r.id)
    announce(db, p.org_id)
    return r


def _require_decider(db: Session, p: Principal) -> None:
    if not adds(p):
        management = org_of(db, p).labels()["management"]
        require(False, f"Only {management} approves or declines a suggested requirement")


def _require_waiting(r: Requirement) -> None:
    if r.status != RequirementStatus.SUGGESTED:
        raise HTTPException(HTTPStatus.CONFLICT, "That requirement is not waiting for approval")


def _decided(p: Principal, r: Requirement, status: RequirementStatus) -> None:
    now = utcnow()
    r.status, r.decided_by, r.decided_at, r.updated_at = status, p.id, now, now


def approve(db: Session, p: Principal, r: Requirement) -> None:
    """Management approves a suggestion: it goes to the end of the list, within the limit.

    Raises:
        HTTPException: 403 for anyone but Management; 409 when it is not waiting, or the list is full.
    """
    _require_decider(db, p)
    # The suggestion first, then the organization's row: a withdrawal or a decline holds the suggestion and reads
    # the organization's row as it commits (core/principal.py), so the other order deadlocks with it.
    lock_and_reload(db, r)
    _require_waiting(r)
    check_room(db, p)  # holds the organization's row: after any add, approval or reorder under way
    r.position = next_position(db, r.org_id)
    _decided(p, r, RequirementStatus.OPEN)
    audit(db, p, "requirement.approved", target_type="requirement", target_id=r.id)
    announce(db, p.org_id)


def decline(db: Session, p: Principal, r: Requirement) -> None:
    """Management declines a suggestion: it is kept, and shown nowhere.

    Raises:
        HTTPException: 403 for anyone but Management; 409 when it is not waiting.
    """
    _require_decider(db, p)
    lock_and_reload(db, r)
    _require_waiting(r)
    _decided(p, r, RequirementStatus.DECLINED)
    audit(db, p, "requirement.declined", target_type="requirement", target_id=r.id)
    announce(db, p.org_id)


def withdraw(db: Session, p: Principal, r: Requirement) -> None:
    """Whoever suggested a requirement withdraws it while it waits.

    Raises:
        HTTPException: 403 for anyone else; 409 when it is not waiting.
    """
    if r.created_by != p.id:
        require(False, "Only the person who suggested a requirement withdraws it")
    lock_and_reload(db, r)
    _require_waiting(r)
    _decided(p, r, RequirementStatus.WITHDRAWN)
    audit(db, p, "requirement.withdrawn", target_type="requirement", target_id=r.id)
    announce(db, p.org_id)
