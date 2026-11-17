"""Gold assistance requests: the team asks on its board, the Gold cell answers from its queue."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...boards.views import card_out
from ...core.principal import Principal, current_principal
from ...core.scoping import get_investigation, require
from ...db import get_db
from ...serialize import CardOut, names_for
from .. import access, assistance
from ..models import AssistanceRequest
from ..views import ALL_STATUSES, AssistanceRequestOut, Lookups, investigations_by_id, ser_asr, workspace_names

router = APIRouter()


class AskGoldIn(BaseModel):
    """A question for the Gold cell about a platform, optionally in reply to a card."""

    platform: str = ""
    question: str
    card_id: str | None = None


class ReplyIn(BaseModel):
    """Gold's answer; `resolve` also closes the request."""

    body: str
    resolve: bool = False


@router.post("/investigations/{inv_id}/assistance-requests", status_code=201)
def ask_gold(
    inv_id: str, body: AskGoldIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> AssistanceRequestOut:
    """Ask the Gold cell a question from the board (the team); it is posted there as a card."""
    inv = get_investigation(db, p, inv_id, "team")
    asr = assistance.ask_gold(db, p, inv, platform=body.platform, question=body.question, card_id=body.card_id)
    db.commit()
    return ser_asr(asr, Lookups(names=names_for(db, [asr.requested_by]), invs={inv.id: inv}))


@router.get("/investigations/{inv_id}/assistance-requests")
def board_assistance(
    inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[AssistanceRequestOut]:
    """The board's assistance requests, newest first."""
    inv = get_investigation(db, p, inv_id)
    rows = db.scalars(
        select(AssistanceRequest)
        .where(AssistanceRequest.investigation_id == inv.id)
        .order_by(AssistanceRequest.created_at.desc(), AssistanceRequest.id.desc())
    ).all()
    lookups = Lookups(
        names=names_for(db, [u for a in rows for u in (a.requested_by, a.resolved_by)]), invs={inv.id: inv}
    )
    return [ser_asr(a, lookups) for a in rows]


@router.get("/gold/assistance")
def gold_assistance(
    status: str = "open,answered",
    platform: str | None = None,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> list[AssistanceRequestOut]:
    """The Gold cell's queue, oldest first: requests in the given states (comma-separated, or
    `all`), optionally for one platform."""
    require(p.is_gold, "Only the Gold team can do this")
    stmt = select(AssistanceRequest).where(AssistanceRequest.org_id == p.org_id)
    if status != ALL_STATUSES:
        stmt = stmt.where(AssistanceRequest.status.in_(status.split(",")))
    if platform:
        stmt = stmt.where(AssistanceRequest.platform == platform)
    rows = db.scalars(stmt.order_by(AssistanceRequest.created_at, AssistanceRequest.id)).all()
    lookups = Lookups(
        names=names_for(db, [u for a in rows for u in (a.requested_by, a.resolved_by)]),
        invs=investigations_by_id(db, (a.investigation_id for a in rows)),
        ws=workspace_names(db, p.org_id),
    )
    return [ser_asr(a, lookups) for a in rows]


@router.post("/gold/assistance/{asr_id}/reply")
def gold_reply(
    asr_id: str, body: ReplyIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CardOut:
    """Answer a question (the Gold cell); the answer is posted on the board under it."""
    require(p.is_gold, "Only the Gold team can do this")
    a = access.get_assistance(db, p, asr_id)
    if not body.body.strip():
        raise HTTPException(422, "Write the reply")
    card = assistance.gold_reply(db, p, a, body.body, resolve=body.resolve)
    db.commit()
    return card_out(db, card)


@router.post("/gold/assistance/{asr_id}/resolve")
def gold_resolve(
    asr_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """Close a question (the Gold cell or the team)."""
    a = access.get_assistance(db, p, asr_id)
    require(p.is_gold or p.in_workspace(a.workspace_id), "You are not allowed to do this")
    assistance.resolve_assistance(db, p, a)
    db.commit()
    return {"ok": True}
