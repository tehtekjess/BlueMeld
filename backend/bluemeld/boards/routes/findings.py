"""Board routes for Add findings: read pasted output for the values and events it holds, then save
it all at once (`boards.findings`)."""

from __future__ import annotations

from typing import Final

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ...core.models import AccessMode
from ...core.principal import Principal, current_principal
from ...core.scoping import get_investigation
from ...db import UTCTime, get_db
from ...observables.service import MAX_VALUE_CHARS
from .. import service
from ..constants import MAX_EVENT_VALUES, QUERY_MAX_CHARS
from ..events import DESCRIPTION_MAX_CHARS
from ..evidence import CAPTION_MAX_CHARS
from ..findings import (
    MAX_FINDING_EVENTS,
    MAX_FINDING_VALUES,
    SOURCE_MAX_CHARS,
    TEXT_MAX_CHARS,
    FindingsPreview,
    SavedFindings,
)
from ..searches import Search, TimeSpan

router = APIRouter()
# The longest observable type or subtype key, and event field (time, kind, precision, confidence) a body names.
KEY_MAX_CHARS: Final = 60


class PreviewIn(BaseModel):
    """The pasted text, and where it was found (for the caption)."""

    text: str = Field(max_length=TEXT_MAX_CHARS)
    source: str = Field("", max_length=SOURCE_MAX_CHARS)


@router.post("/investigations/{inv_id}/findings/preview")
def preview_findings(
    inv_id: str, body: PreviewIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> FindingsPreview:
    """What the text holds: its values (each with whether the board has it, it names a known
    system, and it is common), the events its timestamped lines suggest, and the evidence type and
    caption it would be saved with. The team only; nothing is saved."""
    inv = get_investigation(db, p, inv_id, AccessMode.TEAM)
    return service.preview_findings(db, inv, body.text, source=body.source)


class EndpointIn(BaseModel):
    """An event's source or target, as an observable."""

    type: str = Field(max_length=KEY_MAX_CHARS)
    value: str = Field(max_length=MAX_VALUE_CHARS)


class ValueIn(EndpointIn):
    """An observable an event names."""

    subtype: str | None = Field(None, max_length=KEY_MAX_CHARS)


class FindingValueIn(ValueIn):
    """A value to tag with the new evidence, and whether to flag it as an IOC."""

    ioc: bool = False


class FindingEventIn(BaseModel):
    """An event to make from the new card, as a suggestion gives it."""

    occurred_at: str | None = Field(None, max_length=KEY_MAX_CHARS)
    precision: str | None = Field(None, max_length=KEY_MAX_CHARS)
    kind: str | None = Field(None, max_length=KEY_MAX_CHARS)
    source: EndpointIn | None = None
    target: EndpointIn | None = None
    principal: ValueIn | None = None
    observables: list[ValueIn] = Field(default_factory=list, max_length=MAX_EVENT_VALUES)
    description_analyst: str = Field("", max_length=DESCRIPTION_MAX_CHARS)
    confidence: str | None = Field(None, max_length=KEY_MAX_CHARS)


class FindingsIn(BaseModel):
    """Findings to save: where they were found, the search that found them (with the time span it
    searched and a link to it), the output, a caption (none: the guessed one), and the values and
    events to keep."""

    source: str = Field(max_length=SOURCE_MAX_CHARS)
    query: str | None = Field(None, max_length=QUERY_MAX_CHARS)
    span_from: UTCTime | None = None
    span_to: UTCTime | None = None
    link: str = ""  # its limit counts once it is trimmed (`searches.checked_link`)
    text: str = Field(max_length=TEXT_MAX_CHARS)
    caption: str | None = Field(None, max_length=CAPTION_MAX_CHARS)
    observables: list[FindingValueIn] = Field(default_factory=list, max_length=MAX_FINDING_VALUES)
    events: list[FindingEventIn] = Field(default_factory=list, max_length=MAX_FINDING_EVENTS)


@router.post("/investigations/{inv_id}/findings", status_code=201)
def save_findings(
    inv_id: str, body: FindingsIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> SavedFindings:
    """Save findings in one go: a query card (with its time span and link), an excerpt card
    replying to it that becomes evidence, the values tagged with that evidence, and the events made
    from the card. All or nothing; the team only, on a board that is not closed."""
    inv = get_investigation(db, p, inv_id, AccessMode.TEAM)
    findings = service.Findings(
        source=body.source,
        text=body.text,
        query=body.query or "",
        search=Search(TimeSpan(body.span_from, body.span_to), body.link),
        caption=body.caption,
        values=[{"type": v.type, "subtype": v.subtype, "value": v.value, "ioc": v.ioc} for v in body.observables],
        events=[e.model_dump(exclude_none=True) for e in body.events],
    )
    saved = service.save_findings(db, p, inv, findings)
    db.commit()
    return saved
