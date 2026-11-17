"""The Intel cell on the teams' boards: merge a duplicate investigation into another, and post
enrichment on a board."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...boards import service
from ...boards.models import AuthorRole, CardKind
from ...boards.views import card_out
from ...core.audit import audit
from ...core.models import AccessMode
from ...core.principal import Principal, current_principal
from ...core.scoping import get_investigation, get_ttp_report
from ...db import get_db
from ...serialize import CardOut

router = APIRouter()


class IntelMergeIn(BaseModel):
    """The investigation to merge into, and a note for its stream."""

    into_id: str
    note: str = ""


@router.post("/intel/investigations/{inv_id}/merge")
def intel_merge(
    inv_id: str, body: IntelMergeIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Merge a duplicate investigation into another (see the boards' merge)."""
    inv = get_investigation(db, p, inv_id, AccessMode.INTEL)
    other = get_investigation(db, p, body.into_id, AccessMode.INTEL)
    out = service.merge_into(db, p, inv, other, note=body.note)
    db.commit()
    return {"ok": True, **out}


class EnrichIn(BaseModel):
    """Intel enrichment for a board, optionally a reply, and optionally anchored to a report."""

    body: str
    reply_to_id: str | None = None
    ttp_report_id: str | None = None


@router.post("/intel/investigations/{inv_id}/cards", status_code=201)
def intel_enrich(
    inv_id: str, body: EnrichIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CardOut:
    """Post Intel enrichment on a board, optionally a reply to one of its cards and anchored to one
    of its reports (422 for a card or a report elsewhere)."""
    inv = get_investigation(db, p, inv_id, AccessMode.INTEL)
    if not body.body.strip():
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Write the enrichment")
    ttp_id = get_ttp_report(db, p, body.ttp_report_id, AccessMode.INTEL).id if body.ttp_report_id else None
    reply_to = body.reply_to_id
    card = service.post_card(
        db, p, inv, body.body, kind=CardKind.INTEL, role=AuthorRole.INTEL, reply_to_id=reply_to, ttp_report_id=ttp_id
    )
    audit(db, p, "intel.enriched", target_type="investigation", target_id=inv.id, card_id=card.id)
    db.commit()
    return card_out(db, card)
