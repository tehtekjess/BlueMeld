"""Actor briefs: the Intel cell's live narrative per actor, published as
immutable versions that freeze which TTP report versions they cover and the actor replay.
Management reads and acknowledges published versions."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session, defer

from ..core.audit import audit
from ..core.locks import lock
from ..core.models import TLP, TLP_LEVELS, UNKNOWN_TLP_MESSAGE, Workspace
from ..core.principal import TLP_ORDER, Principal
from ..core.unique import insert_missing
from ..db import utcnow
from ..environment.models import Band
from ..integrations.outbox import emit
from ..realtime import publish
from ..reports.models import Version, VersionState
from ..serialize import iso
from .actors import alias_ids, survivors
from .assemble import key_for
from .models import ActorBrief, ActorBriefVersion, Curation, ThreatActor, TTPReport, TTPStatus
from .replay import actor_replay, workspace_names

DEFAULT_BRIEF_TLP: Final = TLP.AMBER
BRIEF_MAX_CHARS: Final = 50_000
SUMMARY_MAX_SYSTEMS: Final = 200


def live(db: Session, actor: ThreatActor) -> ActorBrief:
    """The actor's live brief, created empty on first use (once, also when two requests use it
    first at the same instant)."""
    b = db.scalar(select(ActorBrief).where(ActorBrief.threat_actor_id == actor.id))
    if b is None:
        new = {"org_id": actor.org_id, "threat_actor_id": actor.id, "brief_text": "", "brief_tlp": DEFAULT_BRIEF_TLP}
        insert_missing(db, ActorBrief, new, key=("threat_actor_id",))
        b = db.scalar(select(ActorBrief).where(ActorBrief.threat_actor_id == actor.id))
        assert b is not None  # nosec B101  # inserted just now, by this request or another
    return b


def stored_or_empty(db: Session, actor: ThreatActor) -> ActorBrief:
    """The actor's live brief to read: the stored one, or else an empty one that is never saved, so
    reading an actor writes nothing (an archived incident is read-only, SPEC 2.20). Its first edit
    stores it (`live`)."""
    b = db.scalar(select(ActorBrief).where(ActorBrief.threat_actor_id == actor.id))
    if b is not None:
        return b
    return ActorBrief(org_id=actor.org_id, threat_actor_id=actor.id, brief_text="", brief_tlp=DEFAULT_BRIEF_TLP)


def live_out(b: ActorBrief) -> dict[str, str | None]:
    """The live brief for the API."""
    return {"text": b.brief_text, "tlp": b.brief_tlp, "updated_at": iso(b.updated_at)}


def edit_live(p: Principal, b: ActorBrief, *, text: str | None, tlp: str | None) -> None:
    """The Intel cell edits the live brief; a None leaves that part as it is. Raises 422 for an
    unknown TLP."""
    if text is not None:
        b.brief_text = text[:BRIEF_MAX_CHARS]
    if tlp is not None:
        if tlp not in TLP_LEVELS:
            raise HTTPException(422, UNKNOWN_TLP_MESSAGE)
        b.brief_tlp = tlp
    b.updated_by = p.id
    b.updated_at = utcnow()


def can_read_version(p: Principal, v: ActorBriefVersion) -> bool:
    """The Intel cell reads every published brief; Management reads those within its clearance."""
    return p.is_intel or (p.is_management and p.cleared_for(v.tlp))


def actor_versions(
    db: Session,
    org_id: str,
    actor_ids: Iterable[str],
    *,
    states: tuple[str, ...] = (VersionState.ACCEPTED,),
    max_tlp: str | None = None,
    workspace_id: str | None = None,
) -> list[Version]:
    """The latest version per TTP report, in the given states, where that version belongs to
    these actors. The latest is picked across every actor first: a report re-attributed from A
    to B (v1 under A, v2 under B) is B's alone once v2 is in the requested states."""
    ids = set(actor_ids)
    touched = select(Version.ttp_report_id).where(Version.org_id == org_id, Version.threat_actor_id.in_(ids))
    stmt = select(Version).where(
        Version.org_id == org_id, Version.ttp_report_id.in_(touched), Version.state.in_(states)
    )
    if max_tlp:
        # an unknown level reads as AMBER
        ceiling = TLP_ORDER.get(max_tlp, TLP_ORDER[TLP.AMBER])
        stmt = stmt.where(Version.tlp.in_([t for t, r in TLP_ORDER.items() if r <= ceiling]))
    if workspace_id:
        stmt = stmt.where(Version.workspace_id == workspace_id)
    latest: dict[str, Version] = {}
    for v in db.scalars(stmt.order_by(Version.number)).all():
        latest[v.ttp_report_id] = v
    mine = [v for v in latest.values() if v.threat_actor_id in ids]
    return sorted(mine, key=lambda v: ((v.snapshot_json or {}).get("first_seen") or "", v.created_at, v.id))


