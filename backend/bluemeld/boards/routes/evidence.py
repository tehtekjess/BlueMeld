"""Board routes for evidence: uploading, reading the metadata, downloading the verified bytes,
editing, tombstoning, and the board's evidence list with what relies on each item."""

from __future__ import annotations

from collections.abc import Iterator, Sequence
from http import HTTPStatus
from itertools import chain
from typing import Any, Final

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and FastAPI turns a route's
# return annotation into its response model.
from typing_extensions import TypedDict

from ...api_errors import error, file_response
from ...config import get_settings
from ...core.audit import audit
from ...core.downloads import content_disposition
from ...core.models import AccessMode
from ...core.principal import Principal, current_principal
from ...core.scoping import get_evidence, get_investigation, readable_evidence, require
from ...db import get_db
from ...observables.models import InvestigationObservable
from ...reports.assemble import evidence_dict
from ...serialize import CardOut, EvidenceOut, names_for, ser_evidence
from ...storage import IntegrityError, StorageReadError, read_verified
from ...ttp.models import TTPReportEvidence
from .. import service
from ..evidence import DEFAULT_FILENAME, delete_tombstoned_object
from ..models import Event, Evidence, Investigation
from ..views import card_out

router = APIRouter()

BYTES_PER_MB: Final = 1024 * 1024
# Types a browser may show inline; everything else downloads as an attachment.
INLINE_SAFE: Final = frozenset({"image/png", "image/jpeg", "image/gif", "image/webp", "text/plain"})


class EvidenceUploaded(TypedDict):
    """The new evidence and the card that carries it."""

    evidence: EvidenceOut
    card: CardOut


@router.post("/investigations/{inv_id}/evidence", status_code=201)
def upload_evidence(
    inv_id: str,
    *,
    file: UploadFile = File(...),
    caption: str = Form(""),
    body: str = Form(""),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> EvidenceUploaded:
    """Upload a file as evidence (the team), on a new image or file card; `body` is the card's
    text. The file is hashed on arrival; files over the configured size limit are refused (413)."""
    inv = get_investigation(db, p, inv_id, AccessMode.TEAM)
    max_mb = get_settings().max_upload_mb
    limit = max_mb * BYTES_PER_MB
    data = file.file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, f"Files are limited to {max_mb} MB")
    upload = service.Upload(
        filename=file.filename or DEFAULT_FILENAME, data=data, mime=file.content_type, caption=caption, body=body
    )
    ev, card = service.upload_evidence(db, p, inv, upload)
    db.commit()
    return {"evidence": ser_evidence(ev), "card": card_out(db, card)}


