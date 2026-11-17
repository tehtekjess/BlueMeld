"""Bulletins: composed by the Intel cell (or drafted by a fusion app), released to workspaces."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..boards import service as board_service
from ..boards.models import Investigation
from ..boards.views import BoardHeader, board_header
from ..core.markings import get_delivered_bulletin, marking_clause
from ..core.models import AccessMode, Acknowledgement, AckTarget, ApiScope, Workspace
from ..core.principal import Principal, current_principal
from ..core.scoping import get_ttp_report, get_workspace, require
from ..db import UTCTime, get_db
from ..serialize import iso, names_for
from . import service
from .models import Bulletin, BulletinStatus, BulletinWorkspace
from .views import intel_detail, ser_bulletin

router = APIRouter(prefix="/v1", tags=["bulletins"])


# ---- workspace side -----------------------------------------------------------------------


@router.get("/workspaces/{ws_id}/bulletins")
def workspace_bulletins(
    ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    """The bulletins delivered to the workspace within the reader's clearance, newest first, each
    with the board started from it here (if any). Service accounts need reports:read."""
    ws = get_workspace(db, p, ws_id, AccessMode.READ, scope=ApiScope.REPORTS_READ)
    rows = db.execute(
        select(Bulletin, BulletinWorkspace)
        .join(BulletinWorkspace, BulletinWorkspace.bulletin_id == Bulletin.id)
        .where(
            BulletinWorkspace.workspace_id == ws.id,
            Bulletin.status == BulletinStatus.PUBLISHED,
            marking_clause(p, Bulletin.tlp),
        )
        .order_by(Bulletin.published_at.desc(), Bulletin.id.desc())
    ).all()
    started = {
        i.bulletin_id: i
        for i in db.scalars(
            select(Investigation).where(Investigation.workspace_id == ws.id, Investigation.bulletin_id.is_not(None))
        ).all()
    }
    return [
        ser_bulletin(
            b,
            intel=False,
            extra={
                "delivered_at": iso(bw.delivered_at),
                "investigation": {"id": started[b.id].id, "number": started[b.id].number} if b.id in started else None,
            },
        )
        for b, bw in rows
    ]


class StartIn(BaseModel):
    """The workspace to hunt in, and the board's title (else "Hunt: <bulletin title>")."""

    workspace_id: str
    title: str | None = None


class StartedBoard(BoardHeader):
    """The board's header, and whether the board had already been started from this bulletin."""

    existing: bool


