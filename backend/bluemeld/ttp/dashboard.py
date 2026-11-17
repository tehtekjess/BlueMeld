"""Management's dashboard: by actor, the latest published brief, the TTP report versions awaiting
a decision and those accepted, and where it all happened; by team, what reached Management (for
scoring); and the organization's counts (open investigations, endorsed action requests, versions
per week and per TLP). Only versions within the reader's TLP clearance count."""

from __future__ import annotations

import statistics
from collections import defaultdict
from collections.abc import Mapping, Sequence, Set
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final

from sqlalchemy import func, select
from sqlalchemy.orm import Session

# pydantic (FastAPI response models) accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict

from ..actions.models import ActionRequest, ActionStatus, Urgency
from ..boards.models import Investigation, InvestigationStatus
from ..core import teams as team_codes
from ..core.models import Acknowledgement, Workspace
from ..core.principal import Principal
from ..core.scoping import tlp_allowed
from ..environment.models import Band
from ..reports.models import Review, Version, VersionState
from ..serialize import names_for, ser_version
from . import actors, briefs
from .models import ActorBriefVersion, ThreatActor, TTPReport, TTPStatus

# The group for versions with no actor.
NO_ACTOR: Final = "none"
BLUE_SYSTEMS_SHOWN: Final = 50


class _ActorGroup(TypedDict):
    """One actor's slice of the Management dashboard while it is being built."""

    actor: dict[str, Any] | None
    awaiting_decision: list[dict[str, Any]]
    accepted: list[dict[str, Any]]
    techniques: set[str]
    workspaces: set[str | None]
    systems: set[str]
    first_seen: str | None
    last_seen: str | None


class TeamGroup(TypedDict):
    """One team's row on the Management dashboard (what reached Management, for scoring)."""

    team: team_codes.TeamOut
    received: int
    returned: int
    median_to_accept_s: float | None
    awaiting_decision: list[dict[str, Any]]
    accepted: list[dict[str, Any]]


@dataclass(frozen=True)
class _Lookups:
    """What the version rows are dressed with, loaded once."""

    ttps: Mapping[str, TTPReport]
    workspaces: Mapping[str, str]  # id -> name
    actors: Mapping[str, ThreatActor]
    names: Mapping[str, str]
    acks: Set[str]


def management_dashboard(db: Session, p: Principal) -> dict[str, Any]:
    """By actor: the latest published brief, TTP reports awaiting a decision (bulk accept), what
    has been accepted, and where it happened; by team, what reached Management; and the counts."""
    latest = _latest_versions(db, p)
    look = _lookups(db, p, latest)
    by_team = team_groups(db, p, latest)
    groups: dict[str, _ActorGroup] = {}
    for v in latest.values():
        aid = _canonical(look.actors, v.threat_actor_id) or NO_ACTOR
        g = groups.setdefault(aid, _new_group(look.actors.get(aid)))
        d = _version_row(v, look)
        pending = v.state == VersionState.PENDING
        (g["awaiting_decision"] if pending else g["accepted"]).append(d)
        if v.workspace_id in by_team:
            by_team[v.workspace_id]["awaiting_decision" if pending else "accepted"].append(d)
        _note_where(g, v, look.workspaces)
    out_groups = _groups_out(db, p, groups, look.acks)
    return {
        "actors": out_groups,
        "awaiting_decision": [d for g in out_groups for d in g["awaiting_decision"]],
        "accepted_count": sum(len(g["accepted"]) for g in out_groups),
        **_organization_counts(db, p, latest),
        "workspaces": look.workspaces,
        "teams": sorted(by_team.values(), key=lambda g: g["team"]["color"]),
    }


def _latest_versions(db: Session, p: Principal) -> dict[str, Version]:
    """Per report, its latest version that is pending or accepted and within the reader's clearance."""
    versions = db.scalars(
        select(Version).where(
            Version.org_id == p.org_id,
            Version.state.in_((VersionState.PENDING, VersionState.ACCEPTED)),
            Version.tlp.in_(tlp_allowed(p)),
        )
    ).all()
    latest: dict[str, Version] = {}
    for v in sorted(versions, key=lambda v: v.number):
        latest[v.ttp_report_id] = v
    # newest first, so each actor's and each team's rows come in one order
    return dict(sorted(latest.items(), key=lambda kv: (kv[1].created_at, kv[1].id), reverse=True))


