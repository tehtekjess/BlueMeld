"""What external systems send in: intake payloads that open draft boards, and indicator files
that become draft bulletins."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, File, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...bulletins.models import Bulletin
from ...core.audit import audit
from ...core.models import AccessMode, ApiScope, Workspace
from ...core.principal import Principal, current_principal
from ...core.scoping import get_workspace, require, require_scope
from ...db import get_db
from ...observables import validation
from ..intake import open_draft_board
from ..iocs import parse_iocs

router = APIRouter(prefix="/v1", tags=["integrations"])


# ---- intake -------------------------------------------------------------------------------


class IntakeIn(BaseModel):
    """A payload to open a draft board from, and where its fields are."""

    payload: dict[str, Any]  # any JSON object an external system sends
    # {"title": "rule.name", "summary": "description", "timestamp": "@timestamp", "entities": "observables"}
    mapping: dict[str, str] = {}
    external_ref: str | None = None


def _intake_workspace(db: Session, p: Principal, ws_id: str) -> Workspace:
    """A member's workspace, or one a service account holding `investigations:create` may see."""
    if not p.is_client:
        return get_workspace(db, p, ws_id, AccessMode.MEMBER)
    require_scope(p, ApiScope.INVESTIGATIONS_CREATE)
    return get_workspace(db, p, ws_id, AccessMode.READ, scope=ApiScope.INVESTIGATIONS_CREATE)


@router.post("/workspaces/{ws_id}/intake", status_code=201)
def intake(
    ws_id: str, body: IntakeIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, str | int]:
    """Open a draft investigation from any JSON payload with a small field mapping."""
    ws = _intake_workspace(db, p, ws_id)
    inv = open_draft_board(db, p, ws, payload=body.payload, mapping=body.mapping, external_ref=body.external_ref)
    db.commit()
    return {"id": inv.id, "number": inv.number, "status": inv.status}


# ---- IOC import ---------------------------------------------------------------------------


@router.post("/bulletins/import", status_code=201)
def import_bulletin(
    file: UploadFile = File(...),
    title: str | None = None,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, str | int]:
    """Draft a bulletin from an indicator file: CSV (type,value[,note]), a STIX 2.1 bundle, or a
    MISP event. For the Intel cell, or a service account holding `bulletins:draft`."""
    require(p.is_intel or (p.is_client and ApiScope.BULLETINS_DRAFT in p.scopes), "Only the Intel cell can do this")
    text = file.file.read().decode("utf-8", errors="replace")
    iocs = [(k, v, n) for k, v, n in parse_iocs(text) if validation.invalid_value(k, v) is None]
    b = Bulletin(
        org_id=p.org_id,
        title=title or f"Imported indicators ({file.filename})",
        released_indicators_json=[{"type": k, "value": v, "note": n} for k, v, n in iocs],
        created_by=p.id,
        created_by_kind=p.kind,
    )
    db.add(b)
    db.flush()  # assigns b.id, which the audit row names
    audit(db, p, "bulletin.imported", target_type="bulletin", target_id=b.id, count=len(iocs))
    db.commit()
    return {"id": b.id, "indicators": len(iocs)}
