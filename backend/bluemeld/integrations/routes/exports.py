"""Exports: a version in each document and indicator format, the organization export, and the close-out
package."""

from __future__ import annotations

import os
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from http import HTTPStatus
from pathlib import Path
from typing import BinaryIO, Final

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from starlette.background import BackgroundTask

from ...api_errors import error, file_response
from ...core.audit import audit
from ...core.downloads import content_disposition
from ...core.models import TLP_LEVELS, UNKNOWN_TLP_MESSAGE, Organization
from ...core.principal import Principal, current_principal, org_of
from ...core.scoping import get_version, require
from ...db import get_db, new_session
from ...incident.closeout import PlayerMissingError, build_closeout
from ...incident.org_data import write_org_export
from ...reports import exports
from ...reports.models import Version

router = APIRouter(prefix="/v1", tags=["integrations"])

PDF_MIME: Final = "application/pdf"
JSON_MIME: Final = "application/json"
ZIP_MIME: Final = "application/zip"
EXPORT_FILE_PREFIX: Final = "bluemeld-export-"  # the temporary file on the server
EXPORT_DOWNLOAD_PREFIX: Final = "bluemeld-export-"  # the name the person downloads
CLOSEOUT_DOWNLOAD_PREFIX: Final = "bluemeld-close-out-"
DOCX_MIME: Final = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
# A download's name keeps letters, digits and these from the title; anything else becomes "-".
FILENAME_SAFE_CHARS: Final = "-_"
FILENAME_TITLE_CHARS: Final = 60


@dataclass(frozen=True)
class ExportFormat:
    """One export format: its media type, file extension, and builder (version, organization name)."""

    mime: str
    extension: str
    build: Callable[[Version, str], bytes]
    indicators: bool = False  # an indicator feed: for the Intel cell, not Management
    replay: bool = False  # the standalone HTML replay, which needs the built player


EXPORT_FORMATS: Final = {
    "pdf": ExportFormat(PDF_MIME, "pdf", exports.to_pdf),
    "docx": ExportFormat(DOCX_MIME, "docx", exports.to_docx),
    "stix": ExportFormat(JSON_MIME, "stix.json", exports.to_stix, indicators=True),
    "misp": ExportFormat(JSON_MIME, "misp.json", lambda ver, _org: exports.to_misp(ver), indicators=True),
    "json": ExportFormat(JSON_MIME, "json", lambda ver, _org: exports.to_json(ver), indicators=True),
    "html": ExportFormat("text/html", "replay.html", exports.to_html, replay=True),
    "storyboard": ExportFormat(PDF_MIME, "storyboard.pdf", exports.to_storyboard),
}


def _check_replay_export(ver: Version, org: Organization) -> None:
    """The standalone replay leaves BlueMeld's controls behind, so restricted TLP needs an admin's opt-in."""
    if exports.replay_withheld(ver.tlp, org):
        raise HTTPException(403, exports.withheld_message(ver.tlp))
    if not exports.player_available():
        raise HTTPException(503, exports.PLAYER_MISSING)


def _download_name(ver: Version, extension: str) -> str:
    safe = "".join(c if c.isalnum() or c in FILENAME_SAFE_CHARS else "-" for c in ver.title)
    title = safe[:FILENAME_TITLE_CHARS].strip("-") or "report"
    return f"{title}-v{ver.number}-{exports.tlp_file_label(ver.tlp)}.{extension}"


