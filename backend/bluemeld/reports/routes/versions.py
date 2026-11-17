"""Versions for every reader who may see them: the list, a version's page, and its replay.
Management reads the management snapshot here too; its own portal is `routes/management.py`."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Final

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core.audit import audit
from ...core.models import ApiScope
from ...core.principal import Principal, current_principal
from ...core.scoping import get_version, require, version_clause
from ...db import get_db
from ...environment.mapping import served_map_document
from ...serialize import names_for, ser_version
from .. import portal
from ..models import Version, VersionState

router = APIRouter()

MAX_VERSION_ROWS: Final = 1000
# The scopes that let an API client read a version's replay.
REPLAY_SCOPES: Final = frozenset({ApiScope.EVENTS_READ, ApiScope.REPORTS_READ})


@router.get("/versions")
def list_versions(
    *,
    state: str | None = None,
    workspace_id: str | None = None,
    actor_id: str | None = None,
    since: datetime | None = None,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    """The versions the caller may see, newest first (at most 1000), never superseded ones.
    `state` is a comma-separated list; `since` keeps versions created from then on."""
    stmt = select(Version).where(version_clause(p), Version.state != VersionState.SUPERSEDED)
    if state:
        stmt = stmt.where(Version.state.in_(state.split(",")))
    if workspace_id:
        stmt = stmt.where(Version.workspace_id == workspace_id)
    if actor_id:
        stmt = stmt.where(Version.threat_actor_id == actor_id)
    if since:
        stmt = stmt.where(Version.created_at >= since)
    rows = db.scalars(stmt.order_by(Version.created_at.desc(), Version.id.desc()).limit(MAX_VERSION_ROWS)).all()
    names = names_for(db, [v.created_by for v in rows] + [v.accepted_by for v in rows])
    return [ser_version(v, names) for v in rows]


@router.get("/versions/{ver_id}")
def version_detail(
    ver_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """A version's page: the version in full, its history, the live report's status, its
    workspace and comments. A Management reader outside the team and the Intel cell gets the
    management snapshot and only the history its clearance allows."""
    ver = get_version(db, p, ver_id)
    out = ser_version(ver, names_for(db, [ver.created_by, ver.accepted_by]), full=True)
    management = p.is_management and not p.is_intel and not p.in_workspace(ver.workspace_id)
    if management:
        out["snapshot"] = portal.management_snapshot(ver.snapshot_json)
    out.update(portal.version_context(db, p, ver, management=management))
    return out


@router.get("/versions/{ver_id}/replay")
def version_replay(
    ver_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """The version's replay document (an API client needs `events:read` or `reports:read`)."""
    ver = get_version(db, p, ver_id)
    if p.is_client:
        require(any(scope in p.scopes for scope in REPLAY_SCOPES))
    audit(db, p, "version.replayed", target_type="version", target_id=ver.id)
    db.commit()
    return served_map_document(ver.keyframes_json)
