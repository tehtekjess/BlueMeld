"""Requirement routes: the list, writing and ordering it, closing, answering, and suggestions (SPEC 2.19)."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..core.principal import Principal, current_principal
from ..db import get_db
from ..serialize import OkOut
from . import service, suggestions
from .views import (
    RequirementDetailOut,
    RequirementOut,
    SuggestionOut,
    TeamRequirementOut,
    ser_detail,
    ser_for_team,
    ser_requirements,
    ser_suggestions,
)

router = APIRouter(prefix="/v1", tags=["requirements"])


@router.get("/requirements")
def list_requirements(
    p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[RequirementOut] | list[TeamRequirementOut]:
    """The organization's requirements in order, the closed ones last: whole for Management and the
    Intel cell, and for a team member only what each asks and where it stands."""
    service.require_reader(db, p)
    rows = service.ordered(db, p.org_id)
    return ser_requirements(db, rows) if service.reads_answers(p) else ser_for_team(rows)


class RequirementIn(BaseModel):
    text: str
    why: str = ""


@router.post("/requirements", status_code=201)
def create_requirement(
    body: RequirementIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> RequirementOut:
    """Management adds a requirement at the end of the list; anyone else who reads the requirements suggests one,
    which waits for Management's approval (its `status` is `suggested`)."""
    service.require_suggester(db, p)
    if service.adds(p):
        r = service.create(db, p, body.text, body.why)
    else:
        r = suggestions.suggest(db, p, body.text, body.why)
    db.commit()
    return ser_requirements(db, [r])[0]


@router.get("/requirements/suggestions")
def list_suggestions(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[SuggestionOut]:
    """The requirements suggested and waiting for Management's approval, oldest first."""
    service.require_reader(db, p)
    return ser_suggestions(db, suggestions.waiting(db, p.org_id))


class RequirementOrderIn(BaseModel):
    """Every requirement that is not closed, in the order wanted."""

    ids: list[str]


@router.put("/requirements/order")
def order_requirements(
    body: RequirementOrderIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Put the requirements in a new order."""
    service.require_writer(db, p)
    service.reorder(db, p, body.ids)
    db.commit()
    return {"ok": True}


@router.get("/requirements/{req_id}")
def get_requirement(
    req_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> RequirementDetailOut:
    """A requirement with every answer it was given and the questions filed under it."""
    r = service.get_requirement(db, p, req_id)
    service.require_whole(db, p)
    return ser_detail(db, r)


class RequirementPatchIn(BaseModel):
    """What to change: the question, why it matters, or its status (`open` or `closed`)."""

    text: str | None = None
    why: str | None = None
    status: str | None = None


@router.patch("/requirements/{req_id}")
def update_requirement(
    req_id: str, body: RequirementPatchIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> RequirementOut:
    """Change a requirement's question or reason, close it, or open it again."""
    service.require_writer(db, p)
    r = service.get_requirement(db, p, req_id)
    if body.text is not None or body.why is not None:
        service.edit(db, p, r, text=body.text, why=body.why)
    if body.status is not None:
        service.set_status(db, p, r, body.status)
    db.commit()
    return ser_requirements(db, [r])[0]


class RequirementAnswerIn(BaseModel):
    """The answer, how sure it is, and the team it is for (none: the incident's answer)."""

    text: str
    confidence: str
    workspace_id: str | None = None


@router.post("/requirements/{req_id}/answer")
def answer_requirement(
    req_id: str, body: RequirementAnswerIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> RequirementOut:
    """Management or the Intel cell answers a requirement, for the incident or for one team; earlier answers are
    kept."""
    r = service.get_requirement(db, p, req_id)
    service.answer(db, p, r, service.Answer(body.text, body.confidence, body.workspace_id))
    db.commit()
    return ser_requirements(db, [r])[0]


@router.post("/requirements/{req_id}/approve")
def approve_suggestion(
    req_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> RequirementOut:
    """Management approves a suggested requirement: it goes to the end of the list."""
    r = service.get_requirement(db, p, req_id)
    suggestions.approve(db, p, r)
    db.commit()
    return ser_requirements(db, [r])[0]


@router.post("/requirements/{req_id}/decline")
def decline_suggestion(req_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> OkOut:
    """Management declines a suggested requirement."""
    r = service.get_requirement(db, p, req_id)
    suggestions.decline(db, p, r)
    db.commit()
    return {"ok": True}


@router.post("/requirements/{req_id}/withdraw")
def withdraw_suggestion(req_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> OkOut:
    """Whoever suggested a requirement withdraws it while it waits."""
    r = service.get_requirement(db, p, req_id)
    suggestions.withdraw(db, p, r)
    db.commit()
    return {"ok": True}
