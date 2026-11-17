"""The environment page's overview: every plain row, the systems, and the uploads of a workspace."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ...core.models import AccessMode, ApiScope
from ...core.principal import Principal, current_principal
from ...core.scoping import get_workspace
from ...db import get_db
from ..listing import search_systems
from ..rows import KINDS, query
from ..uploads import workspace_uploads
from ..views import env_row_out, systems_out, upload_out

router = APIRouter()


@router.get("/workspaces/{ws_id}/environment")
def environment(
    ws_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, list[dict[str, Any]]]:
    """The workspace's subnets, services, trusts, and baselines, its systems, and its uploads
    (newest first)."""
    ws = get_workspace(db, p, ws_id, AccessMode.READ, scope=ApiScope.SYSTEMS_READ)
    out = {kind: [env_row_out(r) for r in db.scalars(query(kind, ws.id)).all()] for kind in KINDS}
    out["systems"] = systems_out(db, search_systems(db, ws.id))
    out["uploads"] = [upload_out(u) for u in workspace_uploads(db, ws.id)]
    return out
