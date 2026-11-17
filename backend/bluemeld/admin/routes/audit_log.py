"""The audit log: the whole organization's for admins, and everyone's own actions."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Annotated, Any, Final

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ...core.models import ApiClient, AuditLog, User
from ...core.principal import Principal, current_principal
from ...db import MAX_INTEGER, get_db
from ...serialize import iso
from ..access import admin

router = APIRouter(prefix="/v1/admin", tags=["admin"])

MAX_AUDIT_PAGE: Final = 1000
MAX_OWN_AUDIT_PAGE: Final = 500


class MyAuditEntryOut(TypedDict):
    """One of the caller's own audited actions."""

    id: int
    action: str
    target_type: str | None
    target_id: str | None
    created_at: str


class AuditEntryOut(TypedDict):
    """One audited action, with who did it (a person, a service account, or BlueMeld)."""

    id: int
    action: str
    actor_id: str | None
    actor_name: str
    actor_kind: str
    target_type: str | None
    target_id: str | None
    detail: dict[str, Any]
    created_at: str


@dataclass
class AuditQuery:
    """The audit log's filters (query parameters), newest entries first."""

    action: str | None = None  # entries whose action starts with this
    actor_id: str | None = None
    target_id: str | None = None
    before: Annotated[int | None, Query(ge=1, le=MAX_INTEGER)] = None  # entries older than this id (the next page)
    limit: Annotated[int, Query(ge=1)] = 200


def _actor_names(db: Session, p: Principal, rows: Sequence[AuditLog]) -> dict[str, str]:
    """Display names of the rows' actors: people first, then the organization's API clients."""
    people = (
        {
            u.id: u.display_name
            for u in db.scalars(select(User).where(User.id.in_({r.actor_id for r in rows if r.actor_id}))).all()
        }
        if rows
        else {}
    )
    clients = {c.id: c.name for c in db.scalars(select(ApiClient).where(ApiClient.org_id == p.org_id)).all()}
    return {**clients, **people}


@router.get("/audit")
def audit_log(
    q: AuditQuery = Depends(), p: Principal = Depends(admin), db: Session = Depends(get_db)
) -> list[AuditEntryOut]:
    """The organization's audit log, newest first, filtered by action prefix, actor or target."""
    stmt = select(AuditLog).where(AuditLog.org_id == p.org_id)
    if q.action:
        stmt = stmt.where(AuditLog.action.startswith(q.action, autoescape=True))
    if q.actor_id:
        stmt = stmt.where(AuditLog.actor_id == q.actor_id)
    if q.target_id:
        stmt = stmt.where(AuditLog.target_id == q.target_id)
    if q.before:
        stmt = stmt.where(AuditLog.id < q.before)
    rows = db.scalars(stmt.order_by(AuditLog.id.desc()).limit(min(q.limit, MAX_AUDIT_PAGE))).all()
    names = _actor_names(db, p, rows)
    return [
        {
            "id": r.id,
            "action": r.action,
            "actor_id": r.actor_id,
            "actor_name": names.get(r.actor_id or "") or r.actor_kind,
            "actor_kind": r.actor_kind,
            "target_type": r.target_type,
            "target_id": r.target_id,
            "detail": r.detail,
            "created_at": iso(r.created_at),
        }
        for r in rows
    ]


@router.get("/audit/mine")
def my_audit(
    limit: int = Query(100, ge=1), p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[MyAuditEntryOut]:
    """Everyone sees their own actions: every role, and every service account."""
    rows = db.scalars(
        select(AuditLog)
        .where(AuditLog.org_id == p.org_id, AuditLog.actor_id == p.id)
        .order_by(AuditLog.id.desc())
        .limit(min(limit, MAX_OWN_AUDIT_PAGE))
    ).all()
    return [
        {
            "id": r.id,
            "action": r.action,
            "target_type": r.target_type,
            "target_id": r.target_id,
            "created_at": iso(r.created_at),
        }
        for r in rows
    ]
