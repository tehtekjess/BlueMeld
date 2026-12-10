"""Who owns a question on a team's plan: the person who sees to it (SPEC 2.21)."""

from __future__ import annotations

from http import HTTPStatus

from fastapi import HTTPException
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import TypedDict

from ..core.audit import audit
from ..core.models import Workspace
from ..core.principal import Principal, org_of
from ..db import utcnow
from ..linkchart import questions as team_questions
from . import service, suggested
from .models import PlanQuestion


class PlanOwnerOut(TypedDict):
    """Someone who can own a question."""

    id: str
    name: str


def people(db: Session, ws: Workspace) -> list[PlanOwnerOut]:
    """Who can own a question on the team's plan, by name: the people a question asked of the team can be for, which
    are its members and the Intel cell."""
    found: list[PlanOwnerOut] = [{"id": each["id"], "name": each["name"]} for each in team_questions.people(db, ws)]
    return sorted(found, key=lambda each: (each["name"].lower(), each["id"]))


def set_owner(db: Session, p: Principal, ws: Workspace, q: PlanQuestion, *, user_id: str | None) -> None:
    """Give a question an owner, or none.

    Raises:
        HTTPException: 403 for anyone but Management, the Intel cell and the team's lead; 404 when it is not on the
            plan; 409 for a suggestion; 422 for someone who can't own one.
    """
    service.require_orderer(db, p, ws, "choose who owns a question")
    suggested.hold_current(db, ws, q)
    if user_id is not None and user_id not in {each["id"] for each in people(db, ws)}:
        intel_cell = org_of(db, p).labels()["intel_cell"]
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, f"Choose someone on the team or in the {intel_cell} to own the question"
        )
    if user_id == q.owner_id:
        return
    q.owner_id, q.updated_at = user_id, utcnow()
    audit(
        db,
        p,
        "plan.question_owner_set",
        target_type="plan_question",
        target_id=q.id,
        workspace_id=ws.id,
        owner=user_id,
    )
    service.announce(db, ws.id)