@router.get("/evidence/{ev_id}")
def evidence_meta(ev_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> EvidenceOut:
    """A piece of evidence's metadata: hash, size, type, caption, and whether it is tombstoned."""
    ev, _ = get_evidence(db, p, ev_id)
    return ser_evidence(ev, names_for(db, [ev.uploaded_by]))


@router.get(
    "/evidence/{ev_id}/download",
    response_class=Response,
    responses={
        HTTPStatus.OK.value: file_response("The evidence file, in its own media type", "*/*"),
        HTTPStatus.GONE.value: error("The evidence was tombstoned, or its stored object is missing"),
        HTTPStatus.INTERNAL_SERVER_ERROR.value: error("The stored file failed its integrity check"),
    },
)
def download_evidence(
    ev_id: str, inline: bool = False, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> Response:
    """The evidence's bytes, checked against the hash taken on arrival; every download is
    audited. A tombstoned or missing object is gone (410); a hash mismatch is audited and fails
    (500). With `inline`, images and plain text are shown in the browser rather than saved."""
    ev, inv = get_evidence(db, p, ev_id, content=True)
    if ev.tombstoned_at or not ev.storage_key:
        raise HTTPException(HTTPStatus.GONE, "This evidence was tombstoned; only its hash and audit trail remain")
    data = _read_or_audit(db, p, ev, ev.storage_key)
    audit(db, p, "evidence.downloaded", target_type="evidence", target_id=ev.id, investigation_id=inv.id)
    db.commit()
    return _download(ev, data, inline=inline)


def _read_or_audit(db: Session, p: Principal, ev: Evidence, key: str) -> bytes:
    """The stored bytes, verified. A mismatch is audited (and committed) before it fails."""
    try:
        return read_verified(key, ev.sha256)
    except IntegrityError as exc:
        audit(
            db,
            p,
            "evidence.hash_mismatch",
            target_type="evidence",
            target_id=ev.id,
            investigation_id=ev.investigation_id,
        )
        db.commit()
        raise HTTPException(
            HTTPStatus.INTERNAL_SERVER_ERROR, "Stored evidence failed its integrity check; the event has been audited"
        ) from exc
    except (FileNotFoundError, StorageReadError) as exc:  # S3 answers a missing object with StorageReadError
        raise HTTPException(
            HTTPStatus.GONE, "The evidence file is missing from storage; ask an administrator to restore it"
        ) from exc


def _download(ev: Evidence, data: bytes, *, inline: bool) -> Response:
    mime = ev.mime.split(";")[0]
    disposition = "inline" if (inline and mime in INLINE_SAFE) else "attachment"
    # An attachment keeps its own type: nosniff and the sandbox policy stop the browser rendering it.
    return Response(
        content=data,
        media_type=mime,
        headers={
            "Content-Disposition": content_disposition(disposition, ev.filename or f"{ev.id}.txt"),
            "X-Content-SHA256": ev.sha256,
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox",
            "Cache-Control": "private, max-age=300",
        },
    )


class EvidencePatch(BaseModel):
    """Changes to a piece of evidence; a missing field is left as it is."""

    caption: str | None = None
    management_visible: bool | None = None
    evidence_type: str | None = None


@router.patch("/evidence/{ev_id}")
def patch_evidence(
    ev_id: str, body: EvidencePatch, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> EvidenceOut:
    """Edit evidence: the caption (the team or the Intel lead) and type (the team or Intel) while
    the board is open, and whether management may see it (the Intel lead; not once tombstoned).
    Anyone else who can read the evidence gets 403, whatever the body asks."""
    ev, inv = get_evidence(db, p, ev_id)
    require(p.in_workspace(inv.workspace_id) or p.is_intel, "Only the team or Intel edits evidence")
    service.update_evidence(
        db,
        p,
        inv,
        ev,
        caption=body.caption,
        management_visible=body.management_visible,
        evidence_type=body.evidence_type,
    )
    db.commit()
    return ser_evidence(ev)


class TombstoneIn(BaseModel):
    """Why the evidence is tombstoned; required, and kept in the audit trail."""

    reason: str


@router.post("/evidence/{ev_id}/tombstone")
def tombstone(
    ev_id: str, body: TombstoneIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> EvidenceOut:
    """A lead tombstones evidence: its bytes and text are dropped, its hash and audit trail kept.
    Refused under legal hold (409). The bytes are deleted once the tombstone is committed;
    tombstoning again deletes bytes a failed delete left."""
    ev, inv = get_evidence(db, p, ev_id)
    require(p.is_lead(inv.workspace_id), "Only a lead can tombstone evidence")
    service.tombstone_evidence(db, p, inv, ev, reason=body.reason)
    db.commit()
    delete_tombstoned_object(db, ev)
    return ser_evidence(ev)


@router.get("/investigations/{inv_id}/evidence")
def list_evidence(
    inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    """The board's evidence with what relies on each item: events, observables, TTP reports. Gold
    and executors get only the evidence their tasks cite."""
    inv = get_investigation(db, p, inv_id)
    readable = readable_evidence(db, p, inv)
    rows = [
        e
        for e in db.scalars(
            select(Evidence).where(Evidence.investigation_id == inv.id).order_by(Evidence.created_at, Evidence.id)
        ).all()
        if readable is None or e.id in readable
    ]
    refs: dict[str, list[str]] = {}
    for ev_id, ref in chain(_event_refs(db, inv), _observable_refs(db, inv), _ttp_refs(db, rows)):
        refs.setdefault(ev_id, []).append(ref)
    names = names_for(db, [r.uploaded_by for r in rows])
    return [evidence_dict(r, names, refs.get(r.id, []), include_text=True) for r in rows]


def _event_refs(db: Session, inv: Investigation) -> Iterator[tuple[str, str]]:
    for e in db.scalars(select(Event).where(Event.investigation_id == inv.id).order_by(Event.created_at, Event.id)):
        for i in e.evidence_ids or []:
            yield i, f"event:{e.id}"


def _observable_refs(db: Session, inv: Investigation) -> Iterator[tuple[str, str]]:
    links = db.scalars(
        select(InvestigationObservable)
        .where(InvestigationObservable.investigation_id == inv.id)
        .order_by(InvestigationObservable.added_at, InvestigationObservable.id)
    )
    for link in links.all():
        for i in link.evidence_ids or []:
            yield i, f"observable:{link.observable_id}"


def _ttp_refs(db: Session, rows: Sequence[Evidence]) -> Iterator[tuple[str, str]]:
    ids = [r.id for r in rows]
    if not ids:
        return
    for te in db.scalars(
        select(TTPReportEvidence)
        .where(TTPReportEvidence.evidence_id.in_(ids))
        .order_by(TTPReportEvidence.evidence_id, TTPReportEvidence.ttp_report_id)
    ).all():
        yield te.evidence_id, f"ttp_report:{te.ttp_report_id}"
