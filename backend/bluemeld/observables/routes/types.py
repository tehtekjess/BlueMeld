"""Observable types: the taxonomy, the classifier for callers without the browser's copy, and the
organization's custom types."""

from __future__ import annotations

from http import HTTPStatus
from typing import Final

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session
from typing_extensions import TypedDict

from ...core.principal import Principal, current_principal, org_of
from ...core.scoping import get_workspace, require
from ...db import get_db
from .. import custom, custom_registry
from .. import taxonomy as tx
from .. import views
from ..internal_names import org_internal_domains

router = APIRouter()

MAX_CANDIDATES: Final = 12


class ClassifyOut(TypedDict):
    """The classifier's ranked candidates, and the taxonomy version that ranked them."""

    candidates: list[tx.Candidate]
    taxonomy_version: int


class CustomTypeCreated(custom.CustomTypeOut):
    """A custom type, and whether this request created it."""

    created: bool  # false: a type with this name already existed


class ClassifyIn(BaseModel):
    """A selection to classify, with the text before it and its column header."""

    text: str
    before: str = ""
    header: str = ""
    workspace_id: str | None = None


class CustomTypeIn(BaseModel):
    """A custom type's name."""

    label: str


@router.post("/observable-classify")
def classify(body: ClassifyIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> ClassifyOut:
    """The tag menu's classifier, for integrations and anything without the browser copy."""
    known: dict[str, list[str]] | None = None
    if body.workspace_id:
        ws = get_workspace(db, p, body.workspace_id, "read", scope="observables:read")
        known = {}
        for t, st, v in views.workspace_index(db, ws.id):
            known.setdefault(v.lower(), []).append(f"{t}.{st}" if st else t)
    return {
        "candidates": tx.classify(
            body.text, body.before, body.header, known=known, internal_domains=org_internal_domains(org_of(db, p))
        )[:MAX_CANDIDATES],
        "taxonomy_version": tx.taxonomy()["version"],
    }


@router.get("/observable-taxonomy")
def taxonomy(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> tx.Taxonomy:
    """The observable taxonomy, with the organization's custom types after the built-in ones."""
    base = tx.taxonomy()
    own = [custom_registry.definition(t.key, t.label) for t in custom.for_org(db, p.org_id)]
    return {**base, "types": base["types"] + own}


@router.get("/observable-types")
def list_custom_types(
    p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[custom.CustomTypeOut]:
    """The organization's custom types; admins also see how many observables use each."""
    n = custom.uses(db, p.org_id) if p.is_admin else None
    return [custom.ser(t, n.get(t.key, 0) if n is not None else None) for t in custom.for_org(db, p.org_id)]


@router.post(
    "/observable-types",
    responses={
        HTTPStatus.CREATED.value: {
            "model": CustomTypeCreated,
            "description": "A new type (200: one with this name already existed)",
        }
    },
)
def create_custom_type(
    body: CustomTypeIn, response: Response, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CustomTypeCreated:
    """Name a type for a value nothing built in fits. Naming one that exists returns it."""
    require(
        p.is_user and bool(p.workspace_ids() or p.is_intel or p.is_admin),
        "Only people who tag observables can add a type",
    )
    t, created = custom.create(db, p, body.label)
    db.commit()
    response.status_code = HTTPStatus.CREATED if created else HTTPStatus.OK
    return {**custom.ser(t), "created": created}  # false: a type with this name already existed


@router.patch("/observable-types/{key}")
def rename_custom_type(
    key: str, body: CustomTypeIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> custom.CustomTypeOut:
    """Rename a custom type (admins). Its key, and so every observable of it, stays the same."""
    require(p.is_admin, "Only an administrator can do this")
    t = custom.rename(db, p, key, body.label)
    db.commit()
    return custom.ser(t)


@router.delete("/observable-types/{key}", status_code=204)
def delete_custom_type(key: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> None:
    """Delete a custom type nothing on a board or in the IOC queue uses (admins)."""
    require(p.is_admin, "Only an administrator can do this")
    custom.delete(db, p, key)
    db.commit()