def _lookups(db: Session, p: Principal, latest: Mapping[str, Version]) -> _Lookups:
    ttps = {t.id: t for t in db.scalars(select(TTPReport).where(TTPReport.id.in_(set(latest)))).all()} if latest else {}
    return _Lookups(
        ttps=ttps,
        workspaces={w.id: w.name for w in db.scalars(select(Workspace).where(Workspace.org_id == p.org_id)).all()},
        actors={a.id: a for a in db.scalars(select(ThreatActor).where(ThreatActor.org_id == p.org_id)).all()},
        names=names_for(db, [v.created_by for v in latest.values()] + [v.accepted_by for v in latest.values()]),
        acks=set(db.scalars(select(Acknowledgement.target_id).where(Acknowledgement.user_id == p.id)).all()),
    )


def _canonical(actor_rows: Mapping[str, ThreatActor], aid: str | None) -> str | None:
    """Follow merges to the surviving actor's id."""
    seen: set[str] = set()
    while aid and aid in actor_rows and actor_rows[aid].merged_into_id and aid not in seen:
        seen.add(aid)
        aid = actor_rows[aid].merged_into_id
    return aid


def _new_group(a: ThreatActor | None) -> _ActorGroup:
    return {
        "actor": actors.ser(a) if a else None,
        "awaiting_decision": [],
        "accepted": [],
        "techniques": set(),
        "workspaces": set(),
        "systems": set(),
        "first_seen": None,
        "last_seen": None,
    }


def _version_row(v: Version, look: _Lookups) -> dict[str, Any]:
    t = look.ttps.get(v.ttp_report_id)
    d = ser_version(v, look.names)
    d["workspace_name"] = look.workspaces.get(v.workspace_id)
    d["acknowledged"] = v.id in look.acks
    d["can_decide"] = (
        v.state == VersionState.PENDING
        and t is not None
        and t.status == TTPStatus.WITH_MANAGEMENT
        and t.current_version_id == v.id
    )
    return d


def _note_where(g: _ActorGroup, v: Version, workspaces: Mapping[str, str]) -> None:
    """Add the version's technique, workspace, blue systems, and time range to its actor's group."""
    snap = v.snapshot_json or {}
    ws_name = workspaces.get(v.workspace_id)
    if v.attack_id:
        g["techniques"].add(v.attack_id)
    g["workspaces"].add(ws_name)
    g["systems"].update(f"{ws_name}: {s['label']}" for s in snap.get("systems", []) if s.get("band") == Band.BLUE)
    g["first_seen"], g["last_seen"] = briefs.widen_seen(snap, g["first_seen"], g["last_seen"])


def _latest_brief(db: Session, p: Principal, aid: str) -> ActorBriefVersion | None:
    if aid == NO_ACTOR:
        return None
    return db.scalar(
        select(ActorBriefVersion)
        .where(ActorBriefVersion.threat_actor_id == aid, ActorBriefVersion.tlp.in_(tlp_allowed(p)))
        .order_by(ActorBriefVersion.number.desc())
    )


def _groups_out(db: Session, p: Principal, groups: Mapping[str, _ActorGroup], acks: Set[str]) -> list[dict[str, Any]]:
    """The actor groups for the API: those awaiting the most decisions first, the default actor
    after named ones, and otherwise the most recently active first."""
    latest_briefs = {aid: _latest_brief(db, p, aid) for aid in groups}
    bnames = names_for(db, [bv.published_by for bv in latest_briefs.values() if bv])
    out = [_group_out(g, latest_briefs[aid], bnames, acks) for aid, g in sorted(groups.items())]
    out.sort(key=lambda g: g["last_seen"] or "", reverse=True)
    out.sort(key=lambda g: (-len(g["awaiting_decision"]), (g["actor"] or {}).get("is_default", False)))
    return out


def _group_out(
    g: _ActorGroup, bv: ActorBriefVersion | None, bnames: Mapping[str, str], acks: Set[str]
) -> dict[str, Any]:
    return {
        "actor": g["actor"],
        "awaiting_decision": g["awaiting_decision"],
        "accepted": g["accepted"],
        "first_seen": g["first_seen"],
        "last_seen": g["last_seen"],
        "techniques": sorted(g["techniques"]),
        "workspaces": sorted(w for w in g["workspaces"] if w),
        "blue_systems": sorted(g["systems"])[:BLUE_SYSTEMS_SHOWN],
        "latest_brief": {**briefs.ser_brief_version(bv, bnames), "acknowledged": bv.id in acks} if bv else None,
    }


