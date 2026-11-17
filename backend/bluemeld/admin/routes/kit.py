"""Admin: the firm kit (SPEC 3.13): download the organization's setup as a kit, or import a kit into
an organization that has no boards yet."""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import APIRouter, Depends, File, Response, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...api_errors import error
from ...core.audit import audit
from ...core.downloads import content_disposition
from ...core.principal import Principal, org_of
from ...db import get_db
from ...incident.kit import KIT_EXPORTED, Kit, build_kit, kit_filename, kit_text, read_kit
from ...incident.kit_import import HAS_BOARDS, import_kit
from ..access import admin

router = APIRouter(prefix="/v1/admin", tags=["admin"])

JSON_MIME: Final = "application/json"


class SkippedOut(BaseModel):
    """Something in the kit the import left out, and why."""

    part: str
    item: str
    reason: str


class KitImportOut(BaseModel):
    """What the import brought over: the settings it set, how many of each part it saved, what it
    left out, and notes (such as an ATT&CK version that differs from the kit's)."""

    settings: list[str]
    saved: dict[str, int]
    skipped: list[SkippedOut]
    notes: list[str]


# The kit is described by its own model, which the answer (an indented file to save) follows.
@router.get("/kit", response_model=Kit)
def export_kit(p: Principal = Depends(admin), db: Session = Depends(get_db)) -> Response:
    """Download the organization's setup as a firm kit (a JSON file, no incident data)."""
    org = org_of(db, p)
    text = kit_text(build_kit(db, org))
    audit(db, p, KIT_EXPORTED, target_type="organization", target_id=org.id)
    db.commit()
    return Response(
        content=text.encode("utf-8"),
        media_type=JSON_MIME,
        headers={"Content-Disposition": content_disposition("attachment", kit_filename(org))},
    )


@router.post("/kit", responses={HTTPStatus.CONFLICT.value: error(HAS_BOARDS)})
def import_kit_file(
    file: UploadFile = File(...), p: Principal = Depends(admin), db: Session = Depends(get_db)
) -> KitImportOut:
    """Import a firm kit into the organization, which must have no boards yet. Nothing is saved when
    any part of the kit is refused."""
    result = import_kit(db, p, org_of(db, p), read_kit(file.file.read()))
    db.commit()
    return KitImportOut(
        settings=result.settings,
        saved=result.saved,
        skipped=[SkippedOut(part=s.part, item=s.item, reason=s.reason) for s in result.skipped],
        notes=result.notes,
    )