def _open_hunt(
    db: Session, p: Principal, ws: Workspace, b: Bulletin, *, title: str | None
) -> tuple[Investigation, bool]:
    """Open (and commit) the hunt's board. When someone started one from the bulletin since the
    caller checked, the unique index refuses a second board, and theirs is returned instead.

    Returns:
        The board, and whether it was started before (by someone else).
    """
    try:
        inv = board_service.create_investigation(
            db,
            p,
            ws,
            title or f"Hunt: {b.title}",
            origin="observation",
            origin_detail="bulletin",
            bulletin_id=b.id,
            first_note=service.first_note(b),
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        theirs = service.existing_hunt(db, ws.id, b)
        if theirs is None:
            raise  # refused for another reason
        return theirs, True
    return inv, False


@router.post(
    "/bulletins/{bul_id}/start-investigation",
    status_code=201,
    responses={HTTPStatus.OK.value: {"model": StartedBoard, "description": "The board already started from it here"}},
)
def start_from_bulletin(
    bul_id: str,
    body: StartIn,
    response: Response,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> StartedBoard:
    """Start a hunt from a bulletin. One board per bulletin and workspace: when someone already
    started one here, even at the same instant, that board comes back (200, `existing: true`)
    instead of a second one."""
    ws = get_workspace(db, p, body.workspace_id, AccessMode.MEMBER)
    b = get_delivered_bulletin(db, p, bul_id, ws.id)
    existing = service.existing_hunt(db, ws.id, b)
    inv, started_before = (existing, True) if existing is not None else _open_hunt(db, p, ws, b, title=body.title)
    if started_before:
        response.status_code = HTTPStatus.OK
    return {**board_header(db, p, inv), "existing": started_before}


# ---- Intel side ---------------------------------------------------------------------------


class BulletinIn(BaseModel):
    """A bulletin's fields; an edit sends only what changes."""

    title: str | None = None
    body: str | None = None
    what_to_look_for: str | None = None
    technique_ids: list[str] | None = None
    indicators: list[dict[str, Any]] | None = None  # [{type or kind, subtype, value, note}]
    target_class: str | None = None
    tlp: str | None = None
    all_workspaces: bool | None = None
    workspace_ids: list[str] | None = None
    name_source: bool | None = None
    source_note: str | None = None
    source_ttp_report_ids: list[str] | None = None


@router.get("/intel/bulletins")
def intel_bulletins(
    status: str | None = None, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    """The organization's bulletins, newest first; `status` filters by comma-separated statuses."""
    require(p.is_intel, "Only the Intel cell can do this")
    stmt = select(Bulletin).where(Bulletin.org_id == p.org_id)
    if status:
        stmt = stmt.where(Bulletin.status.in_(status.split(",")))
    rows = db.scalars(stmt.order_by(Bulletin.created_at.desc(), Bulletin.id.desc())).all()
    names = names_for(db, [u for b in rows for u in (b.created_by, b.published_by)])
    return [ser_bulletin(b, intel=True, names=names) for b in rows]


@router.post("/intel/bulletins", status_code=201)
def create_bulletin(
    body: BulletinIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Draft a bulletin (the Intel cell, or a fusion app holding `bulletins:draft`)."""
    b = service.create_draft(db, p, body.model_dump(exclude_unset=True))
    db.commit()
    return ser_bulletin(b, intel=True)


class FromTTPIn(BaseModel):
    """The TTP reports to compose a bulletin from."""

    ttp_report_ids: list[str]


@router.post("/intel/bulletins/from-ttp-reports", status_code=201)
def draft_from_ttp_reports(
    body: FromTTPIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Prefill a draft from TTP reports: their techniques and their vetted IOCs (never other
    observables). Nothing names the source workspace."""
    require(p.is_intel, "Only the Intel cell can do this")
    ttps = [get_ttp_report(db, p, i, AccessMode.INTEL) for i in dict.fromkeys(body.ttp_report_ids)]
    if not ttps:
        raise HTTPException(422, "Pick at least one TTP report")
    b = service.draft_from_reports(db, p, ttps)
    db.commit()
    return ser_bulletin(b, intel=True)


@router.get("/intel/bulletins/{bul_id}")
def intel_bulletin(
    bul_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """One bulletin with the TTP reports it was composed from, its deliveries, and who
    acknowledged it."""
    require(p.is_intel, "Only the Intel cell can do this")
    return intel_detail(db, service.get_bulletin(db, p, bul_id))


@router.patch("/intel/bulletins/{bul_id}")
def update_bulletin(
    bul_id: str, body: BulletinIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Edit a bulletin that is not published yet; a service account edits only its own drafts."""
    require(service.can_draft(p), "Only the Intel cell can do this")
    b = service.get_bulletin(db, p, bul_id)
    service.edit_draft(db, p, b, body.model_dump(exclude_unset=True))
    db.commit()
    return ser_bulletin(b, intel=True)


@router.delete("/intel/bulletins/{bul_id}")
def delete_bulletin(
    bul_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """Delete a bulletin that is not published."""
    require(p.is_intel, "Only the Intel cell can do this")
    service.delete_draft(db, p, service.get_bulletin(db, p, bul_id))
    db.commit()
    return {"ok": True}


class PublishIn(BaseModel):
    """When to publish: a future time schedules the bulletin; none (or a past one) publishes now."""

    scheduled_for: UTCTime | None = None


@router.post("/intel/bulletins/{bul_id}/publish")
def publish_bulletin(
    bul_id: str,
    body: PublishIn = Body(default=PublishIn()),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """The Intel lead releases a bulletin to its workspaces, now or at `scheduled_for`."""
    require(p.is_intel_lead, "Only the Intel lead publishes bulletins")
    b = service.get_bulletin(db, p, bul_id)
    service.release(db, p, b, scheduled_for=body.scheduled_for)
    db.commit()
    return ser_bulletin(b, intel=True)


# ---- Management ---------------------------------------------------------------------------


@router.get("/management/bulletins")
def mgmt_bulletins(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    """The organization's published bulletins within the reader's clearance (Intel: all), newest
    first, with whether the reader has acknowledged each."""
    require(p.is_management or p.is_gold or p.is_intel, "You are not allowed to do this")
    rows = db.scalars(
        select(Bulletin)
        .where(
            Bulletin.org_id == p.org_id, Bulletin.status == BulletinStatus.PUBLISHED, marking_clause(p, Bulletin.tlp)
        )
        .order_by(Bulletin.published_at.desc(), Bulletin.id.desc())
    ).all()
    acks = set(
        db.scalars(
            select(Acknowledgement.target_id).where(
                Acknowledgement.user_id == p.id, Acknowledgement.target_type == AckTarget.BULLETIN
            )
        ).all()
    )
    return [ser_bulletin(b, intel=False, extra={"acknowledged": b.id in acks}) for b in rows]