def _organization_counts(db: Session, p: Principal, latest: Mapping[str, Version]) -> dict[str, Any]:
    actions = db.scalars(
        select(ActionRequest).where(ActionRequest.org_id == p.org_id, ActionRequest.status == ActionStatus.ENDORSED)
    ).all()
    # urgent requests Management sees as soon as they are raised, still waiting for the Intel cell (SPEC 2.9)
    waiting = db.scalar(
        select(func.count())
        .select_from(ActionRequest)
        .where(
            ActionRequest.org_id == p.org_id,
            ActionRequest.status == ActionStatus.RAISED,
            ActionRequest.urgency == Urgency.URGENT,
        )
    )
    weeks: dict[str, int] = {}
    tlp_counts: dict[str, int] = {}
    for v in latest.values():
        y, w, _ = v.created_at.isocalendar()
        weeks[f"{y}-W{w:02d}"] = weeks.get(f"{y}-W{w:02d}", 0) + 1
        tlp_counts[v.tlp] = tlp_counts.get(v.tlp, 0) + 1
    open_investigations = db.scalar(
        select(func.count())
        .select_from(Investigation)
        .where(
            Investigation.org_id == p.org_id,
            Investigation.status.in_((InvestigationStatus.OPEN, InvestigationStatus.DRAFT)),
        )
    )
    return {
        "open_investigations": open_investigations or 0,
        "action_requests_awaiting": len(actions),
        "urgent_action_requests": len([a for a in actions if a.urgency == Urgency.URGENT]),
        "urgent_waiting_for_intel": waiting or 0,
        "versions_over_time": sorted(weeks.items()),
        "tlp_counts": tlp_counts,
    }


# ---- by team ------------------------------------------------------------------------------


def team_groups(db: Session, p: Principal, latest: Mapping[str, Version]) -> dict[str, TeamGroup]:
    """Per team, what reached Management (for scoring): reports received, awaiting a decision,
    accepted, versions sent back, and the median time from the team's first submission to
    acceptance. Only versions within the reader's TLP clearance count, and every team is listed,
    including teams with nothing yet."""
    allowed = tlp_allowed(p)
    received = dict(
        db.execute(
            select(Version.workspace_id, func.count(func.distinct(Version.ttp_report_id)))
            .where(Version.org_id == p.org_id, Version.tlp.in_(allowed))
            .group_by(Version.workspace_id)
        )
        .tuples()
        .all()
    )
    returned = dict(
        db.execute(
            select(Version.workspace_id, func.count())
            .where(Version.org_id == p.org_id, Version.tlp.in_(allowed), Version.returned_at.is_not(None))
            .group_by(Version.workspace_id)
        )
        .tuples()
        .all()
    )
    waits = _waits_to_accept(db, latest, allowed)
    colors = team_codes.team_colors(db, p.org_id)
    return {
        w.id: {
            "team": team_codes.ser_team(w, colors.get(w.id, 0)),
            "received": received.get(w.id, 0),
            "returned": returned.get(w.id, 0),
            "median_to_accept_s": statistics.median(waits[w.id]) if waits.get(w.id) else None,
            "awaiting_decision": [],
            "accepted": [],
        }
        for w in db.scalars(select(Workspace).where(Workspace.org_id == p.org_id)).all()
    }


def _waits_to_accept(db: Session, latest: Mapping[str, Version], allowed: Sequence[str]) -> dict[str, list[float]]:
    """Per workspace, the seconds from each accepted report's first submission to its first
    acceptance (never negative)."""
    accepted = [tid for tid, v in latest.items() if v.state == VersionState.ACCEPTED]
    waits: dict[str, list[float]] = defaultdict(list)
    if not accepted:
        return waits
    first_accept = _first_acceptances(db, accepted, allowed)
    first_submit: dict[str, datetime] = dict(
        db.execute(
            select(Review.ttp_report_id, func.min(Review.entered_at))
            .where(Review.ttp_report_id.in_(accepted))
            .group_by(Review.ttp_report_id)
        )
        .tuples()
        .all()
    )
    for tid in accepted:
        if tid in first_accept and tid in first_submit:
            waits[latest[tid].workspace_id].append(max(0.0, (first_accept[tid] - first_submit[tid]).total_seconds()))
    return waits


def _first_acceptances(db: Session, accepted: Sequence[str], allowed: Sequence[str]) -> dict[str, datetime]:
    return {
        tid: at  # never None: the query skips versions without an acceptance time
        for tid, at in db.execute(
            select(Version.ttp_report_id, func.min(Version.accepted_at))
            .where(Version.ttp_report_id.in_(accepted), Version.tlp.in_(allowed), Version.accepted_at.is_not(None))
            .group_by(Version.ttp_report_id)
        )
        .tuples()
        .all()
        if at is not None
    }
