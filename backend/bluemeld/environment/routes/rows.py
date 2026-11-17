"""The plain environment rows of a workspace: subnets, services, trusts, and baselines.

These routes take `{kind}` from the path, so `environment/router.py` registers them last and
the specific paths (uploads, systems/import, import-organization-map) match first.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Depends
from sqlalchemy.orm import Session

from ...core.models import AccessMode, ApiScope
from ...core.principal import Principal, current_principal
from ...core.scoping import get_workspace
from ...db import get_db
from ..rows import WorkspaceRows, query, require_kind
from ..views import env_row_out

router = APIRouter()


@router.get("/workspaces/{ws_id}/environment/{kind}")
def env_list(
    ws_id: str, kind: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    """The workspace's rows of one kind: `subnets`, `services`, `trusts`, or `baselines`."""
    require_kind(kind)
    ws = get_workspace(db, p, ws_id, AccessMode.READ, scope=ApiScope.SYSTEMS_READ)
    return [env_row_out(r) for r in db.scalars(query(kind, ws.id)).all()]


@router.post("/workspaces/{ws_id}/environment/{kind}", status_code=201)
def env_create(
    ws_id: str,
    kind: str,
    *,
    body: dict[str, Any] = Body(...),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Add a row; a new subnet re-bands the map."""
    require_kind(kind)
    ws = get_workspace(db, p, ws_id, AccessMode.MEMBER)
    obj = WorkspaceRows(db, p, ws.id).create(kind, body)
    db.commit()
    return env_row_out(obj)


@router.patch("/workspaces/{ws_id}/environment/{kind}/{obj_id}")
def env_update(
    ws_id: str,
    kind: str,
    obj_id: str,
    *,
    body: dict[str, Any] = Body(...),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Change the fields sent; a changed subnet re-bands the map."""
    require_kind(kind)
    ws = get_workspace(db, p, ws_id, AccessMode.MEMBER)
    obj = WorkspaceRows(db, p, ws.id).update(kind, obj_id, body)
    db.commit()
    return env_row_out(obj)


@router.delete("/workspaces/{ws_id}/environment/{kind}/{obj_id}")
def env_delete(
    ws_id: str, kind: str, obj_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """Delete a row; a deleted subnet re-bands the map."""
    require_kind(kind)
    ws = get_workspace(db, p, ws_id, AccessMode.MEMBER)
    WorkspaceRows(db, p, ws.id).delete(kind, obj_id)
    db.commit()
    return {"ok": True}
