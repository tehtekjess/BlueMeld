"""Requirements: the few things Management needs to know about the incident, in order (SPEC 2.19).

Management and the Intel cell write, reorder, close and open them again; the Intel cell answers them,
and every answer is kept. The teams read what is asked and where it stands, never the answers, and
may file a question under a requirement that is not closed."""

from __future__ import annotations

from collections.abc import Sequence
from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..boards.models import CONFIDENCE
from ..core.audit import audit
from ..core.locks import lock, lock_and_reload
from ..core.models import Workspace
from ..core.principal import Principal, org_of
from ..core.scoping import not_found, require
from ..db import utcnow
from ..realtime import publish
from .models import SETTABLE_STATUSES, Requirement, RequirementAnswer, RequirementStatus

MAX_REQUIREMENT_CHARS: Final = 500
MAX_WHY_CHARS: Final = 2000
MAX_ANSWER_CHARS: Final = 8000
# How many requirements may be open or answered at once: a short list is the point (normally 3 to 7).
MAX_OPEN: Final = 20


def reads_answers(p: Principal) -> bool:
    """Whether the person reads the requirements whole, answers and all: Management and the Intel cell."""
    return p.is_user and (p.is_management or p.is_intel)


def require_reader(db: Session, p: Principal) -> None:
    """403 unless the person reads the requirements: Management, the Intel cell, or a team member."""
    if reads_answers(p) or (p.is_user and p.workspace_ids()):
        return
    labels = org_of(db, p).labels()
    require(False, f"Only {labels['management']}, the {labels['intel_cell']} and the teams read the requirements")


def require_whole(db: Session, p: Principal) -> None:
    """403 unless the person reads a requirement whole, answers and all: Management or the Intel cell."""
    if not reads_answers(p):
        labels = org_of(db, p).labels()
        require(False, f"Only {labels['management']} and the {labels['intel_cell']} read a requirement's answers")


def require_writer(db: Session, p: Principal) -> None:
    """403 unless the person writes the requirements: Management or the Intel cell."""
    if not reads_answers(p):
        labels = org_of(db, p).labels()
        require(False, f"Only {labels['management']} and the {labels['intel_cell']} change the requirements")


def get_requirement(db: Session, p: Principal, req_id: str) -> Requirement:
    """A requirement of the person's organization; 404 otherwise."""
    r = db.get(Requirement, req_id)
    if not r or r.org_id != p.org_id:
        raise not_found("The requirement was not found")
    return r


def ordered(db: Session, org_id: str) -> list[Requirement]:
    """The organization's requirements: the open and answered ones in their order, then the closed
    ones, most recently closed first."""
    rows = db.scalars(select(Requirement).where(Requirement.org_id == org_id)).all()
    live = sorted((r for r in rows if r.status != RequirementStatus.CLOSED), key=lambda r: (r.position, r.created_at))
    closed = sorted(
        (r for r in rows if r.status == RequirementStatus.CLOSED), key=lambda r: r.closed_at or r.created_at
    )
    return live + closed[::-1]


def _text(text: str, *, limit: int, empty: str | None, what: str) -> str:
    """The text, trimmed; 422 when it is empty (and `empty` says how to fix it) or over `limit`."""
    text = (text or "").strip()
    if not text and empty:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, empty)
    if len(text) > limit:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, f"Keep {what} to {limit} characters")
    return text


def open_count(db: Session, org_id: str) -> int:
    """How many requirements are on the list (open or answered)."""
    live = select(func.count()).where(Requirement.org_id == org_id, Requirement.status != RequirementStatus.CLOSED)
    return int(db.scalar(live) or 0)


def next_position(db: Session, org_id: str) -> int:
    """The place after the last requirement on the list."""
    last = db.scalar(select(func.max(Requirement.position)).where(Requirement.org_id == org_id))
    return 0 if last is None else last + 1


def _check_room(db: Session, p: Principal) -> None:
    """409 when the list already holds as many requirements as it may. Changes to the list's length
    and order are made one at a time per organization (its row is held until the commit), so two
    requests at once never overfill it or take the same place (SPEC 4.22)."""
    lock(db, org_of(db, p))
    if open_count(db, p.org_id) >= MAX_OPEN:
        raise HTTPException(HTTPStatus.CONFLICT, f"Keep to {MAX_OPEN} requirements: close one first")


def create(db: Session, p: Principal, text: str, why: str) -> Requirement:
    """Add a requirement at the end of the list.

    Raises:
        HTTPException: 422 for an empty or long question, or a long reason; 409 when the list is full.
    """
    text = _text(text, limit=MAX_REQUIREMENT_CHARS, empty="Write what needs to be known", what="the requirement")
    why = _text(why, limit=MAX_WHY_CHARS, empty=None, what="why it matters")
    _check_room(db, p)
    r = Requirement(org_id=p.org_id, text=text, why=why, position=next_position(db, p.org_id), created_by=p.id)
    db.add(r)
    db.flush()
    audit(db, p, "requirement.created", target_type="requirement", target_id=r.id)
    announce(db, p.org_id)
    return r


