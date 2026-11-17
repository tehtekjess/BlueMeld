"""Actor brief routes: the Intel cell writes and publishes an actor's brief; the Intel cell and
Management read published versions and their replay, and Management acknowledges them."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core.audit import audit, audit_read
from ...core.models import Acknowledgement, AckTarget
from ...core.principal import Principal, current_principal
from ...core.scoping import not_found, require
from ...core.unique import insert_missing
from ...db import get_db
from ...environment.mapping import served_map_document
from ...reports.portal import ACKNOWLEDGEMENT_KEY
from ...serialize import names_for, ser_version
from .. import actors, briefs
from ..models import ActorBriefVersion, ThreatActor

router = APIRouter(prefix="/v1", tags=["ttp"])


class BriefIn(BaseModel):
    """Changes to the live brief; a missing part stays as it is."""

    brief_text: str | None = None
    brief_tlp: str | None = None


@router.put("/intel/threat-actors/{actor_id}/brief")
def put_brief(
    actor_id: str, body: BriefIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, str | None]:
    """The Intel cell edits an actor's live brief (its text and TLP)."""
    require(p.is_intel, "The Intel cell writes actor briefs")
    a = actors.get_actor(db, p, actor_id)
    b = briefs.live(db, a)
    briefs.edit_live(p, b, text=body.brief_text, tlp=body.brief_tlp)
    db.commit()
    return briefs.live_out(b)


class PublishBriefIn(BaseModel):
    """What changed since the last published version, and the TLP to publish at (else the brief's)."""

    change_note: str = ""
    tlp: str | None = None
    share_with_teams: bool = False  # the teams read it too: its text and techniques (SPEC 2.12)


@router.post("/intel/threat-actors/{actor_id}/brief/publish", status_code=201)
def publish_brief(
    actor_id: str, body: PublishBriefIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """The Intel lead publishes the live brief as a new immutable version, with the accepted
    reports and the actor replay frozen into it."""
    a = actors.get_actor(db, p, actor_id)
    require(p.is_intel, "Only the Intel cell can do this")
    v = briefs.publish_brief(db, p, a, body.change_note, tlp=body.tlp, share_with_teams=body.share_with_teams)
    db.commit()
    return briefs.ser_brief_version(v, names_for(db, [v.published_by]), full=True)


def _get_brief_version(db: Session, p: Principal, bv_id: str) -> ActorBriefVersion:
    v = db.get(ActorBriefVersion, bv_id)
    if not v or v.org_id != p.org_id or not briefs.can_read_version(p, v):
        raise not_found("The brief was not found")
    return v


def _acknowledgement(db: Session, p: Principal, v: ActorBriefVersion) -> Acknowledgement | None:
    return db.scalar(
        select(Acknowledgement).where(
            Acknowledgement.user_id == p.id,
            Acknowledgement.target_type == AckTarget.BRIEF,
            Acknowledgement.target_id == v.id,
        )
    )


@router.get("/actor-brief-versions/{bv_id}")
def get_brief_version(
    bv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """A published brief in full: its actor, the report versions it covers (within the reader's
    clearance), whether the reader has acknowledged it, and the reports since moved to another
    actor. The read is audited (once a window: `audit_read`)."""
    v = _get_brief_version(db, p, bv_id)
    out = briefs.ser_brief_version(v, names_for(db, [v.published_by]), full=True)
    a = db.get(ThreatActor, v.threat_actor_id)
    out["threat_actor"] = actors.ser(a) if a else None
    vs = briefs.covered_versions(db, v)
    vnames = names_for(db, [x.created_by for x in vs] + [x.accepted_by for x in vs])
    out["versions"] = [ser_version(x, vnames) for x in vs if p.is_intel or p.cleared_for(x.tlp)]
    out["acknowledged"] = _acknowledgement(db, p, v) is not None
    out["moved"] = briefs.moved_reports(db, v, actors.alias_ids(db, a)) if a else []
    audit_read(db, p, "actor_brief.read", target_type="actor_brief_version", target_id=v.id)
    db.commit()
    return out


@router.get("/actor-briefs")
def team_briefs(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    """A team's view of the Intel cell's actor briefs: the latest published brief of each curated
    actor within the reader's clearance, its text and the techniques it covers, and nothing that
    names another team (SPEC 2.12). Each brief read is audited (once a window: `audit_read`)."""
    require(p.is_user and bool(p.workspace_ids()), "Only a team member reads the actor briefs here")
    out = briefs.team_briefs(db, p)
    for b in out:
        audit_read(db, p, "actor_brief.read", target_type="actor_brief_version", target_id=b["id"])
    db.commit()
    return out


@router.get("/actor-brief-versions/{bv_id}/replay")
def brief_replay(
    bv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """The actor replay frozen into a published brief."""
    v = _get_brief_version(db, p, bv_id)
    return served_map_document(v.keyframes_json)


@router.post("/management/actor-brief-versions/{bv_id}/acknowledge")
def ack_brief(bv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, bool]:
    """Management acknowledges reading a published brief (once; again is a no-op, also when the two
    arrive at the same instant)."""
    require(p.is_management, "Only Management can do this")
    v = _get_brief_version(db, p, bv_id)
    receipt = {"org_id": p.org_id, "user_id": p.id, "target_type": AckTarget.BRIEF, "target_id": v.id}
    if insert_missing(db, Acknowledgement, receipt, key=ACKNOWLEDGEMENT_KEY):
        audit(db, p, "brief.acknowledged", target_type="actor_brief_version", target_id=v.id)
    db.commit()
    return {"ok": True}
