"""Audit log: every state transition, version, decision, export, download, and admin change."""

from __future__ import annotations

from datetime import timedelta
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import utcnow
from .models import AuditLog, PrincipalKind
from .principal import Principal

# A person's read of one object is audited at most once in this window (SPEC 4.21): a page that
# refetches (every live update refetches it) adds no further rows.
READ_AUDIT_WINDOW: Final = timedelta(minutes=10)


def audit(
    db: Session,
    p: Principal | None,
    action: str,
    *,
    target_type: str | None = None,
    target_id: str | None = None,
    **detail: object,
) -> None:
    """Add an audit row to the session; the caller commits it with the change it records.

    Args:
        db: The request's session.
        p: Who acted; None for BlueMeld itself, which then needs `org_id` in `detail`.
        action: What happened, as `<thing>.<verb>` (e.g. `admin.user.created`).
        target_type: The kind of row acted on.
        target_id: The row acted on.
        **detail: Anything else worth keeping, as JSON.
    """
    db.add(
        AuditLog(
            org_id=p.org_id if p else detail.pop("org_id", None),
            actor_id=p.id if p else None,
            actor_kind=p.kind if p else PrincipalKind.SYSTEM,
            action=action,
            target_type=target_type,
            target_id=target_id,
            detail=detail,
        )
    )


def audit_read(db: Session, p: Principal, action: str, *, target_type: str, target_id: str) -> None:
    """Audit a read, unless this reader's same read of the same object is audited within
    `READ_AUDIT_WINDOW`; the caller commits it. Two reads at the same instant may both be audited.

    Args:
        db: The request's session.
        p: Who read.
        action: The read, as `<thing>.read` (e.g. `version.read`).
        target_type: The kind of row read.
        target_id: The row read.
    """
    recent = db.scalar(
        select(AuditLog.id)
        .where(
            AuditLog.target_id == target_id,
            AuditLog.action == action,
            AuditLog.actor_id == p.id,
            AuditLog.org_id == p.org_id,
            AuditLog.created_at > utcnow() - READ_AUDIT_WINDOW,
        )
        .limit(1)
    )
    if recent is None:
        audit(db, p, action, target_type=target_type, target_id=target_id)
