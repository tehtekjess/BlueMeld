"""Environment uploads: storing a diagram or asset list, building a map proposal from it (a CSV
is read at once; a diagram goes to the map agent), and accepting the reviewed proposal into a
workspace or the COP."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Final

from fastapi import HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..agents.adapter import models_usable
from ..config import get_settings
from ..cop.build import apply_cop_proposal
from ..core.audit import audit
from ..core.locks import lock_and_reload
from ..core.models import Organization
from ..core.principal import Principal
from ..core.scoping import get_workspace, not_found
from ..db import new_id
from ..integrations.outbox import enqueue
from ..realtime import publish
from ..storage import get_storage, sha256_hex
from .inventory import apply_proposal
from .models import EnvUpload, SystemSource, UploadKind, UploadStatus, UploadTarget
from .proposals import parse_asset_csv

BYTES_PER_MB: Final = 1024 * 1024
MAX_FILENAME_CHARS: Final = 300
DEFAULT_FILENAME: Final = "upload"
DEFAULT_MIME: Final = "application/octet-stream"
ASSET_LIST_EXTENSIONS: Final = (".csv", ".txt")
ASSET_LIST_MIME_TYPES: Final = frozenset({"text/csv", "text/plain"})
# The diagrams the map agent reads, by content type, and the bytes a file of that type starts with.
DIAGRAM_SIGNATURES: Final[Mapping[str, bytes]] = {
    "image/png": b"\x89PNG\r\n\x1a\n",
    "image/jpeg": b"\xff\xd8\xff",
    "application/pdf": b"%PDF-",
}
NOT_A_DIAGRAM: Final = "Diagrams are PNG, JPG, or PDF; asset lists are CSV"
TEXT_ENCODING: Final = "utf-8"
NO_MODEL_ERROR: Final = (
    "The organization's model policy is off, so diagrams cannot be read. Upload a CSV asset list instead."
)
GAVE_UP_ERROR: Final = (
    "The map agent failed to read this diagram several times. Build the map again to retry, or upload a CSV "
    "asset list instead."
)


def _is_diagram(mime: str, data: bytes) -> bool:
    """Whether a file is a PNG, JPEG or PDF by both its declared type and its first bytes."""
    signature = DIAGRAM_SIGNATURES.get(mime.split(";")[0].strip().lower())
    return signature is not None and data.startswith(signature)


def _upload_kind(filename: str, mime: str) -> str:
    """A CSV or text file is an asset list; anything else is a diagram."""
    if filename.lower().endswith(ASSET_LIST_EXTENSIONS) or mime in ASSET_LIST_MIME_TYPES:
        return UploadKind.ASSET_LIST
    return UploadKind.DIAGRAM


def save_upload(db: Session, p: Principal, file: UploadFile, *, target: str, ws_id: str | None = None) -> EnvUpload:
    """Store an uploaded diagram or asset list (flushed, so it has an id).

    Args:
        db: The request's session; the caller commits.
        p: Who uploaded it.
        file: The upload; at most the deployment's `max_upload_mb`.
        target: The `UploadTarget` its proposal will feed.
        ws_id: The workspace, or None for a COP build.

    Raises:
        HTTPException: 413 when the file is too large; 422 when it is neither a CSV nor a PNG,
            JPG, or PDF diagram (its declared type and its first bytes must agree).
    """
    limit = get_settings().max_upload_mb * BYTES_PER_MB
    data = file.file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, f"Files are limited to {get_settings().max_upload_mb} MB")
    fname = file.filename or DEFAULT_FILENAME
    mime = file.content_type or DEFAULT_MIME
    kind = _upload_kind(fname, mime)
    if kind == UploadKind.DIAGRAM and not _is_diagram(mime, data):
        raise HTTPException(422, NOT_A_DIAGRAM)
    key = f"{p.org_id}/{ws_id or 'org'}/uploads/{new_id('obj')}"
    get_storage().put(key, data, mime)
    u = EnvUpload(
        workspace_id=ws_id,
        org_id=p.org_id,
        kind=kind,
        filename=fname[:MAX_FILENAME_CHARS],
        storage_key=key,
        sha256=sha256_hex(data),
        mime=mime,
        size=len(data),
        uploaded_by=p.id,
        target=target,
    )
    db.add(u)
    db.flush()
    return u


def workspace_uploads(db: Session, ws_id: str) -> list[EnvUpload]:
    """The workspace's uploads, newest first."""
    return list(
        db.scalars(
            select(EnvUpload)
            .where(EnvUpload.workspace_id == ws_id)
            .order_by(EnvUpload.created_at.desc(), EnvUpload.id.desc())
        ).all()
    )


def load_upload(db: Session, p: Principal, upload_id: str) -> EnvUpload:
    """An upload `p` may work on: a member of its workspace, or (for a COP build) Intel or an admin.

    Raises:
        HTTPException: 404 when there is no such upload or `p` may not see it.
    """
    u = db.get(EnvUpload, upload_id)
    if not u:
        raise not_found("The upload was not found")
    if u.workspace_id:
        get_workspace(db, p, u.workspace_id, "member")
    elif u.org_id != p.org_id or not (p.is_intel or p.is_admin):
        raise not_found("The upload was not found")
    return u


