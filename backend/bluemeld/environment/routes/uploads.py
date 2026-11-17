"""Inventory imports and uploads: a CMDB CSV applied at once, and diagrams or asset lists that
become a map proposal to review, accept, or discard."""

from __future__ import annotations

from typing import Any, Final

from fastapi import APIRouter, Body, Depends, File, Form, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...core.audit import audit
from ...core.models import AccessMode
from ...core.principal import Principal, current_principal
from ...core.scoping import get_workspace
from ...db import get_db
from .. import uploads
from ..inventory import ProposalResult, apply_proposal
from ..models import SystemSource, UploadTarget
from ..proposals import parse_asset_csv
from ..views import upload_out

router = APIRouter()

TEXT_ENCODING: Final = "utf-8"


class AcceptIn(BaseModel):
    """The proposal to accept, when the reviewer edited it; by default the upload's own."""

    proposal: dict[str, Any] | None = None  # edited rows from the review table


@router.post("/workspaces/{ws_id}/environment/systems/import")
def import_systems(
    ws_id: str,
    *,
    file: UploadFile = File(...),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> ProposalResult:
    """Apply a CMDB CSV to the workspace now (see `parse_asset_csv` for its columns)."""
    ws = get_workspace(db, p, ws_id, AccessMode.MEMBER)
    text = file.file.read().decode(TEXT_ENCODING, errors="replace")
    result = apply_proposal(db, ws.id, parse_asset_csv(text), source=SystemSource.CMDB, p=p)
    audit(db, p, "environment.systems.imported", target_type="workspace", target_id=ws.id, **result)
    db.commit()
    return result


@router.post("/workspaces/{ws_id}/environment/uploads", status_code=201)
def upload(
    ws_id: str,
    *,
    file: UploadFile = File(...),
    target: str = Form(UploadTarget.WORKSPACE.value),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Store a diagram (PNG, JPG, PDF) or asset list (CSV) for this workspace's map, or for the
    organization map (`target`)."""
    ws = get_workspace(db, p, ws_id, AccessMode.MEMBER)
    kind = UploadTarget.ORGANIZATION_MAP if target == UploadTarget.ORGANIZATION_MAP else UploadTarget.WORKSPACE
    u = uploads.save_upload(db, p, file, target=kind, ws_id=ws.id)
    audit(db, p, "environment.upload", target_type="upload", target_id=u.id, filename=u.filename)
    db.commit()
    return upload_out(u)


@router.post("/workspaces/{ws_id}/environment/import-organization-map", status_code=201)
def import_org_map(
    ws_id: str,
    *,
    file: UploadFile = File(...),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Upload the organization map and start building its proposal."""
    ws = get_workspace(db, p, ws_id, AccessMode.MEMBER)
    u = uploads.save_upload(db, p, file, target=UploadTarget.ORGANIZATION_MAP, ws_id=ws.id)
    audit(db, p, "environment.upload", target_type="upload", target_id=u.id, filename=u.filename)
    uploads.start_build(db, p, u)
    db.commit()
    return upload_out(u)


@router.post("/environment/uploads/{upload_id}/build-map")
def build_map(
    upload_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Build the upload's map proposal: a CSV is read now; a diagram goes to the map agent (409
    while it is being read)."""
    u = uploads.load_upload(db, p, upload_id)
    uploads.rebuild(db, p, u)
    db.commit()
    return upload_out(u, full=True)


@router.get("/environment/uploads/{upload_id}")
def get_upload(
    upload_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """An upload with its whole proposal, for review."""
    return upload_out(uploads.load_upload(db, p, upload_id), full=True)


@router.post("/environment/uploads/{upload_id}/proposal/accept")
def accept_proposal(
    upload_id: str,
    *,
    body: AcceptIn = Body(default=AcceptIn()),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Apply the (possibly edited) proposal to the workspace, or to the COP for a COP build; 409
    when no proposal is ready."""
    u = uploads.load_upload(db, p, upload_id)
    result = uploads.accept(db, p, u, body.proposal or u.proposal_json)
    db.commit()
    return {"upload": upload_out(u), **result}


@router.post("/environment/uploads/{upload_id}/proposal/discard")
def discard_proposal(
    upload_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Set the proposal aside without applying it."""
    u = uploads.load_upload(db, p, upload_id)
    uploads.discard(db, u)
    db.commit()
    return upload_out(u)