def widen_seen(snap: Mapping[str, Any], first: str | None, last: str | None) -> tuple[str | None, str | None]:
    """Widen a first-seen/last-seen range (ISO strings) to take in a snapshot's (its last seen is
    its first seen when it has none)."""
    fs, ls = snap.get("first_seen"), snap.get("last_seen") or snap.get("first_seen")
    if fs and (first is None or fs < first):
        first = fs
    if ls and (last is None or ls > last):
        last = ls
    return first, last


def _seen_range(versions: Sequence[Version]) -> tuple[str | None, str | None]:
    """The earliest first-seen and latest last-seen across the versions' snapshots."""
    first: str | None = None
    last: str | None = None
    for v in versions:
        first, last = widen_seen(v.snapshot_json or {}, first, last)
    return first, last


def _technique_counts(versions: Sequence[Version]) -> list[dict[str, Any]]:
    """Each technique with how many reports used it, the most used first."""
    techs: dict[str, dict[str, Any]] = {}
    for v in versions:
        t = (v.snapshot_json or {}).get("technique") or {}
        if t.get("id"):
            d = techs.setdefault(
                t["id"], {"id": t["id"], "name": t.get("name"), "tactics": t.get("tactics", []), "reports": 0}
            )
            d["reports"] += 1
    return sorted(techs.values(), key=lambda d: (-d["reports"], d["id"]))


def _blue_systems(versions: Sequence[Version]) -> dict[str, dict[str, Any]]:
    """The team (blue) systems the reports touched, once per workspace and system."""
    systems: dict[str, dict[str, Any]] = {}
    for v in versions:
        for sy in (v.snapshot_json or {}).get("systems", []):
            if sy.get("band") == Band.BLUE:
                systems.setdefault(
                    f"{v.workspace_id}:{sy['system_id']}", {"label": sy["label"], "workspace_id": v.workspace_id}
                )
    return systems


def _workspace_counts(db: Session, versions: Sequence[Version]) -> list[dict[str, Any]]:
    """How many reports came from each workspace, by workspace name."""
    by_ws: dict[str, int] = defaultdict(int)
    for v in versions:
        by_ws[v.workspace_id] += 1
    names = workspace_names(db, by_ws)
    return [
        {"id": w, "name": names.get(w), "reports": n}
        for w, n in sorted(by_ws.items(), key=lambda kv: names.get(kv[0], ""))
    ]


def summary(db: Session, versions: Sequence[Version]) -> dict[str, Any]:
    """What a set of versions says about an actor: techniques, blue systems, workspaces, and when
    it was first and last seen."""
    systems = _blue_systems(versions)
    first, last = _seen_range(versions)
    return {
        "reports": len(versions),
        "techniques": _technique_counts(versions),
        "blue_systems": len(systems),
        "systems": sorted(systems.values(), key=lambda d: d["label"])[:SUMMARY_MAX_SYSTEMS],
        "workspaces": _workspace_counts(db, versions),
        "first_seen": first,
        "last_seen": last,
    }


def _publishable_tlp(b: ActorBrief, change_note: str, tlp: str | None) -> str:
    """Check the brief can be published and settle its TLP (the given one, else the live brief's)."""
    if not (b.brief_text or "").strip():
        raise HTTPException(422, "Write the brief before publishing it")
    if not change_note.strip():
        raise HTTPException(422, "Write the change note")
    tlp = tlp or b.brief_tlp or DEFAULT_BRIEF_TLP
    if tlp not in TLP_LEVELS:
        raise HTTPException(422, UNKNOWN_TLP_MESSAGE)
    return tlp


