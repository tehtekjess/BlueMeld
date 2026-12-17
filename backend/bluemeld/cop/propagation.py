"""Shared-network propagation: in a `shared_network` organization a team's system and its COP
system are one machine, so containment, identifiers, and merges on one team's system reach every
linked system and the COP. In `separate_enclaves` nothing propagates."""

from __future__ import annotations

from collections.abc import Sequence
from contextlib import suppress
from typing import TYPE_CHECKING

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.models import Organization, Workspace
from ..core.principal import Principal
from ..environment import systems as sysx
from ..environment.models import System
from ..observables.models import Observable
from .containment import refresh_teams
from .identifiers import add_cop_identifier, cop_system, is_shared_network
from .models import CopIdentifier, CopSystem

if TYPE_CHECKING:
    from ..actions.models import ActionRequest
    from ..boards.models import Investigation


def _linked_systems(db: Session, org_id: str, cop_id: str, exclude_ws: str | None = None) -> list[System]:
    """The canonical team systems linked to a COP system, except those of `exclude_ws`."""
    ws_ids = list(db.scalars(select(Workspace.id).where(Workspace.org_id == org_id)).all())
    return [
        s
        for s in db.scalars(
            select(System).where(
                System.workspace_id.in_(ws_ids), System.cop_system_id == cop_id, System.merged_into_id.is_(None)
            )
        ).all()
        if s.workspace_id != exclude_ws
    ]


def _org(db: Session, org_id: str) -> Organization:
    org = db.get(Organization, org_id)
    assert org is not None  # nosec B101  # an organization outlives its workspaces, boards, and systems
    return org


def _org_of_system(db: Session, s: System) -> Organization:
    ws = db.get(Workspace, s.workspace_id)
    assert ws is not None  # nosec B101  # a system is deleted with its workspace
    return _org(db, ws.org_id)


def propagate_containment(
    db: Session, p: Principal, inv: Investigation, ar: ActionRequest, *, system_ids: Sequence[str]
) -> None:
    """An action contained these systems of a team: on a shared network, the COP machines they are
    linked to are contained for every team. Every map reads that from the event itself
    (`containment.shared_machines`); this records it and has the other teams' maps load again."""
    org = _org(db, inv.org_id)
    if not is_shared_network(org):
        return
    linked = select(System.cop_system_id).where(System.id.in_(system_ids), System.cop_system_id.is_not(None))
    cop_ids = sorted({cop_id for cop_id in db.scalars(linked) if cop_id})
    for cop_id in cop_ids:
        audit(
            db,
            p,
            "cop.containment_propagated",
            target_type="cop_system",
            target_id=cop_id,
            action_request_id=ar.id,
        )
    refresh_teams(db, org.id, cop_ids, but=inv.workspace_id)


def propagate_identifier(db: Session, s: System, o: Observable) -> None:
    """A new identifier of a COP-linked system names the COP system and every linked system."""
    org = _org_of_system(db, s)
    s = sysx.canonical(db, s)
    if not is_shared_network(org) or not s.cop_system_id:
        return
    cop = cop_system(db, s.cop_system_id)
    try:
        add_cop_identifier(db, cop, o.type, o.value)
    except HTTPException:
        return  # it already names another COP system: the machines differ, so stop here
    for other in _linked_systems(db, org.id, cop.id, exclude_ws=s.workspace_id):
        with suppress(HTTPException):  # it already names another system in that workspace
            sysx.add_identifier(db, other, o.type, o.value)


def _retire_into(db: Session, p: Principal, gone: CopSystem, *, keep: CopSystem, org_id: str) -> None:
    """Fold a COP system into another: its identifiers and linked systems move over."""
    gone.retired = True
    for i in db.scalars(select(CopIdentifier).where(CopIdentifier.cop_system_id == gone.id)).all():
        i.cop_system_id = keep.id
    for s2 in _linked_systems(db, org_id, gone.id):
        s2.cop_system_id = keep.id
    audit(db, p, "cop.merged", target_type="cop_system", target_id=gone.id, into=keep.id)


def _adopt_link(survivor: System, others: Sequence[System]) -> None:
    """A survivor with no COP link takes the first merged system's."""
    linked = next((o for o in others if o.cop_system_id), None)
    if linked:
        survivor.cop_system_id = linked.cop_system_id
        survivor.cop_synced = dict(linked.cop_synced or {})


def propagate_merge(db: Session, p: Principal, survivor: System, others: Sequence[System]) -> None:
    """Merging team systems merges their COP systems: the survivor's COP system keeps the others'
    identifiers and links. A survivor with no COP link takes the first merged system's."""
    org = _org_of_system(db, survivor)
    survivor = sysx.canonical(db, survivor)
    if not is_shared_network(org):
        return
    if not survivor.cop_system_id:
        _adopt_link(survivor, others)
        return
    keep = cop_system(db, survivor.cop_system_id)
    for o in others:
        if not o.cop_system_id or o.cop_system_id == keep.id:
            continue
        gone = db.get(CopSystem, o.cop_system_id)
        if gone and not gone.retired:
            _retire_into(db, p, gone, keep=keep, org_id=org.id)
