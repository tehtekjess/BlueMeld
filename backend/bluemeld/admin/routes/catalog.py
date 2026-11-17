"""Admin: the action catalog (what investigators may ask to be done) and the ATT&CK import."""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends, File, UploadFile
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...actions.models import ActionType
from ...actions.views import ActionTypeOut, ser_action_type
from ...core.audit import audit
from ...core.principal import Principal, org_of
from ...db import get_db
from ...seed.attack import ATTACK_IMPORTED, import_stix_bundle
from ..access import admin
from ..catalog_rules import ActionTypeIn, replace_catalog

router = APIRouter(prefix="/v1/admin", tags=["admin"])


# ---- action catalog -----------------------------------------------------------------------


@router.get("/action-types")
def get_action_types(p: Principal = Depends(admin), db: Session = Depends(get_db)) -> list[ActionTypeOut]:
    """The action catalog, by label, disabled actions included."""
    return [
        ser_action_type(a)
        for a in db.scalars(
            select(ActionType).where(ActionType.org_id == p.org_id).order_by(ActionType.label, ActionType.key)
        ).all()
    ]


class ActionTypesIn(BaseModel):
    """The whole catalog; actions left out are disabled."""

    items: list[ActionTypeIn]


@router.put("/action-types")
def put_action_types(
    body: ActionTypesIn, p: Principal = Depends(admin), db: Session = Depends(get_db)
) -> list[ActionTypeOut]:
    """Replace the action catalog (`replace_catalog`): actions are matched by key, and one left out
    is disabled rather than deleted, because requests refer to it."""
    keys, rerouted = replace_catalog(db, p, body.items)
    audit(
        db,
        p,
        "admin.action_types.updated",
        target_type="organization",
        target_id=p.org_id,
        count=len(keys),
        rerouted=rerouted,
    )
    db.commit()
    return get_action_types(p, db)


# ---- ATT&CK -------------------------------------------------------------------------------


@router.post("/attack/import")
def import_attack(
    file: UploadFile = File(...), p: Principal = Depends(admin), db: Session = Depends(get_db)
) -> dict[str, int | str]:
    """Import the MITRE ATT&CK Enterprise STIX bundle (enterprise-attack.json). Its body may be larger
    than any other request's: up to `max_attack_import_mb` (`body_limit.attack_import_mb`)."""
    data = json.loads(file.file.read())
    n, version = import_stix_bundle(db, data)
    org = org_of(db, p)
    org.attack_version = version
    audit(db, p, ATTACK_IMPORTED, target_type="organization", target_id=org.id, techniques=n, version=version)
    db.commit()
    return {"techniques": n, "version": version}