def publish_brief(
    db: Session,
    p: Principal,
    actor: ThreatActor,
    change_note: str,
    *,
    tlp: str | None = None,
    share_with_teams: bool = False,
) -> ActorBriefVersion:
    """The Intel lead publishes the live brief as a new immutable version, freezing the accepted
    report versions within its TLP, their summary, and the actor replay. Notifies Management and
    the Intel cell, and emits `actor_brief.published`.

    Raises:
        HTTPException: 403 unless the caller is the Intel lead; 422 for an empty brief or change
            note, or an unknown TLP.
    """
    if not p.is_intel_lead:
        raise HTTPException(403, "Only the Intel lead publishes actor briefs")
    lock(db, actor)  # an actor's brief versions are numbered one at a time
    b = live(db, actor)
    tlp = _publishable_tlp(b, change_note, tlp)
    versions = actor_versions(db, actor.org_id, alias_ids(db, actor), max_tlp=tlp)
    number = (
        db.scalar(select(func.max(ActorBriefVersion.number)).where(ActorBriefVersion.threat_actor_id == actor.id)) or 0
    ) + 1
    abv = ActorBriefVersion(
        org_id=actor.org_id,
        threat_actor_id=actor.id,
        number=number,
        brief_text=b.brief_text,
        tlp=tlp,
        change_note=change_note.strip(),
        version_ids=[v.id for v in versions],
        summary_json=summary(db, versions),
        published_by=p.id,
        published_at=utcnow(),
        shared_with_teams=share_with_teams,
    )
    db.add(abv)
    db.flush()
    abv.keyframes_json = actor_replay(db, actor, versions, tlp=tlp, brief_version_id=abv.id)
    emit(
        db,
        actor.org_id,
        "actor_brief.published",
        {
            "threat_actor": {"id": actor.id, "name": actor.name},
            "brief_version": {"id": abv.id, "number": number, "tlp": tlp, "reports": len(versions)},
        },
    )
    audit(
        db,
        p,
        "actor_brief.published",
        target_type="threat_actor",
        target_id=actor.id,
        number=number,
        tlp=tlp,
        shared_with_teams=share_with_teams,
    )
    publish(db, "mgmt", "briefs", threat_actor_id=actor.id, tlp=tlp)
    publish(db, "intel", "briefs", threat_actor_id=actor.id)
    if share_with_teams:  # every team's Actor briefs page
        for ws_id in db.scalars(select(Workspace.id).where(Workspace.org_id == actor.org_id)).all():
            publish(db, f"ws:{ws_id}", "briefs")
    return abv


def moved_reports(db: Session, bv: ActorBriefVersion, actor_ids: Collection[str]) -> list[dict[str, Any]]:
    """Reports a published brief included that have since been re-attributed to another actor
    (the brief itself never changes; readers are told, and Intel is prompted to publish again)."""
    return moved_by_brief(db, [bv], actor_ids)[bv.id]


def moved_by_brief(
    db: Session, bvs: Sequence[ActorBriefVersion], actor_ids: Collection[str]
) -> dict[str, list[dict[str, Any]]]:
    """`moved_reports` for several published briefs of one actor, by brief version id, in a fixed
    number of queries however many briefs and reports there are."""
    version_ids = {v for bv in bvs for v in bv.version_ids or []}
    lk = _move_lookups(db, bvs[0].org_id, version_ids) if version_ids else None
    return {bv.id: _moved(db, bv, lk, actor_ids) if lk else [] for bv in bvs}


@dataclass(frozen=True)
class _MoveLookups:
    """What finding a brief's moved reports needs, loaded once for all the briefs."""

    report_of: Mapping[str, str]  # version id -> its report's id
    reports: Mapping[str, TTPReport]  # the reports not withdrawn, by id
    owner: Mapping[str, ThreatActor]  # report id -> the actor it belongs to now, after merges
    workspaces: Mapping[str, Workspace]


def _move_lookups(db: Session, org_id: str, version_ids: Collection[str]) -> _MoveLookups:
    report_of = dict(
        db.execute(select(Version.id, Version.ttp_report_id).where(Version.id.in_(version_ids))).tuples().all()
    )
    reports = {
        t.id: t
        for t in db.scalars(
            select(TTPReport).where(TTPReport.id.in_(set(report_of.values())), TTPReport.status != TTPStatus.WITHDRAWN)
        )
    }
    actors = {a.id: a for a in db.scalars(select(ThreatActor).where(ThreatActor.org_id == org_id))}
    survivor = survivors(db, org_id)
    owner = {
        t.id: actors[aid]
        for t in reports.values()
        if (aid := survivor.get(t.threat_actor_id or "", t.threat_actor_id or "")) in actors
    }
    ws_ids = {t.workspace_id for t in reports.values()}
    workspaces = {w.id: w for w in db.scalars(select(Workspace).where(Workspace.id.in_(ws_ids)))}
    return _MoveLookups(report_of, reports, owner, workspaces)


