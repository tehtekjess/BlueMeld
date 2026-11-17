"""A workspace's observables: the list, the classifier's known-value index, and IOC import."""

from __future__ import annotations

import json
from typing import Any, Final

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from ...core.audit import audit
from ...core.principal import Principal, current_principal
from ...core.scoping import get_workspace
from ...db import get_db
from ...integrations.iocs import parse_iocs
from .. import service, views
from ..models import Observable

router = APIRouter()

WORKSPACE_LIST_LIMIT: Final = 500


@router.get("/workspaces/{ws_id}/observables")
def workspace_observables(
    ws_id: str,
    *,
    q: str | None = None,
    type_: str | None = Query(None, alias="type"),
    ioc: str | None = None,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    """The workspace's observables, newest first, each with how many investigations confirm it.
    `q` matches part of the value in any case, and puts the value itself first, then the values
    that start with it; `type` and `ioc` take comma-separated types and IOC states."""
    ws = get_workspace(db, p, ws_id, "read", scope="observables:read")
    stmt = select(Observable).where(Observable.workspace_id == ws.id)
    first: list[Any] = []
    if q:
        value = func.lower(Observable.value)
        stmt = stmt.where(value.contains(q.lower(), autoescape=True))
        first = [case((value == q.lower(), 0), (value.startswith(q.lower(), autoescape=True), 1), else_=2)]
    if type_:
        stmt = stmt.where(Observable.type.in_(type_.split(",")))
    if ioc:
        stmt = stmt.where(Observable.ioc.in_(ioc.split(",")))
    rows = db.scalars(
        stmt.order_by(*first, Observable.first_seen.desc(), Observable.id.desc()).limit(WORKSPACE_LIST_LIMIT)
    ).all()
    counts = views.investigation_counts(db, [r.id for r in rows])
    return [views.ser(r, {"investigations": counts.get(r.id, 0)}) for r in rows]


@router.get("/workspaces/{ws_id}/observables/index")
def observable_index(
    ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, list[tuple[str, str | None, str]]]:
    """[type, subtype, value] for the workspace's observables: the tag menu's "already known" boost."""
    ws = get_workspace(db, p, ws_id, "read", scope="observables:read")
    return {"items": views.workspace_index(db, ws.id)}


@router.post("/workspaces/{ws_id}/observables/import")
def import_observables(
    ws_id: str, file: UploadFile = File(...), p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, int]:
    """Add the values in an IOC file (CSV `type,value[,note]`, a STIX 2.1 bundle, or a MISP event)
    to the workspace. Values BlueMeld cannot store as observables are skipped."""
    ws = (
        get_workspace(db, p, ws_id, "member")
        if not p.is_client
        else get_workspace(db, p, ws_id, "read", scope="investigations:create")
    )
    text = file.file.read().decode("utf-8", errors="replace")
    try:
        iocs = parse_iocs(text)
    except json.JSONDecodeError as e:
        raise HTTPException(422, f"The file is not valid JSON (line {e.lineno}, column {e.colno})") from e
    created = service.import_values(db, ws.id, [(type_, value) for type_, value, _note in iocs])
    audit(db, p, "observables.imported", target_type="workspace", target_id=ws.id, count=len(iocs), created=created)
    db.commit()
    return {"parsed": len(iocs), "created": created}
