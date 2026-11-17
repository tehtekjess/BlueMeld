"""The reports API: draft replays, the Intel console for TTP reports and their
versions, and the Management portal (versions within TLP clearance, bulk decisions, the live
read-only investigation with vetted badges, structured comments, read receipts).

Each resource has its own module in `routes/`; `router` includes them in the order the routes
were declared, so overlapping paths resolve as before.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..boards.views import card_out
from ..core.principal import Principal, current_principal
from ..core.scoping import get_card
from ..db import get_db
from ..serialize import CardOut
from ..ttp import service as ttp_service
from .routes import (
    acknowledgements,
    intel_boards,
    intel_lists,
    intel_review,
    management,
    management_live,
    replays,
    version_drafts,
    versions,
)

router = APIRouter(prefix="/v1", tags=["reports"])

for _part in (
    replays,
    intel_lists,
    intel_review,
    version_drafts,
    intel_boards,
    versions,
    management,
    management_live,
):
    router.include_router(_part.router)


# The suggestion route stays in this module: linkchart has a `SuggestionAnswerIn` too, so the OpenAPI
# schema names this one by its module path (`bluemeld__reports__router__SuggestionIn`).
class SuggestionAnswerIn(BaseModel):
    """The team's answer to a suggestion: `apply` or `decline` (a decline needs a note)."""

    action: str  # apply | decline
    note: str = ""


@router.post("/cards/{card_id}/suggestion")
def resolve_suggestion(
    card_id: str, body: SuggestionAnswerIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CardOut:
    """Apply or decline the open suggestion on a Management comment card."""
    card, _ = get_card(db, p, card_id)
    ttp_service.resolve_suggestion(db, p, card, body.action, note=body.note)
    db.commit()
    return card_out(db, card)


router.include_router(acknowledgements.router)
