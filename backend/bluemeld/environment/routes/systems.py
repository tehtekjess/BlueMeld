"""Systems: listing and adding them, the system hub, editing, identifiers, merges, splits, merge
suggestions, and a system's events."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...boards.service import invalidate_known_hosts
from ...cop.propagation import propagate_identifier, propagate_merge
from ...core.models import AccessMode, ApiScope
from ...core.principal import Principal, current_principal
from ...core.scoping import get_system, get_workspace, require
from ...db import get_db
from ...realtime import publish
from .. import hub, merges
from .. import systems as sysx
from ..listing import search_systems
from ..merges import CROSS_WORKSPACE_MERGE
from ..system_edits import add_system, edit_system
from ..views import systems_out

router = APIRouter()


class SystemIn(BaseModel):
    """A system's editable fields; a field left out is not changed."""

    label: str | None = None
    kind: str | None = None
    device_type: str | None = None  # "" goes back to inferring it
    band: str | None = None
    band_locked: bool | None = None  # setting a band locks it unless this says otherwise
    role: str | None = None
    owner: str | None = None
    criticality: str | None = None
    notes: str | None = None
    runs_on_id: str | None = None
    subnet_id: str | None = None
    identifiers: list[dict[str, Any]] = []  # [{type, value}]


class IdentifierIn(BaseModel):
    """An observable that names the system: its type (ip, host, domain, mac, or a URL) and value."""

    type: str
    value: str


class MergeSystemsIn(BaseModel):
    """The systems to merge into this one."""

    system_ids: list[str]


class SplitIn(BaseModel):
    """The identifiers to move to a new system, and its name (by default the first identifier)."""

    observable_ids: list[str]
    label: str | None = None


def _map_changed(db: Session, ws_id: str) -> None:
    publish(db, f"ws:{ws_id}", "map")


@router.get("/workspaces/{ws_id}/systems")
def list_systems(
    ws_id: str, *, q: str | None = None, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    """The workspace's systems by name, with identifiers, subnet, and merged aliases. `q` keeps
    those whose name or an identifier contains it (case-insensitive)."""
    ws = get_workspace(db, p, ws_id, AccessMode.READ, scope=ApiScope.SYSTEMS_READ)
    return systems_out(db, search_systems(db, ws.id, q))


@router.post("/workspaces/{ws_id}/systems", status_code=201)
def create_system(
    ws_id: str, *, body: SystemIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Add a system by hand, named by `label` or its first identifier. An identifier that already
    names another system is a 409 whose body names that system, so the UI can offer the merge."""
    ws = get_workspace(db, p, ws_id, AccessMode.MEMBER)
    s = add_system(db, p, ws.id, body.model_dump(exclude_unset=True))
    db.commit()
    return systems_out(db, [s])[0]


@router.get("/systems/{system_id}")
def system_hub(
    system_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """The system panel: identity, what runs on it, and every investigation, event, and TTP
    report that touches it, each one click away."""
    return hub.system_hub(db, p, get_system(db, p, system_id))


@router.patch("/systems/{system_id}")
def patch_system(
    system_id: str, *, body: SystemIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Edit a system. Setting a band locks it; `band_locked: false` lets the subnets and addresses
    decide again."""
    s = get_system(db, p, system_id, AccessMode.MEMBER)
    edit_system(db, p, s, body.model_dump(exclude_unset=True))
    _map_changed(db, s.workspace_id)
    db.commit()
    return systems_out(db, [sysx.canonical(db, s)])[0]


@router.post("/systems/{system_id}/identifiers")
def add_identifier(
    system_id: str, *, body: IdentifierIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """409 when the identifier already names another system; the body names it so the UI can
    offer the merge."""
    s = get_system(db, p, system_id, AccessMode.MEMBER)
    o = sysx.add_identifier(db, s, body.type, body.value, p=p)
    propagate_identifier(db, s, o)
    invalidate_known_hosts(s.workspace_id)
    _map_changed(db, s.workspace_id)
    db.commit()
    return systems_out(db, [sysx.canonical(db, s)])[0]


@router.delete("/systems/{system_id}/identifiers/{observable_id}")
def remove_identifier(
    system_id: str, observable_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Stop an observable naming this system (or one of its merged aliases)."""
    s = get_system(db, p, system_id, AccessMode.MEMBER)
    sysx.remove_identifier(db, s, observable_id)
    _map_changed(db, s.workspace_id)
    db.commit()
    return systems_out(db, [sysx.canonical(db, s)])[0]


@router.post("/systems/{system_id}/merge")
def merge_systems(
    system_id: str, *, body: MergeSystemsIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Merge the listed systems into this one (the survivor). An alias pointer: undo with
    /unmerge on any of them. In a shared-network organization the merge reaches the COP. A system
    of another workspace is refused (422), and one the caller can't see is not found (404)."""
    survivor = get_system(db, p, system_id, AccessMode.MEMBER)
    others = [get_system(db, p, i) for i in body.system_ids]
    if any(o.workspace_id != survivor.workspace_id for o in others):
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, CROSS_WORKSPACE_MERGE)
    s = merges.merge(db, p, survivor, others)
    propagate_merge(db, p, survivor, others)
    _map_changed(db, s.workspace_id)
    db.commit()
    return systems_out(db, [s])[0]


@router.post("/systems/{system_id}/unmerge")
def unmerge_system(
    system_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Undo this system's merge into another; 409 when it is not merged."""
    s = get_system(db, p, system_id, AccessMode.MEMBER)
    merges.unmerge(db, p, s)
    _map_changed(db, s.workspace_id)
    db.commit()
    return systems_out(db, [s])[0]


@router.post("/systems/{system_id}/split", status_code=201)
def split_system(
    system_id: str, *, body: SplitIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, dict[str, Any]]:
    """Move the chosen identifiers to a new system; returns both systems."""
    s = get_system(db, p, system_id, AccessMode.MEMBER)
    new = merges.split(db, p, s, body.observable_ids, label=body.label)
    _map_changed(db, s.workspace_id)
    db.commit()
    return {"original": systems_out(db, [sysx.canonical(db, s)])[0], "new": systems_out(db, [new])[0]}


@router.get("/workspaces/{ws_id}/systems/merge-suggestions")
def merge_suggestions(
    ws_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[merges.MergeSuggestion]:
    """Pairs of systems that look like one machine, and why, most reasons first. Never applied
    automatically."""
    ws = get_workspace(db, p, ws_id, AccessMode.READ, scope=ApiScope.SYSTEMS_READ)
    return merges.merge_suggestions(db, ws.id)


@router.get("/systems/{system_id}/events")
def system_events(
    system_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> hub.SystemEventsOut:
    """Chronological events on this system (and its merged aliases), for the team and Intel;
    in-progress events are marked."""
    s = sysx.canonical(db, get_system(db, p, system_id, scope=ApiScope.EVENTS_READ))
    require(p.in_workspace(s.workspace_id) or p.is_intel or p.is_client, "You are not allowed to do this")
    return hub.system_events(db, p, s)
