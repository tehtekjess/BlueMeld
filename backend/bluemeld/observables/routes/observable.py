"""One observable: its page, its subtype and `common` flag, IOC vetting, and its relations."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Path
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...core.audit import audit
from ...core.principal import Principal, current_principal, org_of
from ...core.scoping import get_observable, get_workspace, not_found, require
from ...db import MAX_INTEGER, get_db
from ...realtime import publish
from .. import relations, service, views
from ..models import ObservableRelation

router = APIRouter()


class ObservablePatch(BaseModel):
    """A new subtype, or whether the value is too widespread to signal overlap (`common`)."""

    subtype: str | None = None
    common: bool | None = None


class IocIn(BaseModel):
    """An IOC decision on the observable."""

    action: str  # flag | unflag | yes | no | unassessed
    note: str | None = None  # omitted keeps the note; an empty one clears it (Intel decisions)


class RelationIn(BaseModel):
    """A relation from this observable to another in its workspace."""

    to_id: str
    verb: str
    evidence_ids: list[str] = []
    note: str = ""


@router.get("/observables/{obs_id}")
def observable_detail(
    obs_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Where an observable appears: investigations (confirmed or only mentioned), the system it
    names, relations, and TTP reports that cite it."""
    o = get_observable(db, p, obs_id)
    return views.observable_page(db, p, o)


@router.patch("/observables/{obs_id}")
def patch_observable(
    obs_id: str, body: ObservablePatch, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Reclassify an observable, or mark it common (a lead or the Intel cell only): a common
    value is too widespread to signal overlap between investigations."""
    o = get_observable(db, p, obs_id)
    require(p.in_workspace(o.workspace_id) or p.is_intel, "You are not allowed to do this")
    if body.subtype is not None:
        service.validate_type(o.type, body.subtype, org_id=p.org_id)
        o.subtype = body.subtype
    if body.common is not None:
        require(
            p.is_lead(o.workspace_id) or p.is_intel,
            f"Only a lead or the {org_of(db, p).labels()['intel_cell']} marks observables as common",
        )
        o.common = body.common
        audit(db, p, "observable.common", target_type="observable", target_id=o.id, value=body.common)
        publish(db, "intel", "iocs", observable_id=o.id)  # cross-team overlaps leave common values out
    # adjacency, overlap cards, the chart and the Observables tab read the type and the mark
    publish(db, f"ws:{o.workspace_id}", "observables", observable_id=o.id)
    db.commit()
    return views.ser(o)


@router.post("/observables/{obs_id}/ioc")
def set_ioc(
    obs_id: str, body: IocIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Flag or unflag the value as an IOC (a hunter), or decide it: yes, no, or unassessed (the
    Intel cell). In `fusion_confirms` mode a hunter's flag makes a candidate the Intel cell confirms."""
    o = get_observable(db, p, obs_id)
    service.set_ioc(db, p, org_of(db, p), o, action=body.action, note=body.note)
    publish(db, f"ws:{o.workspace_id}", "observables", observable_id=o.id)
    publish(db, "intel", "iocs", observable_id=o.id)
    db.commit()
    return views.ser(o)


@router.post("/observables/{obs_id}/relations", status_code=201)
def add_relation(
    obs_id: str, body: RelationIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, int | str]:
    """Relate this observable to another in its workspace (`resolves_to`, `contains`, ...). Relating
    them again with the same verb adds the evidence to the existing relation."""
    a = get_observable(db, p, obs_id)
    require(p.in_workspace(a.workspace_id) or p.is_intel, "You are not allowed to do this")
    b = get_observable(db, p, body.to_id)
    r = relations.add_relation(
        db, p, relations.NewRelation(a, b, body.verb, evidence_ids=body.evidence_ids, note=body.note)
    )
    audit(db, p, "observable.related", target_type="observable", target_id=a.id, to=b.id, verb=r.verb)
    publish(db, f"ws:{a.workspace_id}", "observables", observable_id=a.id)  # merge suggestions and the chart
    db.commit()
    return {"id": r.id, "verb": r.verb, "from_id": r.from_id, "to_id": r.to_id}


@router.delete("/observable-relations/{rel_id}")
def delete_relation(
    rel_id: int = Path(ge=1, le=MAX_INTEGER), p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """Delete a relation (a member of its workspace)."""
    r = db.get(ObservableRelation, rel_id)
    if not r:
        raise not_found("The relation was not found")
    try:
        get_workspace(db, p, r.workspace_id, "member")
    except HTTPException as e:
        # one answer for a relation that doesn't exist and one in a workspace the caller can't see
        if e.status_code == HTTPStatus.NOT_FOUND:
            raise not_found("The relation was not found") from e
        raise
    audit(db, p, "observable.unrelated", target_type="observable", target_id=r.from_id, to=r.to_id, verb=r.verb)
    db.delete(r)
    publish(db, f"ws:{r.workspace_id}", "observables", observable_id=r.from_id)
    db.commit()
    return {"ok": True}
