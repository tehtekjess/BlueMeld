"""Management on the teams' live investigations: the boards it may open, the read-only view with
vetted badges, and comments (optionally anchored to a report, with a suggestion the team can apply)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...core.audit import audit, audit_read
from ...core.principal import Principal, current_principal
from ...core.scoping import get_management_investigation
from ...db import get_db
from ...serialize import CardOut, names_for, ser_card
from .. import portal
from .common import require_management

router = APIRouter()


@router.get("/management/investigations")
def mgmt_investigations(
    state: str = portal.ALL_BOARDS, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    """The boards Management may open live (`open`, `closed` or `all`), most recently active
    first, at most 1,000: every board of the organization when it reads boards live (SPEC 3.12),
    else those a report it may see relies on."""
    require_management(p)
    if state != portal.ALL_BOARDS and state not in portal.BOARD_STATES:
        raise HTTPException(422, "The state must be open, closed or all")
    return portal.management_boards(db, p, None if state == portal.ALL_BOARDS else state)


@router.get("/management/investigations/{inv_id}")
def mgmt_investigation(
    inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """A board Management may open live (behind a version it can see, or any when it reads boards
    live): cards, events, observables, and evidence metadata, each badged vetted (in a version) or
    working. Read-only; Management comments and suggestions go through the comments route."""
    require_management(p)
    inv = get_management_investigation(db, p, inv_id)
    out = portal.live_investigation(db, p, inv)
    audit_read(db, p, "investigation.read_live", target_type="investigation", target_id=inv.id)
    db.commit()
    return out


class MgmtCommentIn(BaseModel):
    """A Management comment, optionally anchored to a version or a report, with a suggestion."""

    body: str = ""
    ttp_report_id: str | None = None
    version_id: str | None = None
    suggestion: dict[str, Any] | None = None  # {type: tie_observable|untie_observable, observable_id, field_key}


@router.post("/management/investigations/{inv_id}/comments", status_code=201)
def mgmt_comment(
    inv_id: str, body: MgmtCommentIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CardOut:
    """A Management comment on the live investigation, optionally anchored to a TTP report and
    carrying a structured suggestion the team can apply in one click."""
    require_management(p)
    inv = get_management_investigation(db, p, inv_id)
    target = portal.CommentTarget(version_id=body.version_id, ttp_report_id=body.ttp_report_id)
    card = portal.management_comment(db, p, inv, body=body.body, target=target, suggestion=body.suggestion)
    audit(db, p, "management.commented", target_type="investigation", target_id=inv.id, card_id=card.id)
    db.commit()
    return ser_card(card, [], names_for(db, [card.author_id]))
