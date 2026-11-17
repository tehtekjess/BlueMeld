"""Board routes for remediations: what to fix after an investigation."""

from __future__ import annotations

from collections.abc import Mapping

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and FastAPI turns a route's
# return annotation into its response model.
from typing_extensions import TypedDict

from ...core.models import AccessMode
from ...core.principal import Principal, current_principal
from ...core.scoping import get_investigation, not_found
from ...db import get_db
from ...environment import systems as sys_service
from ...environment.models import System
from ...serialize import iso
from .. import service
from ..models import Investigation, Remediation

router = APIRouter()


class RemediationIn(BaseModel):
    """A remediation's text and target: an observable, a system, or free text."""

    text: str
    target: str = ""
    target_observable_id: str | None = None
    target_system_id: str | None = None


def _spec(body: RemediationIn) -> service.RemediationSpec:
    return service.RemediationSpec(
        text=body.text,
        target=body.target,
        target_observable_id=body.target_observable_id,
        target_system_id=body.target_system_id,
    )


class RemediationOut(TypedDict):
    """A remediation, with its target system's label and band when it has one."""

    id: str
    text: str
    target: str
    target_observable_id: str | None
    target_system_id: str | None
    target_system: dict[str, str] | None
    created_at: str


def _rem_out(r: Remediation, systems: Mapping[str, System] | None = None) -> RemediationOut:
    s = (systems or {}).get(r.target_system_id or "")
    return {
        "id": r.id,
        "text": r.text,
        "target": r.target_text,
        "target_observable_id": r.target_observable_id,
        "target_system_id": r.target_system_id,
        "target_system": {"id": s.id, "label": s.label, "band": s.band} if s else None,
        "created_at": iso(r.created_at),
    }


@router.get("/investigations/{inv_id}/remediations")
def list_remediations(
    inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[RemediationOut]:
    """The board's remediations, oldest first, each with the system it targets (after merges,
    the system that one became)."""
    inv = get_investigation(db, p, inv_id)
    rows = db.scalars(
        select(Remediation)
        .where(Remediation.investigation_id == inv.id)
        .order_by(Remediation.created_at, Remediation.id)
    ).all()
    ids = {r.target_system_id for r in rows if r.target_system_id}
    systems = (
        {s.id: sys_service.canonical(db, s) for s in db.scalars(select(System).where(System.id.in_(ids))).all()}
        if ids
        else {}
    )
    return [_rem_out(r, systems) for r in rows]


@router.post("/investigations/{inv_id}/remediations", status_code=201)
def add_remediation(
    inv_id: str, body: RemediationIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> RemediationOut:
    """Add a remediation to the board (the team)."""
    inv = get_investigation(db, p, inv_id, AccessMode.TEAM)
    r = service.add_remediation(db, p, inv, _spec(body))
    db.commit()
    return _rem_out(r)


def _remediation(db: Session, p: Principal, rem_id: str) -> tuple[Remediation, Investigation]:
    r = db.get(Remediation, rem_id)
    if not r:
        raise not_found("The remediation was not found")
    return r, get_investigation(db, p, r.investigation_id, AccessMode.TEAM)


@router.patch("/remediations/{rem_id}")
def patch_remediation(
    rem_id: str, body: RemediationIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> RemediationOut:
    """Replace a remediation's text and target (the team)."""
    r, inv = _remediation(db, p, rem_id)
    service.update_remediation(db, inv, r, _spec(body))
    db.commit()
    return _rem_out(r)


@router.delete("/remediations/{rem_id}")
def delete_remediation(
    rem_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """Delete a remediation (the team)."""
    r, inv = _remediation(db, p, rem_id)
    service.delete_remediation(db, inv, r)
    db.commit()
    return {"ok": True}
