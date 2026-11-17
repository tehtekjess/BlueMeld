"""Requirement routes: the list, writing and ordering it, closing, answering (SPEC 2.19)."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..core.principal import Principal, current_principal
from ..db import get_db
from ..serialize import OkOut
from . import service
from .views import RequirementDetailOut, RequirementOut, TeamRequirementOut, ser_detail, ser_for_team, ser_requirements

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
    """Add a requirement at the end of the list."""
    service.require_writer(db, p)
    r = service.create(db, p, body.text, body.why)
    db.commit()
    return ser_requirements(db, [r])[0]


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
    text: str
    confidence: str


@router.post("/requirements/{req_id}/answer")
def answer_requirement(
    req_id: str, body: RequirementAnswerIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> RequirementOut:
    """The Intel cell answers a requirement; earlier answers are kept."""
    r = service.get_requirement(db, p, req_id)
    service.answer(db, p, r, text=body.text, confidence=body.confidence)
    db.commit()
    return ser_requirements(db, [r])[0]
