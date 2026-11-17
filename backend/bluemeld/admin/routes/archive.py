"""Admin: archiving the incident read-only at its end, and unarchiving it (SPEC 2.20)."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ...core.principal import Principal, org_of, writable_when_archived
from ...db import get_db
from ...incident.archive import ArchiveState, archive, archive_state, unarchive
from ..access import admin

router = APIRouter(prefix="/v1/admin", tags=["admin"])


@router.post("/organization/archive")
def archive_incident(p: Principal = Depends(admin), db: Session = Depends(get_db)) -> ArchiveState:
    """Archive the incident read-only. From then on every change in the organization is refused (409),
    apart from signing in and out, a person's own preferences and unarchiving; reads, downloads and
    exports go on, and the worker leaves the organization alone."""
    org = org_of(db, p)
    archive(db, p, org)
    db.commit()
    return archive_state(db, org)


@router.post("/organization/unarchive")
@writable_when_archived
def unarchive_incident(p: Principal = Depends(admin), db: Session = Depends(get_db)) -> ArchiveState:
    """Make the incident live again: changes are allowed and the worker takes up its work. 409 when
    it is not archived."""
    org = org_of(db, p)
    unarchive(db, p, org)
    db.commit()
    return archive_state(db, org)
