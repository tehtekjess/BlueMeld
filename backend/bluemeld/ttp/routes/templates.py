"""Per-technique reporting template routes: list and resolve templates, and the Intel cell's edits."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...boards.models import Technique
from ...core.audit import audit
from ...core.models import ApiScope
from ...core.principal import Principal, current_principal
from ...core.scoping import require, require_scope
from ...db import get_db, utcnow
from .. import templates
from ..models import TTPTemplate

router = APIRouter(prefix="/v1", tags=["ttp"])


@router.get("/ttp-templates")
def list_templates(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    """Every template the organization has, as stored: the base first, then by technique."""
    require(
        not p.is_client or ApiScope.REPORTS_READ in p.scopes,
        "The token lacks the reports:read scope; give the API client that scope",
    )
    return templates.all_templates(db, p.org_id)


@router.get("/ttp-templates/resolve")
def resolve_template(
    attack_id: str | None = None, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """A technique's resolved template: its inheritance chain, its tactics, and the merged fields.
    A service account needs `reports:read`, as for the template list."""
    require_scope(p, ApiScope.REPORTS_READ)
    return {
        "attack_id": attack_id,
        "chain": templates.chain(attack_id),
        "tactics": templates.technique_tactics(db, attack_id),
        "fields": templates.resolve(db, p.org_id, attack_id),
    }


class TemplateIn(BaseModel):
    """A template level's fields, replacing the current ones."""

    fields: list[dict[str, Any]]


def _template_row(db: Session, org_id: str, attack_id: str | None) -> TTPTemplate | None:
    if attack_id is None:
        return db.scalar(select(TTPTemplate).where(TTPTemplate.org_id == org_id, TTPTemplate.attack_id.is_(None)))
    return db.scalar(select(TTPTemplate).where(TTPTemplate.org_id == org_id, TTPTemplate.attack_id == attack_id))


@router.put("/intel/ttp-templates/{attack_id}")
def put_template(
    attack_id: str, body: TemplateIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """The Intel cell sets a template level's fields; `attack_id` "base" edits the base template
    every technique inherits. Returns the level as stored and the technique's resolved template."""
    require(p.is_intel, "The Intel cell maintains the templates")
    aid = None if attack_id.lower() == templates.BASE_KEY else attack_id.upper()
    if aid and not db.get(Technique, aid):
        raise HTTPException(422, f"{attack_id} is not an ATT&CK technique BlueMeld knows")
    fields = templates.validate_fields(body.fields, org_id=p.org_id, base=aid is None)
    row = _template_row(db, p.org_id, aid)
    if row is None:
        row = TTPTemplate(org_id=p.org_id, attack_id=aid)
        db.add(row)
    row.fields = fields
    row.updated_by = p.id
    row.updated_at = utcnow()
    audit(
        db,
        p,
        "ttp_template.updated",
        target_type="ttp_template",
        target_id=aid or templates.BASE_KEY,
        fields=len(fields),
    )
    db.commit()
    return {"attack_id": aid, "fields": fields, "resolved": templates.resolve(db, p.org_id, aid)}


@router.delete("/intel/ttp-templates/{attack_id}")
def delete_template(
    attack_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """The Intel cell deletes a technique's template level; the base template stays."""
    require(p.is_intel, "The Intel cell maintains the templates")
    if attack_id.lower() == templates.BASE_KEY:
        raise HTTPException(409, "The base template cannot be deleted")
    row = _template_row(db, p.org_id, attack_id.upper())
    if row:
        db.delete(row)
        audit(db, p, "ttp_template.deleted", target_type="ttp_template", target_id=attack_id.upper())
    db.commit()
    return {"ok": True}