def edit(db: Session, p: Principal, r: Requirement, *, text: str | None, why: str | None) -> None:
    """Change what a requirement asks, or why it matters.

    Raises:
        HTTPException: 422 for an empty or long question, or a long reason.
    """
    if text is not None:
        r.text = _text(text, limit=MAX_REQUIREMENT_CHARS, empty="Write what needs to be known", what="the requirement")
    if why is not None:
        r.why = _text(why, limit=MAX_WHY_CHARS, empty=None, what="why it matters")
    r.updated_at = utcnow()
    audit(db, p, "requirement.edited", target_type="requirement", target_id=r.id)
    announce(db, p.org_id)


def set_status(db: Session, p: Principal, r: Requirement, status: str) -> None:
    """Close a requirement, or open it again: a closed one goes back to the end of the list, and an
    answered one opened again asks for a fresh answer (its last answer stays meanwhile).

    Raises:
        HTTPException: 422 for a status that is not set by hand; 409 when reopening would overfill the list.
    """
    if status not in SETTABLE_STATUSES:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Close the requirement, or open it again")
    lock_and_reload(db, r)  # one change of status at a time, after the last one committed
    if status == r.status:
        return
    if status == RequirementStatus.CLOSED:
        r.status, r.closed_by, r.closed_at = RequirementStatus.CLOSED, p.id, utcnow()
        audit(db, p, "requirement.closed", target_type="requirement", target_id=r.id)
    else:
        if r.status == RequirementStatus.CLOSED:
            _check_room(db, p)
            r.position = next_position(db, r.org_id)
        r.status, r.closed_by, r.closed_at = RequirementStatus.OPEN, None, None
        audit(db, p, "requirement.reopened", target_type="requirement", target_id=r.id)
    r.updated_at = utcnow()
    announce(db, p.org_id)


def reorder(db: Session, p: Principal, ids: Sequence[str]) -> None:
    """Put the open and answered requirements in this order.

    Raises:
        HTTPException: 422 unless `ids` names each of them exactly once.
    """
    lock(db, org_of(db, p))  # after any add, reopen or reorder under way
    live = {r.id: r for r in db.scalars(select(Requirement).where(Requirement.org_id == p.org_id)).all()}
    live = {k: r for k, r in live.items() if r.status != RequirementStatus.CLOSED}
    if len(ids) != len(set(ids)) or set(ids) != set(live):
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "List every requirement that is not closed, once each")
    for n, req_id in enumerate(ids):
        live[req_id].position = n
    audit(db, p, "requirement.reordered", target_type="organization", target_id=p.org_id)
    announce(db, p.org_id)


def answer(db: Session, p: Principal, r: Requirement, *, text: str, confidence: str) -> None:
    """The Intel cell answers a requirement; the answer replaces the current one and joins its history.

    Raises:
        HTTPException: 403 for anyone but the Intel cell; 409 for a closed requirement; 422 for an
            empty or long answer, or an unknown confidence.
    """
    if not (p.is_user and p.is_intel):
        require(False, f"Only the {org_of(db, p).labels()['intel_cell']} answers the requirements")
    lock_and_reload(db, r)  # a close committed meanwhile is seen
    if r.status == RequirementStatus.CLOSED:
        raise HTTPException(HTTPStatus.CONFLICT, "Open the requirement again before answering it")
    text = _text(text, limit=MAX_ANSWER_CHARS, empty="Write the answer", what="the answer")
    if confidence not in CONFIDENCE:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, f"The confidence must be one of {', '.join(CONFIDENCE)}")
    now = utcnow()
    db.add(
        RequirementAnswer(
            org_id=r.org_id, requirement_id=r.id, text=text, confidence=confidence, answered_by=p.id, answered_at=now
        )
    )
    r.status, r.answer, r.confidence, r.answered_by, r.answered_at = (
        RequirementStatus.ANSWERED,
        text,
        confidence,
        p.id,
        now,
    )
    r.updated_at = now
    audit(db, p, "requirement.answered", target_type="requirement", target_id=r.id, confidence=confidence)
    announce(db, p.org_id)


def fileable(db: Session, org_id: str, req_id: str | None) -> str | None:
    """The requirement a question is filed under (None for none), checked: it must be the
    organization's, and not closed.

    Raises:
        HTTPException: 422 for a requirement that is not found, or closed.
    """
    if not req_id:
        return None
    r = db.get(Requirement, req_id)
    if not r or r.org_id != org_id:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That requirement was not found")
    if r.status == RequirementStatus.CLOSED:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That requirement is closed")
    return r.id


def announce(db: Session, org_id: str) -> None:
    """Tell Management, the Intel cell and every team that the requirements changed."""
    publish(db, "mgmt", "requirements")
    publish(db, "intel", "requirements")
    for ws_id in db.scalars(select(Workspace.id).where(Workspace.org_id == org_id)).all():
        publish(db, f"ws:{ws_id}", "requirements")
