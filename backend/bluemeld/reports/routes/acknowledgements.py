"""Management's read receipts on versions and published bulletins."""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...bulletins.models import Bulletin, BulletinStatus
from ...core.markings import reads_marking
from ...core.models import Acknowledgement, AckTarget
from ...core.principal import Principal, current_principal
from ...core.scoping import get_version, not_found
from ...db import get_db
from ...serialize import iso
from .. import portal
from .common import require_management

router = APIRouter()


class AckIn(BaseModel):
    """An optional note with the read receipt."""

    note: str = ""


@router.post("/management/versions/{ver_id}/acknowledge")
def ack_version(
    ver_id: str,
    body: AckIn = Body(default=AckIn()),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    """Mark the version read (once; acknowledging again changes nothing)."""
    require_management(p)
    ver = get_version(db, p, ver_id)
    portal.acknowledge(db, p, target_type=AckTarget.VERSION, target_id=ver.id, note=body.note)
    db.commit()
    return {"ok": True}


@router.post("/management/bulletins/{bul_id}/acknowledge")
def ack_bulletin(
    bul_id: str,
    body: AckIn = Body(default=AckIn()),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    """Mark a published bulletin within the reader's clearance read (once; acknowledging again
    changes nothing)."""
    require_management(p)
    b = db.get(Bulletin, bul_id)
    if not b or b.org_id != p.org_id or b.status != BulletinStatus.PUBLISHED or not reads_marking(p, b.tlp):
        raise not_found("The bulletin was not found")
    portal.acknowledge(db, p, target_type=AckTarget.BULLETIN, target_id=b.id, note=body.note)
    db.commit()
    return {"ok": True}


@router.get("/management/acknowledgements")
def my_acks(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[dict[str, str | None]]:
    """The reader's read receipts."""
    require_management(p)
    rows = db.scalars(
        select(Acknowledgement)
        .where(Acknowledgement.user_id == p.id)
        .order_by(Acknowledgement.created_at, Acknowledgement.id)
    ).all()
    return [{"target_type": a.target_type, "target_id": a.target_id, "created_at": iso(a.created_at)} for a in rows]