def read_asset_list(u: EnvUpload) -> dict[str, Any]:
    """The proposal an uploaded asset list spells (see `proposals.parse_asset_csv`)."""
    return parse_asset_csv(get_storage().get(u.storage_key).decode(TEXT_ENCODING, errors="replace"))


def _announce(db: Session, u: EnvUpload) -> None:
    """Tell the upload's workspace (or, for a COP build, the Intel cell) that its status changed."""
    publish(db, f"ws:{u.workspace_id}" if u.workspace_id else "intel", "upload", upload_id=u.id, status=u.status)


def _read_now(db: Session, u: EnvUpload) -> None:
    u.proposal_json = read_asset_list(u)
    u.status = UploadStatus.PROPOSAL_READY
    _announce(db, u)


def give_up_reading(db: Session, upload_id: object) -> None:
    """The map agent's job failed for good: mark the upload failed, so it can be built again.

    Args:
        db: The worker's session; the caller commits.
        upload_id: The job's `upload_id` (untyped JSON). An upload that is gone, or no longer
            being read, is left as it is.
    """
    u = db.get(EnvUpload, upload_id) if isinstance(upload_id, str) else None
    if u is None or u.status != UploadStatus.PROCESSING:
        return
    u.status = UploadStatus.FAILED
    u.error = GAVE_UP_ERROR
    _announce(db, u)


def _fail_without_model(u: EnvUpload) -> None:
    u.status = UploadStatus.FAILED
    u.error = NO_MODEL_ERROR


def _queue_for_map_agent(db: Session, p: Principal, u: EnvUpload) -> None:
    u.status = UploadStatus.PROCESSING
    enqueue(db, "map_agent", {"upload_id": u.id, "org_id": p.org_id, "user_id": p.id}, org_id=p.org_id)


def start_build(db: Session, p: Principal, u: EnvUpload) -> None:
    """Build a map proposal: an asset list is read now; a diagram is queued for the map agent, or
    fails at once when the organization's model policy leaves no model to ask."""
    if u.kind == UploadKind.ASSET_LIST:
        _read_now(db, u)
        return
    org = db.get(Organization, p.org_id)
    assert org is not None  # nosec B101  # the caller's organization exists
    if not models_usable(org.model_policy):
        _fail_without_model(u)
        _announce(db, u)
    else:
        _queue_for_map_agent(db, p, u)


def rebuild(db: Session, p: Principal, u: EnvUpload) -> None:
    """Build (or build again) the proposal of an upload that is not being read already.

    Raises:
        HTTPException: 409 while the map agent is reading it (also when a build was asked for
            at the same instant: the upload is held while one is started).
    """
    lock_and_reload(db, u)
    if u.status == UploadStatus.PROCESSING:
        raise HTTPException(409, "This upload is already being processed")
    start_build(db, p, u)


def discard(db: Session, u: EnvUpload) -> None:
    """Set the upload's proposal aside; nothing it proposed is applied (a map agent still reading
    it leaves it discarded)."""
    u.status = UploadStatus.DISCARDED
    _announce(db, u)


def mark_accepted(u: EnvUpload, proposal: Mapping[str, Any], result: Mapping[str, object]) -> None:
    """Record that the upload's proposal was applied, and what applying it made."""
    u.status = UploadStatus.ACCEPTED
    u.proposal_json = {**proposal, "result": result}


def accept(db: Session, p: Principal, u: EnvUpload, proposal: Mapping[str, Any]) -> Mapping[str, object]:
    """Apply a reviewed proposal to the upload's workspace (or the COP) and record the result.

    Args:
        db: The request's session; the caller commits.
        p: Who accepted it.
        u: The upload; its proposal must be ready.
        proposal: The proposal to apply: the reviewer's edited copy, or the upload's own.

    Returns:
        What applying it made (`ProposalResult` or the COP's `BuildResult`).

    Raises:
        HTTPException: 409 when the upload has no proposal ready.
    """
    if u.status != UploadStatus.PROPOSAL_READY:
        raise HTTPException(409, "This upload has no proposal to accept")
    result: Mapping[str, object]
    if u.target == UploadTarget.COP:
        result = apply_cop_proposal(db, p, proposal)
    else:
        assert u.workspace_id is not None  # nosec B101  # only COP uploads have no workspace
        source = SystemSource.MAP_AGENT if u.kind == UploadKind.DIAGRAM else SystemSource.CMDB
        result = apply_proposal(
            db, u.workspace_id, proposal, source=source, force_blue=u.target == UploadTarget.ORGANIZATION_MAP, p=p
        )
    mark_accepted(u, proposal, result)
    audit(db, p, "environment.map_accepted", target_type="upload", target_id=u.id, **result)
    return result
