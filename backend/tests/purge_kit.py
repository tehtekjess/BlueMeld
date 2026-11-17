"""What the purge's tests share (SPEC 4.25): archiving the incident, and recording a handover of it."""

from __future__ import annotations

from typing import Final

from sqlalchemy.orm import Session

from bluemeld.core.audit import audit
from bluemeld.core.models import Organization
from bluemeld.incident.archive import archive
from bluemeld.incident.handover import HANDED_OVER
from bluemeld.serialize import iso

HANDOVER_SHA256: Final = "a" * 64


def archived(db: Session, org: Organization) -> Organization:
    """The organization, archived (as the command line does) and committed."""
    archive(db, None, org)
    db.commit()
    return org


def handed_over(db: Session, org: Organization, sha256: str = HANDOVER_SHA256) -> None:
    """Record a handover of the archived incident with `sha256`, as `bluemeld handover` does."""
    audit(
        db,
        None,
        HANDED_OVER,
        target_type="organization",
        target_id=org.id,
        org_id=org.id,
        sha256=sha256,
        archived_at=iso(org.archived_at),
    )
    db.commit()