@router.get(
    "/versions/{ver_id}/export",
    response_class=Response,
    responses={
        HTTPStatus.OK.value: file_response(
            "The version as a file", *dict.fromkeys(f.mime for f in EXPORT_FORMATS.values())
        ),
        HTTPStatus.SERVICE_UNAVAILABLE.value: error("The standalone replay player is not built"),
    },
)
def export_version(
    ver_id: str,
    fmt: str = Query("pdf", alias="format"),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> Response:
    """Download a version as pdf, docx, stix, misp, json, html (the standalone replay) or
    storyboard. Indicator formats (stix, misp, json) are for the Intel cell."""
    export = EXPORT_FORMATS.get(fmt)
    if export is None:
        raise HTTPException(422, f"The export format must be one of {', '.join(EXPORT_FORMATS)}")
    ver = get_version(db, p, ver_id)
    # Management's own right stops short of indicators; a person who is also Intel, or on the
    # version's team, has theirs too (rights are the union of a person's roles).
    if export.indicators and p.is_management and not (p.is_intel or p.in_workspace(ver.workspace_id)):
        raise HTTPException(403, "Indicator exports are for the Intel cell")
    org = org_of(db, p)
    if export.replay:
        _check_replay_export(ver, org)
    data = export.build(ver, org.name)
    audit(db, p, "version.exported", target_type="version", target_id=ver.id, format=fmt, tlp=ver.tlp)
    db.commit()
    return Response(
        content=data,
        media_type=export.mime,
        headers={"Content-Disposition": content_disposition("attachment", _download_name(ver, export.extension))},
    )


@router.get(
    "/organizations/{org_id}/export",
    response_class=Response,
    responses={HTTPStatus.OK.value: file_response("The organization's data, as a zip", ZIP_MIME)},
)
def org_export(org_id: str, request: Request, include_evidence: bool = True) -> Response:
    """Everything the organization owns, as a zip (`incident/org_data.py`): one JSON file per table
    (without credentials), a manifest, a README and SHA256SUMS, and, unless `include_evidence` is
    false, every stored file (evidence, asset lists and diagrams) read back against its hash. For the
    organization's admins.

    The zip is written to a temporary file and streamed from there, then deleted, so the server
    never holds a whole organization's files in memory."""

    def write(db: Session, p: Principal, out: BinaryIO) -> None:
        counts = write_org_export(db, org_of(db, p), out, include_files=include_evidence)
        audit(
            db,
            p,
            "organization.exported",
            target_type="organization",
            target_id=org_id,
            include_evidence=include_evidence,
            files=counts.files,
            files_missing=counts.files_missing,
            files_unreadable=counts.files_unreadable,
            files_hash_mismatch=counts.files_hash_mismatch,
        )

    return _zip_download(_admin_zip(request, org_id, write), f"{EXPORT_DOWNLOAD_PREFIX}{org_id}.zip")


@router.get(
    "/organizations/{org_id}/close-out",
    response_class=Response,
    responses={
        HTTPStatus.OK.value: file_response("The close-out package, as a zip", ZIP_MIME),
        HTTPStatus.SERVICE_UNAVAILABLE.value: error("The standalone replay player is not built"),
    },
)
def org_closeout(org_id: str, request: Request, max_tlp: str | None = None) -> Response:
    """The close-out package (SPEC 4.17): every accepted version as a PDF and a standalone replay,
    the timeline, the evidence index, the action and audit logs, a README, and SHA256SUMS, as a zip.
    `max_tlp` leaves out versions marked above it. For the organization's admins; streamed from a
    temporary file, as the organization export is."""

    def write(db: Session, p: Principal, out: BinaryIO) -> None:
        if max_tlp is not None and max_tlp not in TLP_LEVELS:
            raise HTTPException(422, UNKNOWN_TLP_MESSAGE)
        try:
            build_closeout(db, p, org_of(db, p), out, max_tlp=max_tlp)
        except PlayerMissingError as exc:
            raise HTTPException(503, exports.PLAYER_MISSING) from exc

    return _zip_download(_admin_zip(request, org_id, write), f"{CLOSEOUT_DOWNLOAD_PREFIX}{org_id}.zip")


def _zip_download(path: Path, name: str) -> FileResponse:
    """Stream the zip at `path` as a download called `name`, and delete it afterwards."""
    return FileResponse(
        path,
        media_type=ZIP_MIME,
        headers={"Content-Disposition": content_disposition("attachment", name)},
        background=BackgroundTask(path.unlink, missing_ok=True),
    )


def _admin_zip(request: Request, org_id: str, write: Callable[[Session, Principal, BinaryIO], None]) -> Path:
    """Check the caller is the organization's admin, have `write` write its zip (and audit it) to a
    temporary file, and commit; the caller deletes the file.

    The session is opened and closed here, not taken from `get_db`: FastAPI keeps a dependency's
    session open until a streamed response ends (see `routes/live.py`)."""
    db = new_session()
    try:
        p = current_principal(request, db)
        require(p.is_admin and p.org_id == org_id, "Only an administrator can do this")
        fd, name = tempfile.mkstemp(prefix=EXPORT_FILE_PREFIX, suffix=".zip")
        path = Path(name)
        try:
            with os.fdopen(fd, "wb") as out:
                write(db, p, out)
            db.commit()
        except BaseException:
            path.unlink(missing_ok=True)
            raise
        return path
    finally:
        db.close()
