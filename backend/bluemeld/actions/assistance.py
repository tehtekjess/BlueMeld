"""Gold assistance requests: a team asks the Gold cell how to do something on a platform, on a
card of its board; Gold replies on the board, and either side resolves the question."""

from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..boards.models import AuthorRole, Card, CardKind, Investigation
from ..boards.service import post_card, touch
from ..core.audit import audit
from ..core.principal import Principal
from ..db import utcnow
from ..integrations.outbox import emit, inv_ref
from ..realtime import publish
from .models import AssistanceRequest, AssistanceStatus


def ask_gold(
    db: Session, p: Principal, inv: Investigation, *, platform: str, question: str, card_id: str | None = None
) -> AssistanceRequest:
    """Post the question on the board (as a reply to `card_id`, when given) and open the request
    in the Gold queue.

    Raises:
        HTTPException: 422 for an empty question or a card not on the board.
    """
    if not question.strip():
        raise HTTPException(422, "Write the question")
    if card_id:
        c = db.get(Card, card_id)
        if not c or c.investigation_id != inv.id:
            raise HTTPException(422, "That card is not on this board")
    q_card = post_card(
        db,
        p,
        inv,
        body=question,
        kind=CardKind.NOTE,
        reply_to_id=card_id,
        tags=["ask-gold"],
        meta={"type": "assistance", "platform": platform},
    )
    asr = AssistanceRequest(
        org_id=inv.org_id,
        workspace_id=inv.workspace_id,
        investigation_id=inv.id,
        card_id=q_card.id,
        platform=platform or "",
        question=question,
        requested_by=p.id,
    )
    db.add(asr)
    db.flush()
    q_card.meta = {**q_card.meta, "assistance_request_id": asr.id}
    emit(
        db,
        inv.org_id,
        "assistance_request.opened",
        {"investigation": inv_ref(inv), "assistance_request": {"id": asr.id, "platform": asr.platform}},
        workspace_id=inv.workspace_id,
    )
    audit(db, p, "assistance.opened", target_type="assistance_request", target_id=asr.id)
    publish(db, "gold", "assistance", assistance_request_id=asr.id)
    return asr


def gold_reply(db: Session, p: Principal, asr: AssistanceRequest, body: str, *, resolve: bool = False) -> Card:
    """Gold's reply, posted on the board under the question; with `resolve` it also closes the
    request (409 once it is resolved)."""
    inv = db.get(Investigation, asr.investigation_id)
    if asr.status == AssistanceStatus.RESOLVED:
        raise HTTPException(409, "This question is already resolved")
    assert inv is not None  # nosec B101  # assistance requests are deleted with their investigation
    card = post_card(
        db,
        p,
        inv,
        body=body,
        kind=CardKind.GOLD,
        reply_to_id=asr.card_id,
        role=AuthorRole.GOLD,
        meta={"assistance_request_id": asr.id},
    )
    asr.status = AssistanceStatus.RESOLVED if resolve else AssistanceStatus.ANSWERED
    if resolve:
        asr.resolved_by = p.id
        asr.resolved_at = utcnow()
    publish(db, "gold", "assistance", assistance_request_id=asr.id)
    return card


def resolve_assistance(db: Session, p: Principal, asr: AssistanceRequest) -> None:
    """Close the question: it leaves the Gold queue."""
    asr.status = AssistanceStatus.RESOLVED
    asr.resolved_by = p.id
    asr.resolved_at = utcnow()
    inv = db.get(Investigation, asr.investigation_id)
    assert inv is not None  # nosec B101  # assistance requests are deleted with their investigation
    touch(db, inv, "assistance")
    publish(db, "gold", "assistance", assistance_request_id=asr.id)