def _moved(db: Session, bv: ActorBriefVersion, lk: _MoveLookups, actor_ids: Collection[str]) -> list[dict[str, Any]]:
    """The brief's reports that now belong to an actor outside `actor_ids`, by key."""
    in_brief = {lk.report_of[v] for v in bv.version_ids or [] if v in lk.report_of}
    moved = [
        {
            "ttp_report_id": t.id,
            "key": key_for(db, t, lk.workspaces.get(t.workspace_id)),
            "attack_id": t.attack_id,
            "to": {"id": a.id, "name": a.name, "is_default": a.is_default},
        }
        for tid in in_brief
        if (t := lk.reports.get(tid)) is not None and (a := lk.owner.get(tid)) is not None and a.id not in actor_ids
    ]
    return sorted(moved, key=lambda d: d["key"])


def covered_versions(db: Session, bv: ActorBriefVersion) -> list[Version]:
    """The report versions a published brief covers, in the brief's own order."""
    by_id = {v.id: v for v in db.scalars(select(Version).where(Version.id.in_(bv.version_ids or [])))}
    return [by_id[i] for i in bv.version_ids or [] if i in by_id]


def ser_brief_version(
    v: ActorBriefVersion, names: Mapping[str, str] | None = None, *, full: bool = False
) -> dict[str, Any]:
    """A published brief for the API; `full` adds its text and the versions it covers."""
    d: dict[str, Any] = {
        "id": v.id,
        "threat_actor_id": v.threat_actor_id,
        "number": v.number,
        "tlp": v.tlp,
        "change_note": v.change_note,
        "published_by_name": (names or {}).get(v.published_by or ""),
        "published_at": iso(v.published_at),
        "summary": v.summary_json or {},
        "report_count": len(v.version_ids or []),
        "shared_with_teams": v.shared_with_teams,
    }
    if full:
        d["brief_text"] = v.brief_text
        d["version_ids"] = v.version_ids or []
    return d


def team_briefs(db: Session, p: Principal) -> list[dict[str, Any]]:
    """What a team reads of the Intel cell's actor briefs (SPEC 2.12): of each curated actor, the
    latest brief the Intel lead shared with the teams, within the reader's clearance, with its text
    and the techniques it covers; never the reports it covers, the teams or systems they come from,
    or the actor replay, so the teams stay anonymous to each other."""
    rows = db.execute(
        select(ActorBriefVersion, ThreatActor)
        .join(ThreatActor, ThreatActor.id == ActorBriefVersion.threat_actor_id)
        .options(defer(ActorBriefVersion.keyframes_json))  # the frozen replay, never sent to a team
        .where(
            ActorBriefVersion.org_id == p.org_id,
            ActorBriefVersion.shared_with_teams.is_(True),
            ThreatActor.curation == Curation.CURATED,
            ThreatActor.merged_into_id.is_(None),
        )
        .order_by(ThreatActor.name, ThreatActor.id, ActorBriefVersion.number.desc())
    ).tuples()
    latest: dict[str, tuple[ActorBriefVersion, ThreatActor]] = {}
    for v, a in rows:
        if a.id not in latest and p.cleared_for(v.tlp):
            latest[a.id] = (v, a)
    return [_team_brief(v, a) for v, a in latest.values()]


def _team_brief(v: ActorBriefVersion, a: ThreatActor) -> dict[str, Any]:
    techniques = (v.summary_json or {}).get("techniques") or []
    return {
        "id": v.id,
        "threat_actor": {"id": a.id, "name": a.name, "kind": a.kind, "aliases": list(a.aliases or [])},
        "number": v.number,
        "tlp": v.tlp,
        "change_note": v.change_note,
        "published_at": iso(v.published_at),
        "brief_text": v.brief_text,
        "techniques": [{"id": t.get("id"), "name": t.get("name"), "tactics": t.get("tactics", [])} for t in techniques],
    }
