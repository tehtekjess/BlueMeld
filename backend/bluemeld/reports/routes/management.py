"""The Management portal's versions: the list within the reader's TLP clearance, a version's page
and replay, and Management's decisions (accept one or many, return, request an update)."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any, Final

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

# pydantic (FastAPI response models) accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict

from ...core.audit import audit, audit_read
from ...core.principal import Principal, current_principal, org_of
from ...core.scoping import get_version
from ...db import get_db
from ...environment.mapping import served_map_document
from ...serialize import ser_version
from ...ttp.models import TTPReport
from .. import pipeline, portal
from ..models import Version, VersionState
from .common import ReturnIn, require_management

router = APIRouter()

MAX_BULK_ACCEPT: Final = 200


@router.get("/management/versions")
def mgmt_versions(
    *,
    state: str = VersionState.PENDING,
    tlp: str | None = None,
    actor_id: str | None = None,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    """Versions within the reader's clearance, newest first: pending ones by default; `state`,
    `tlp` are comma-separated lists (`state=all` lists every state)."""
    require_management(p)
    stmt = portal.visible_versions(p, state)
    if tlp:
        stmt = stmt.where(Version.tlp.in_(tlp.split(",")))
    if actor_id:
        stmt = stmt.where(Version.threat_actor_id == actor_id)
    rows = list(db.scalars(stmt.order_by(Version.created_at.desc(), Version.id.desc())).all())
    return portal.management_rows(db, p, rows)


@router.get("/management/versions/{ver_id}")
def mgmt_version(
    ver_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """A version's page for Management: the management snapshot, its context, the reader's read
    receipt, what Management can do with it, and the investigations to pivot to. The read is
    audited (once a window: `audit_read`)."""
    require_management(p)
    ver = get_version(db, p, ver_id)
    out = portal.management_version(db, p, ver)
    audit_read(db, p, "version.read", target_type="version", target_id=ver.id)
    db.commit()
    return out


@router.get("/management/versions/{ver_id}/replay")
def mgmt_replay(
    ver_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """The version's replay document; the replay is audited."""
    require_management(p)
    ver = get_version(db, p, ver_id)
    audit(db, p, "version.replayed", target_type="version", target_id=ver.id)
    db.commit()
    return served_map_document(ver.keyframes_json)


@router.post("/management/versions/{ver_id}/accept")
def mgmt_accept(
    ver_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Accept the pending version Management has."""
    require_management(p)
    ver = get_version(db, p, ver_id)
    pipeline.management_accept(db, p, org_of(db, p), ver)
    db.commit()
    return ser_version(ver)


class BulkAcceptIn(BaseModel):
    """The versions to accept (the first 200 distinct ids)."""

    version_ids: list[str]


class SkippedVersion(TypedDict):
    """A version a bulk accept did not accept, and why."""

    id: str
    reason: Any  # the HTTPException detail: a message, or a message with the open gaps


class BulkAcceptOut(TypedDict):
    """The versions a bulk accept accepted, and the ones it skipped."""

    accepted: list[str]
    skipped: list[SkippedVersion]


@router.post("/management/versions/accept")
def mgmt_bulk_accept(
    body: BulkAcceptIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> BulkAcceptOut:
    """Accept several pending versions at once (for example every report for one actor). Each id
    succeeds or is skipped on its own: an unknown or invisible id is skipped as "The version was
    not found" (the same words for both, so existence does not leak), and the rest are accepted."""
    require_management(p)
    org = org_of(db, p)
    done: list[str] = []
    skipped: list[SkippedVersion] = []
    for vid in list(dict.fromkeys(body.version_ids))[:MAX_BULK_ACCEPT]:
        try:
            ver = get_version(db, p, vid)
            pipeline.management_accept(db, p, org, ver)
            done.append(ver.id)
        except HTTPException as e:
            skipped.append({"id": vid, "reason": e.detail})
    db.commit()
    return {"accepted": done, "skipped": skipped}


@router.post("/management/versions/{ver_id}/return")
def mgmt_return(
    ver_id: str, body: ReturnIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Return the pending version to the team, with feedback or questions."""
    require_management(p)
    ver = get_version(db, p, ver_id)
    pipeline.management_return(db, p, org_of(db, p), ver, feedback=body.feedback, questions=body.questions)
    db.commit()
    return ser_version(ver)


@router.post("/management/versions/{ver_id}/request-update")
def mgmt_request_update(
    ver_id: str, body: ReturnIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """Ask the team for more information on an accepted report, on its current version."""
    require_management(p)
    ver = get_version(db, p, ver_id)
    t = db.get(TTPReport, ver.ttp_report_id)
    if not t or t.current_version_id != ver.id:
        raise HTTPException(HTTPStatus.CONFLICT, "A newer version exists; request the update on that one")
    pipeline.request_update(db, p, org_of(db, p), t, feedback=body.feedback, questions=body.questions)
    db.commit()
    return {"ok": True}
