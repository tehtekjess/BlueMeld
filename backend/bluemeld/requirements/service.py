"""Requirements: the few things Management needs to know about the incident, in order (SPEC 2.19).

Management adds them, and anyone else who reads them suggests one (`suggestions.py`). Management and the Intel
cell edit, reorder, close and open them again, and answer them, for the incident or for one team; every answer is
kept. The list (`GET /requirements`) shows a team what is asked and where it stands; a team's plan shows it why,
and the answers for the incident and for the team. A question is filed under a requirement on the list."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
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
from ..core.written_text import checked_text
from ..db import utcnow
from ..realtime import publish
from .models import (
    LIVE_STATUSES,
    SET_ASIDE_STATUSES,
    SETTABLE_STATUSES,
    Requirement,
    RequirementAnswer,
    RequirementStatus,
)

MAX_REQUIREMENT_CHARS: Final = 500
MAX_WHY_CHARS: Final = 2000
MAX_ANSWER_CHARS: Final = 8000
# How many requirements may be open or answered at once: a short list is the point (normally 3 to 7).
MAX_OPEN: Final = 20


def reads_answers(p: Principal) -> bool:
    """Whether the person reads the requirements whole, answers and all, and answers them: Management and the Intel
    cell."""
    return p.is_user and (p.is_management or p.is_intel)


def adds(p: Principal) -> bool:
    """Whether the person adds a requirement to the list, and approves one suggested: Management. Anyone else who
    reads the requirements suggests one."""
    return p.is_user and p.is_management


def reads(p: Principal) -> bool:
    """Whether the person reads the requirements, and suggests one: Management, the Intel cell, or a team member."""
    return reads_answers(p) or (p.is_user and bool(p.workspace_ids()))


def require_reader(db: Session, p: Principal) -> None:
    """403 unless the person reads the requirements: Management, the Intel cell, or a team member."""
    if not reads(p):
        labels = org_of(db, p).labels()
        require(False, f"Only {labels['management']}, the {labels['intel_cell']} and the teams read the requirements")


def require_suggester(db: Session, p: Principal) -> None:
    """403 unless the person adds or suggests a requirement: Management, the Intel cell, or a team member."""
    if not reads(p):
        labels = org_of(db, p).labels()
        require(False, f"Only {labels['management']}, the {labels['intel_cell']} and the teams suggest requirements")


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
    """A requirement of the person's organization, on the list, closed or waiting for approval; 404 otherwise (a
    suggestion declined or withdrawn is shown nowhere)."""
    r = db.get(Requirement, req_id)
    if not r or r.org_id != p.org_id or r.status in SET_ASIDE_STATUSES:
        raise not_found("The requirement was not found")
    return r


def require_approved(r: Requirement) -> None:
    """409 for a suggestion: it is approved or declined as it is, before anything else is done with it."""
    if r.status == RequirementStatus.SUGGESTED:
        raise HTTPException(HTTPStatus.CONFLICT, "Approve the suggested requirement first")


def ordered(db: Session, org_id: str) -> list[Requirement]:
    """The organization's requirements: the open and answered ones in their order, then the closed
    ones, most recently closed first."""
    rows = db.scalars(select(Requirement).where(Requirement.org_id == org_id)).all()
    live = sorted((r for r in rows if r.status in LIVE_STATUSES), key=lambda r: (r.position, r.created_at))
    closed = sorted(
        (r for r in rows if r.status == RequirementStatus.CLOSED), key=lambda r: r.closed_at or r.created_at
    )
    return live + closed[::-1]


def on_list(db: Session, org_id: str) -> list[Requirement]:
    """The open and answered requirements, in their order."""
    return [r for r in ordered(db, org_id) if r.status in LIVE_STATUSES]


def open_count(db: Session, org_id: str) -> int:
    """How many requirements are on the list (open or answered)."""
    live = select(func.count()).where(Requirement.org_id == org_id, Requirement.status.in_(LIVE_STATUSES))
    return int(db.scalar(live) or 0)


def next_position(db: Session, org_id: str) -> int:
    """The place after the last requirement on the list."""
    last = db.scalar(select(func.max(Requirement.position)).where(Requirement.org_id == org_id))
    return 0 if last is None else last + 1


def check_room(db: Session, p: Principal) -> None:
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
    text = checked_text(text, limit=MAX_REQUIREMENT_CHARS, empty="Write what needs to be known", what="the requirement")
    why = checked_text(why, limit=MAX_WHY_CHARS, empty=None, what="why it matters")
    check_room(db, p)
    r = Requirement(org_id=p.org_id, text=text, why=why, position=next_position(db, p.org_id), created_by=p.id)
    db.add(r)
    db.flush()
    audit(db, p, "requirement.created", target_type="requirement", target_id=r.id)
    announce(db, p.org_id)
    return r


def edit(db: Session, p: Principal, r: Requirement, *, text: str | None, why: str | None) -> None:
    """Change what a requirement asks, or why it matters.

    Raises:
        HTTPException: 422 for an empty or long question, or a long reason; 409 for a suggestion.
    """
    require_approved(r)
    if text is not None:
        r.text = checked_text(
            text, limit=MAX_REQUIREMENT_CHARS, empty="Write what needs to be known", what="the requirement"
        )
    if why is not None:
        r.why = checked_text(why, limit=MAX_WHY_CHARS, empty=None, what="why it matters")
    r.updated_at = utcnow()
    audit(db, p, "requirement.edited", target_type="requirement", target_id=r.id)
    announce(db, p.org_id)


def set_status(db: Session, p: Principal, r: Requirement, status: str) -> None:
    """Close a requirement, or open it again: a closed one goes back to the end of the list, and an
    answered one opened again asks for a fresh answer (its last answer stays meanwhile).

    Raises:
        HTTPException: 422 for a status that is not set by hand; 409 when reopening would overfill the list, or for
            a suggestion.
    """
    if status not in SETTABLE_STATUSES:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Close the requirement, or open it again")
    lock_and_reload(db, r)  # one change of status at a time, after the last one committed
    require_approved(r)
    if status == r.status:
        return
    if status == RequirementStatus.CLOSED:
        r.status, r.closed_by, r.closed_at = RequirementStatus.CLOSED, p.id, utcnow()
        audit(db, p, "requirement.closed", target_type="requirement", target_id=r.id)
    else:
        if r.status == RequirementStatus.CLOSED:
            check_room(db, p)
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
    rows = select(Requirement).where(Requirement.org_id == p.org_id, Requirement.status.in_(LIVE_STATUSES))
    # The requirements first, by id, then the organization's row: answering or closing one holds it and reads the
    # organization's row as it commits (core/principal.py), so the other order deadlocks with it.
    for r in db.scalars(rows.order_by(Requirement.id)).all():
        lock(db, r)
    lock(db, org_of(db, p))  # after any add, approval, reopen or reorder under way
    live = {r.id: r for r in db.scalars(rows).all()}  # read again: one added or closed meanwhile counts
    if len(ids) != len(set(ids)) or set(ids) != set(live):
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "List every requirement that is not closed, once each")
    for n, req_id in enumerate(ids):
        live[req_id].position = n
    audit(db, p, "requirement.reordered", target_type="organization", target_id=p.org_id)
    announce(db, p.org_id)


@dataclass(frozen=True)
class Answer:
    """An answer as it is sent: its text and confidence, and the team it answers for (none for the incident)."""

    text: str
    confidence: str
    workspace_id: str | None = None


def answer(db: Session, p: Principal, r: Requirement, a: Answer) -> None:
    """Management or the Intel cell answers a requirement, for the incident or for one team. The answer replaces
    the current one for the same and joins the history; only the incident's answer makes the requirement answered.

    Raises:
        HTTPException: 403 for anyone but Management and the Intel cell; 409 for a closed requirement or a
            suggestion; 422 for an empty or long answer, an unknown confidence, or a team not in the organization.
    """
    if not reads_answers(p):
        labels = org_of(db, p).labels()
        require(False, f"Only {labels['management']} and the {labels['intel_cell']} answer the requirements")
    lock_and_reload(db, r)  # a close committed meanwhile is seen
    require_approved(r)
    if r.status == RequirementStatus.CLOSED:
        raise HTTPException(HTTPStatus.CONFLICT, "Open the requirement again before answering it")
    text = checked_text(a.text, limit=MAX_ANSWER_CHARS, empty="Write the answer", what="the answer")
    if a.confidence not in CONFIDENCE:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, f"The confidence must be one of {', '.join(CONFIDENCE)}")
    team = _team_answered_for(db, p, a.workspace_id)
    now = utcnow()
    db.add(
        RequirementAnswer(
            org_id=r.org_id,
            requirement_id=r.id,
            workspace_id=team,
            text=text,
            confidence=a.confidence,
            answered_by=p.id,
            answered_at=now,
        )
    )
    if team is None:
        r.status, r.answer, r.confidence, r.answered_by, r.answered_at = (
            RequirementStatus.ANSWERED,
            text,
            a.confidence,
            p.id,
            now,
        )
    r.updated_at = now
    audit(
        db,
        p,
        "requirement.answered",
        target_type="requirement",
        target_id=r.id,
        confidence=a.confidence,
        workspace_id=team,
    )
    announce(db, p.org_id)


def _team_answered_for(db: Session, p: Principal, ws_id: str | None) -> str | None:
    """The team an answer is for, checked: one of the organization's; none for the incident's answer.

    Raises:
        HTTPException: 422 for a team that is not the organization's.
    """
    if not ws_id:
        return None
    ws = db.get(Workspace, ws_id)
    if not ws or ws.org_id != p.org_id:
        team = org_of(db, p).labels()["workspace"].lower()
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, f"The {team} to answer for was not found")
    return ws.id


def team_answers(db: Session, ws_id: str, req_ids: Sequence[str]) -> dict[str, RequirementAnswer]:
    """The current answer for one team to each of these requirements that has one."""
    rows = db.scalars(
        select(RequirementAnswer)
        .where(RequirementAnswer.workspace_id == ws_id, RequirementAnswer.requirement_id.in_(req_ids))
        .order_by(RequirementAnswer.answered_at, RequirementAnswer.id)
    ).all()
    return {a.requirement_id: a for a in rows}  # the newest for each wins


def fileable(db: Session, org_id: str, req_id: str | None) -> str | None:
    """The requirement a question is filed under (None for none), checked: it must be the
    organization's, and on the list.

    Raises:
        HTTPException: 422 for a requirement that is not found, closed, or waiting for approval.
    """
    if not req_id:
        return None
    r = db.get(Requirement, req_id)
    if not r or r.org_id != org_id or r.status in SET_ASIDE_STATUSES:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That requirement was not found")
    if r.status == RequirementStatus.SUGGESTED:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That requirement is waiting for approval")
    if r.status == RequirementStatus.CLOSED:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That requirement is closed")
    return r.id


def announce(db: Session, org_id: str) -> None:
    """Tell Management, the Intel cell and every team that the requirements changed."""
    publish(db, "mgmt", "requirements")
    publish(db, "intel", "requirements")
    for ws_id in db.scalars(select(Workspace.id).where(Workspace.org_id == org_id)).all():
        publish(db, f"ws:{ws_id}", "requirements")
