"""The board itself: opening, editing, closing and reopening an investigation, its hypotheses,
and its members.
"""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict, Unpack

from ..core.audit import audit
from ..core.counters import take_number
from ..core.models import Membership, Workspace
from ..core.principal import Principal
from ..db import utcnow
from ..integrations.outbox import emit, inv_ref
from ..realtime import publish
from .cards import post_card
from .guards import add_board_member, ensure_member, require_postable, touch
from .models import (
    CLOSABLE_STATUSES,
    CONFIDENCE,
    ORIGINS,
    AuthorRole,
    CardKind,
    Hypothesis,
    Investigation,
    InvestigationMember,
    InvestigationStatus,
    Origin,
)

TITLE_MAX_CHARS: Final = 300
TEXT_MAX_CHARS: Final = 20_000
NEWLINE: Final = "\n"
# The one change a None makes: it clears the confidence (other fields ignore a None).
CONFIDENCE_FIELD: Final = "assessment_confidence"


class InvestigationOptions(TypedDict, total=False):
    """What `create_investigation` takes besides the title; all optional."""

    origin: str  # `Origin`; anything else is an observation
    summary: str
    origin_detail: str | None  # alert, bulletin, intake, gold_tip...
    bulletin_id: str | None
    hypothesis: str | None
    first_note: str | None  # posted as the first card: an excerpt when it has several lines
    status: str  # `open`, or `draft` for intake
    external_ref: str | None


class InvestigationChanges(TypedDict, total=False):
    """What `update_investigation` changes. A missing or None field is left as it is, except
    `assessment_confidence`, which a None clears."""

    title: str | None
    origin: str | None
    status: str | None  # draft -> open only
    summary: str | None
    management_summary: str | None
    assessment: str | None
    assessment_confidence: str | None


# ---- opening a board ----------------------------------------------------------------------


def next_number(db: Session, ws: Workspace) -> int:
    """Take the workspace's next board number (atomically: two boards opened at once get their own)."""
    return take_number(db, ws, Workspace.next_number)


def require_no_board_from(db: Session, ws: Workspace, bulletin_id: str) -> None:
    """Refuse a second board from one bulletin in a workspace (a unique index allows one).

    Raises:
        HTTPException: 409 when a board of the workspace was already started from the bulletin.
    """
    started = db.scalar(
        select(Investigation.number).where(
            Investigation.workspace_id == ws.id, Investigation.bulletin_id == bulletin_id
        )
    )
    if started is not None:
        raise HTTPException(HTTPStatus.CONFLICT, f"#{started} was already started from this bulletin")


def create_investigation(
    db: Session, p: Principal, ws: Workspace, title: str, **options: Unpack[InvestigationOptions]
) -> Investigation:
    """Open a board in the workspace, with its first hypothesis and note when given, and
    announce it (outbox, audit, the workspace's board list).

    Raises:
        HTTPException: 422 without a title.
    """
    title = (title or "").strip()
    if not title:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "A title is the only required field")
    origin = options.get("origin")
    inv = Investigation(
        org_id=ws.org_id,
        workspace_id=ws.id,
        number=next_number(db, ws),
        status=options.get("status", InvestigationStatus.OPEN),
        title=title[:TITLE_MAX_CHARS],
        summary=(options.get("summary") or "")[:TEXT_MAX_CHARS],
        origin=origin if origin in ORIGINS else Origin.OBSERVATION,
        origin_detail=options.get("origin_detail"),
        bulletin_id=options.get("bulletin_id"),
        opened_by=p.id if p.is_user else None,
        external_ref=options.get("external_ref"),
    )
    db.add(inv)
    db.flush()
    ensure_member(db, inv, p)
    _first_entries(db, p, inv, options)
    payload = {"investigation": inv_ref(inv), "origin": inv.origin}
    emit(db, inv.org_id, "investigation.created", payload, workspace_id=inv.workspace_id)
    audit(db, p, "investigation.created", target_type="investigation", target_id=inv.id, title=inv.title)
    publish(db, f"ws:{ws.id}", "investigation", investigation_id=inv.id)
    return inv


def _first_entries(db: Session, p: Principal, inv: Investigation, options: InvestigationOptions) -> None:
    hypothesis = options.get("hypothesis")
    if hypothesis:
        add_hypothesis(db, p, inv, hypothesis)
    first_note = options.get("first_note")
    if first_note:
        kind = CardKind.EXCERPT if NEWLINE in first_note.strip() else CardKind.NOTE
        post_card(db, p, inv, body=first_note, kind=kind)


