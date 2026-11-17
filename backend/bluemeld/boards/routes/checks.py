"""Board route for checks: what the team looked for and found nothing, or couldn't look for
(`boards.checks`). Log a check and Add findings' "I found nothing" both post here."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ...core.models import AccessMode
from ...core.principal import Principal, current_principal
from ...core.scoping import get_investigation
from ...db import UTCTime, get_db
from ...serialize import CardOut
from .. import service
from ..checks import DATA_SOURCE_MAX_CHARS, REASON_MAX_CHARS, WHAT_MAX_CHARS
from ..constants import PLATFORM_MAX_CHARS, QUERY_MAX_CHARS
from ..models import CheckOutcome, CheckReason
from ..searches import TimeSpan
from ..views import card_out

router = APIRouter()


class CheckIn(BaseModel):
    """A check: what was looked for (the card's text), where, the query and the time span searched
    (either end may be missing), the data source, and what came of it; a check that couldn't be run
    says why (`reason_text` gives the words for `other`, and may add to any other reason)."""

    what: str = Field(max_length=WHAT_MAX_CHARS)
    platform: str = Field(max_length=PLATFORM_MAX_CHARS)
    query: str = Field("", max_length=QUERY_MAX_CHARS)
    span_from: UTCTime | None = None
    span_to: UTCTime | None = None
    data_source: str = Field("", max_length=DATA_SOURCE_MAX_CHARS)
    outcome: CheckOutcome
    reason: CheckReason | None = None
    reason_text: str = Field("", max_length=REASON_MAX_CHARS)


@router.post("/investigations/{inv_id}/checks", status_code=201)
def log_check(
    inv_id: str, body: CheckIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CardOut:
    """Log a check on the board: a search that found nothing, or one that couldn't be run. It is a
    card of its own kind, never evidence. The team only, on a board that is not closed."""
    inv = get_investigation(db, p, inv_id, AccessMode.TEAM)
    check = service.Check(
        what=body.what,
        platform=body.platform,
        outcome=body.outcome,
        query=body.query,
        span=TimeSpan(body.span_from, body.span_to),
        data_source=body.data_source,
        reason=body.reason,
        reason_text=body.reason_text,
    )
    card = service.log_check(db, p, inv, check)
    db.commit()
    return card_out(db, card)
