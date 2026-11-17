"""The threat actor page as the caller may see it: the actor and its report counts, its reports
(live ones for a team or the Intel cell, versions for Management) with a summary, the live
brief, and the published brief versions."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.models import TLP, Acknowledgement, AckTarget
from ..core.principal import Principal
from ..core.scoping import ttp_report_clause
from ..serialize import names_for, ser_version
from . import actors, briefs
from .models import ActorBriefVersion, ThreatActor, TTPReport, TTPStatus
from .rows import report_rows


def actor_profile(db: Session, p: Principal, a: ThreatActor) -> dict[str, Any]:
    """The actor page. Management alone gets the versions it may decide on; a team or the Intel
    cell gets the live reports. Creates (and flushes) the live brief if the actor has none."""
    ids = actors.alias_ids(db, a)
    out = actors.ser(a, actors.report_counts(db, p, [a.id]).get(a.id))
    out.update(_management_reports(db, p, a, ids) if _reads_as_management(p) else _team_reports(db, p, a, ids))
    out["brief"] = _live_brief(db, p, a)
    out["brief_versions"] = _brief_versions(db, p, a, ids)
    return out


def _reads_as_management(p: Principal) -> bool:
    return p.is_management and not p.is_intel


def _management_reports(db: Session, p: Principal, a: ThreatActor, ids: Sequence[str]) -> dict[str, Any]:
    vs = briefs.actor_versions(db, a.org_id, ids, states=actors.MANAGEMENT_STATES, max_tlp=p.tlp_clearance)
    names = names_for(db, [v.created_by for v in vs] + [v.accepted_by for v in vs])
    return {
        "versions": [ser_version(v, names) for v in vs],
        # accepted facts change only when Management accepts: a report whose re-attribution is
        # still pending counts here until then (the list above shows where it is heading)
        "summary": briefs.summary(db, briefs.actor_versions(db, a.org_id, ids, max_tlp=p.tlp_clearance)),
    }


def _team_reports(db: Session, p: Principal, a: ThreatActor, ids: Sequence[str]) -> dict[str, Any]:
    rows = db.scalars(
        select(TTPReport)
        .where(TTPReport.threat_actor_id.in_(ids), ttp_report_clause(p), TTPReport.status != TTPStatus.WITHDRAWN)
        .order_by(TTPReport.first_seen.asc().nulls_last(), TTPReport.workspace_id, TTPReport.number)
    ).all()
    out: dict[str, Any] = {"ttp_reports": report_rows(db, list(rows))}
    vs = briefs.actor_versions(db, a.org_id, ids, max_tlp=TLP.RED if p.is_intel else p.tlp_clearance)
    if not p.is_intel:
        # a team sees the actor through its own workspace only
        mine = p.client_workspaces if p.is_client else p.workspace_ids()
        vs = [v for v in vs if mine is None or v.workspace_id in mine]
    out["summary"] = briefs.summary(db, vs)
    return out


def _live_brief(db: Session, p: Principal, a: ThreatActor) -> dict[str, str | None] | None:
    b = briefs.stored_or_empty(db, a)
    if p.is_intel or (p.is_management and p.cleared_for(b.brief_tlp)):
        return briefs.live_out(b)
    return None


def acknowledged_briefs(db: Session, p: Principal) -> set[str]:
    """The brief versions the caller has acknowledged."""
    return set(
        db.scalars(
            select(Acknowledgement.target_id).where(
                Acknowledgement.user_id == p.id, Acknowledgement.target_type == AckTarget.BRIEF
            )
        ).all()
    )


def _brief_versions(db: Session, p: Principal, a: ThreatActor, ids: Sequence[str]) -> list[dict[str, Any]]:
    bv = [
        v
        for v in db.scalars(
            select(ActorBriefVersion)
            .where(ActorBriefVersion.threat_actor_id == a.id)
            .order_by(ActorBriefVersion.number.desc())
        ).all()
        if briefs.can_read_version(p, v)
    ]
    names = names_for(db, [v.published_by for v in bv])
    acks = acknowledged_briefs(db, p) if p.is_management else set()
    moved = briefs.moved_by_brief(db, bv, ids) if bv else {}
    return [{**briefs.ser_brief_version(v, names), "acknowledged": v.id in acks, "moved": moved[v.id]} for v in bv]