def add_hypothesis(
    db: Session, p: Principal, inv: Investigation, text: str, *, tactic: str | None = None, attack_id: str | None = None
) -> Hypothesis:
    """Add a hypothesis to the board, with a hypothesis card on the stream.

    Raises:
        HTTPException: 409 when the board is merged or closed.
    """
    require_postable(inv)
    h = Hypothesis(investigation_id=inv.id, text=text.strip(), tactic=tactic, attack_id=attack_id, author_id=p.id)
    db.add(h)
    db.flush()
    post_card(
        db,
        p,
        inv,
        kind=CardKind.HYPOTHESIS,
        body=h.text,
        meta={"hypothesis_id": h.id, "tactic": tactic, "attack_id": attack_id},
    )
    return h


# ---- editing a board ----------------------------------------------------------------------


def update_investigation(
    db: Session, p: Principal, inv: Investigation, **changes: Unpack[InvestigationChanges]
) -> None:
    """Edit the board: its title and texts (refused on a closed board), its origin, and a draft's
    opening. The caller announces the change.

    Raises:
        HTTPException: 409 when the board is closed and the title, a text or the confidence
            changes; 422 for an empty title.
    """
    title = changes.get("title")
    if title is not None:
        require_postable(inv)
        if not title.strip():
            raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "The title cannot be empty")
        inv.title = title.strip()[:TITLE_MAX_CHARS]
    origin = changes.get("origin")
    if origin in ORIGINS:
        inv.origin = origin
    if changes.get("status") == InvestigationStatus.OPEN and inv.status == InvestigationStatus.DRAFT:
        inv.status = InvestigationStatus.OPEN
        audit(db, p, "investigation.opened_from_draft", target_type="investigation", target_id=inv.id)
    _set_texts(inv, changes)
    if CONFIDENCE_FIELD in changes:
        require_postable(inv)
        confidence = changes.get(CONFIDENCE_FIELD)
        inv.assessment_confidence = confidence if confidence in CONFIDENCE else None


def _set_texts(inv: Investigation, changes: InvestigationChanges) -> None:
    texts = (
        ("summary", changes.get("summary")),
        ("management_summary", changes.get("management_summary")),
        ("assessment", changes.get("assessment")),
    )
    for field, text in texts:
        if text is not None:
            require_postable(inv)
            setattr(inv, field, text[:TEXT_MAX_CHARS])


def close_investigation(db: Session, p: Principal, inv: Investigation, *, reason: str) -> None:
    """A lead closes the board; its TTP reports carry on (a return reopens it).

    Raises:
        HTTPException: 409 unless the board is open or a draft.
    """
    if inv.status not in CLOSABLE_STATUSES:
        raise HTTPException(HTTPStatus.CONFLICT, "Only an open board can be closed")
    post_card(
        db,
        p,
        inv,
        kind=CardKind.SYSTEM,
        role=AuthorRole.SYSTEM,
        body="Closed." + (f" {reason}" if reason else ""),
        meta={"type": "status", "status": InvestigationStatus.CLOSED},
    )
    inv.status = InvestigationStatus.CLOSED
    inv.closed_at = utcnow()
    payload = {"investigation": inv_ref(inv), "reason": reason}
    emit(db, inv.org_id, "investigation.closed", payload, workspace_id=inv.workspace_id)
    audit(db, p, "investigation.closed", target_type="investigation", target_id=inv.id, reason=reason)
    touch(db, inv, "status")


def reopen_investigation(db: Session, p: Principal, inv: Investigation) -> None:
    """A lead reopens a closed board.

    Raises:
        HTTPException: 409 unless the board is closed.
    """
    if inv.status != InvestigationStatus.CLOSED:
        raise HTTPException(HTTPStatus.CONFLICT, "Only a closed board can be reopened")
    inv.status = InvestigationStatus.OPEN
    inv.closed_at = None
    post_card(
        db,
        p,
        inv,
        kind=CardKind.SYSTEM,
        role=AuthorRole.SYSTEM,
        body="Reopened.",
        meta={"type": "status", "status": InvestigationStatus.OPEN},
    )
    emit(db, inv.org_id, "investigation.reopened", {"investigation": inv_ref(inv)}, workspace_id=inv.workspace_id)
    audit(db, p, "investigation.reopened", target_type="investigation", target_id=inv.id)
    touch(db, inv, "status")


# ---- members ------------------------------------------------------------------------------


def add_member(db: Session, inv: Investigation, user_id: str) -> None:
    """Add someone from the board's workspace to its members.

    Raises:
        HTTPException: 422 when they are not in the workspace.
    """
    in_workspace = db.scalar(
        select(Membership).where(Membership.user_id == user_id, Membership.workspace_id == inv.workspace_id)
    )
    if not in_workspace:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That person is not in this workspace")
    add_board_member(db, inv.id, user_id)
    touch(db, inv, "board")


def remove_member(db: Session, inv: Investigation, user_id: str) -> None:
    """Take someone off the board's members, if they are on it."""
    m = db.get(InvestigationMember, (inv.id, user_id))
    if m:
        db.delete(m)
    touch(db, inv, "board")
