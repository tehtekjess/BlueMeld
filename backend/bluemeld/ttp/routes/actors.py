"""Threat actor catalog routes: list, propose or add, the actor page, curation and merges, and the
actor replay."""

from __future__ import annotations

from dataclasses import replace
from typing import Any, Final

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core.models import AccessMode, Role
from ...core.principal import Principal, current_principal
from ...core.scoping import get_workspace, require
from ...db import get_db
from ...reports.models import VersionState
from .. import actors, briefs
from ..actor_page import actor_profile as profile_of
from ..models import ThreatActor
from ..replay import actor_replay

router = APIRouter(prefix="/v1", tags=["ttp"])

# `?view=management`: the Management bundle asks for Management's shape.
MANAGEMENT_VIEW: Final = "management"
NO_REPORTS: Final = {"reports": 0, "accepted": 0, "pending": 0}


def _viewer(p: Principal, view: str | None) -> Principal:
    """`?view=management` (the Management bundle): a caller who also holds an Intel or team role
    gets exactly what Management alone sees, so the Management pages get the Management shape."""
    if view == MANAGEMENT_VIEW and p.is_management and p.is_user:
        return replace(p, org_roles=frozenset({Role.MANAGEMENT}), ws_roles={})
    return p


@router.get("/threat-actors")
def list_actors(
    view: str | None = None, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    """The actor catalog as the caller may see it (the default actor first, then by name), each
    with its report counts. `view=management` asks for Management's shape."""
    p = _viewer(p, view)
    require(not p.is_gold or p.is_intel or p.is_management or bool(p.workspace_ids()), "You are not allowed to do this")
    actors.ensure_default_actor(db, p.org_id)
    db.commit()
    rows = db.scalars(
        select(ThreatActor)
        .where(actors.actor_clause(p))
        .order_by(ThreatActor.is_default.desc(), ThreatActor.name, ThreatActor.id)
    ).all()
    counts = actors.report_counts(db, p, [a.id for a in rows])
    return [actors.ser(a, counts.get(a.id, dict(NO_REPORTS))) for a in rows]


class ActorIn(BaseModel):
    """An actor's catalog entry; on create, `workspace_id` makes it that team's proposal."""

    name: str | None = None
    kind: str | None = None
    aliases: list[str] | None = None
    description: str | None = None
    attack_group_id: str | None = None
    curation: str | None = None
    workspace_id: str | None = None  # a team's proposal


@router.post("/threat-actors", status_code=201)
def create_actor(
    body: ActorIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Add a curated actor (the Intel cell) or propose one for a team (`workspace_id`)."""
    if body.workspace_id:
        get_workspace(db, p, body.workspace_id, AccessMode.MEMBER)
    a = actors.create(db, p, body.model_dump(exclude_unset=True), body.workspace_id)
    db.commit()
    return actors.ser(a)


@router.get("/threat-actors/{actor_id}")
def actor_profile(
    actor_id: str, view: str | None = None, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """The live actor page: its reports as the caller may see them, the live brief, and the
    published brief versions. `view=management` asks for Management's shape (see _viewer)."""
    p = _viewer(p, view)
    a = actors.get_actor(db, p, actor_id)
    out = profile_of(db, p, a)
    db.commit()
    return out


@router.patch("/threat-actors/{actor_id}")
def patch_actor(
    actor_id: str, body: ActorIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """The Intel cell edits a catalog entry or curates a team's proposal."""
    a = actors.get_actor(db, p, actor_id, follow_merge=False)
    actors.update(db, p, a, body.model_dump(exclude_unset=True))
    db.commit()
    return actors.ser(a)


class MergeActorIn(BaseModel):
    """The actor to fold this one into."""

    into_id: str


@router.post("/threat-actors/{actor_id}/merge")
def merge_actor(
    actor_id: str, body: MergeActorIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """The Intel cell folds a duplicate or a proposal into a catalog actor; returns the survivor."""
    dup = actors.get_actor(db, p, actor_id, follow_merge=False)
    into = actors.get_actor(db, p, body.into_id)
    a = actors.merge(db, p, dup, into)
    db.commit()
    return actors.ser(a)


@router.get("/threat-actors/{actor_id}/replay")
def replay_actor(
    actor_id: str,
    *,
    include_pending: bool = False,
    view: str | None = None,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """The actor's accepted TTP reports (and pending ones, with `include_pending`), one step each,
    on the map where they happened (per enclave, or across the COP in a shared-network
    organization). People only: a service account that sees the actor gets 403."""
    p = _viewer(p, view)
    a = actors.get_actor(db, p, actor_id)
    require(p.is_user, "Actor replays are for people, not service accounts")
    ids = actors.alias_ids(db, a)
    states = (VersionState.ACCEPTED, VersionState.PENDING) if include_pending else (VersionState.ACCEPTED,)
    if p.is_intel:
        vs = briefs.actor_versions(db, a.org_id, ids, states=states)
    elif p.is_management:
        vs = briefs.actor_versions(db, a.org_id, ids, states=states, max_tlp=p.tlp_clearance)
    else:
        mine = p.workspace_ids()
        vs = [v for v in briefs.actor_versions(db, a.org_id, ids, states=states) if v.workspace_id in mine]
    return actor_replay(db, a, vs)
