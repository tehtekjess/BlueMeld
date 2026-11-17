"""Threat actors: an organization catalog curated by the Intel cell with a
default "Unknown actor". Teams may propose actors; a proposal is visible to its workspace and
the Intel cell until Intel curates it. Attribution strength lives on each TTP report."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import ColumnElement, and_, false, func, or_, select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.locks import lock, lock_and_reload
from ..core.models import ApiScope, Organization
from ..core.principal import Principal
from ..core.scoping import not_found, require, tlp_allowed, ttp_report_clause
from ..db import utcnow
from ..reports.models import Version, VersionState
from ..serialize import iso
from .models import ACTOR_KINDS, ActorKind, Curation, ThreatActor, TTPReport, TTPStatus

DEFAULT_NAME: Final = "Unknown actor"
DEFAULT_DESCRIPTION: Final = "Activity not yet attributed to a known or tracked actor."
NAME_MAX_CHARS: Final = 200
ALIAS_MAX_CHARS: Final = 120
MAX_ALIASES: Final = 30
DESCRIPTION_MAX_CHARS: Final = 10_000
# An edit that sends this field sets it, and an empty value clears it.
ATTACK_GROUP_FIELD: Final = "attack_group_id"
# The version states Management counts: decided, and waiting for its decision.
MANAGEMENT_STATES: Final = (VersionState.ACCEPTED, VersionState.PENDING)
# The answer to a merge of actors that another merge changed while this one was checked.
MERGED_MEANWHILE: Final = "Someone else merged one of these actors at the same moment; reload them and try again"

Counts = dict[str, int]  # reports, accepted, pending


def alias_ids(db: Session, actor: ThreatActor) -> list[str]:
    """An actor plus everything merged into it (versions keep the id they were published with)."""
    ids = {actor.id}
    frontier = [actor.id]
    while frontier:
        rows = db.scalars(select(ThreatActor.id).where(ThreatActor.merged_into_id.in_(frontier))).all()
        frontier = [r for r in rows if r not in ids]
        ids |= set(frontier)
    return list(ids)


def ensure_default_actor(db: Session, org_id: str) -> ThreatActor:
    """The organization's "Unknown actor", created (and flushed) on first use."""
    a = db.scalar(select(ThreatActor).where(ThreatActor.org_id == org_id, ThreatActor.is_default.is_(True)))
    if a:
        return a
    a = ThreatActor(
        org_id=org_id,
        name=DEFAULT_NAME,
        kind=ActorKind.UNKNOWN,
        curation=Curation.CURATED,
        is_default=True,
        description=DEFAULT_DESCRIPTION,
    )
    db.add(a)
    db.flush()
    return a


def actor_clause(p: Principal) -> ColumnElement[bool]:
    """The catalog actors (not merged away) the caller may list: Intel sees every one; a team
    sees curated actors and its own proposals; Management sees curated actors; a service
    account needs the read scope."""
    base = and_(ThreatActor.org_id == p.org_id, ThreatActor.merged_into_id.is_(None))
    if p.is_intel:
        return base
    if p.is_client:
        return and_(base, ThreatActor.curation == Curation.CURATED) if ApiScope.REPORTS_READ in p.scopes else false()
    parts: list[ColumnElement[bool]] = []
    if p.is_management or p.workspace_ids():
        parts.append(ThreatActor.curation == Curation.CURATED)
    mine = p.workspace_ids()
    if mine:
        parts.append(and_(ThreatActor.curation == Curation.PROPOSED, ThreatActor.proposed_workspace_id.in_(list(mine))))
    if not parts:
        return false()
    return and_(base, or_(*parts))


def can_see(p: Principal, a: ThreatActor) -> bool:
    """Whether the caller may see this actor by `actor_clause`'s rules (merged actors included)."""
    if a.org_id != p.org_id:
        return False
    if p.is_intel:
        return True
    if a.curation == Curation.PROPOSED:
        return bool(a.proposed_workspace_id and p.in_workspace(a.proposed_workspace_id))
    if p.is_client:
        return ApiScope.REPORTS_READ in p.scopes
    return p.is_management or bool(p.workspace_ids())


def management_reads(db: Session, p: Principal, a: ThreatActor) -> bool:
    """Management may open (read-only) the page of any actor, team-proposed or not, that a version
    it can see (not superseded, within clearance) is attributed to, directly or through an actor
    merged into it. Writes stay with the Intel cell (every write route requires it)."""
    if not p.is_management or a.org_id != p.org_id:
        return False

    q = (
        select(Version.id)
        .where(
            Version.org_id == p.org_id,
            Version.threat_actor_id.in_(alias_ids(db, a)),
            Version.state != VersionState.SUPERSEDED,
            Version.tlp.in_(tlp_allowed(p)),
        )
        .limit(1)
    )
    return db.scalar(q) is not None


def get_actor(db: Session, p: Principal, actor_id: str, *, follow_merge: bool = True) -> ThreatActor:
    """Load an actor the caller may see, following merges to the survivor unless `follow_merge`
    is off. Raises 404 when there is none or the caller may not see it."""
    a = db.get(ThreatActor, actor_id)
    seen: set[str] = set()
    while follow_merge and a is not None and a.merged_into_id and a.id not in seen:
        seen.add(a.id)
        a = db.get(ThreatActor, a.merged_into_id)
    if not a or not (can_see(p, a) or management_reads(db, p, a)):
        raise not_found("The threat actor was not found")
    return a


def canonical_id(db: Session, actor_id: str | None) -> str | None:
    """The id of the actor this one was (eventually) merged into, or its own id."""
    seen: set[str] = set()
    while actor_id and actor_id not in seen:
        seen.add(actor_id)
        a = db.get(ThreatActor, actor_id)
        if not a or not a.merged_into_id:
            return actor_id
        actor_id = a.merged_into_id
    return actor_id


def report_counts(db: Session, p: Principal, ids: list[str]) -> dict[str, Counts]:
    """Per actor, the reports the caller may see: all of them, accepted, and pending Management's
    decision. Management alone counts versions within its clearance; everyone else counts live
    reports (withdrawn ones aside). Actors with nothing get zeros."""
    out: dict[str, Counts] = defaultdict(lambda: {"reports": 0, "accepted": 0, "pending": 0})
    if not ids:
        return out
    if p.is_management and not p.is_intel:
        _count_versions(db, p, ids, out)
    else:
        _count_reports(db, p, ids, out)
    return out


def survivors(db: Session, org_id: str) -> dict[str, str]:
    """Every actor of the organization -> the actor it was (eventually) merged into, or itself."""
    ptr = dict(
        db.execute(select(ThreatActor.id, ThreatActor.merged_into_id).where(ThreatActor.org_id == org_id))
        .tuples()
        .all()
    )
    out: dict[str, str] = {}
    for aid in ptr:
        cur, seen = aid, set()
        while (nxt := ptr.get(cur)) and cur not in seen:
            seen.add(cur)
            cur = nxt
        out[aid] = cur
    return out


def _count_versions(db: Session, p: Principal, ids: list[str], out: dict[str, Counts]) -> None:
    """Management counts reports, not versions: each report once, under the actor of its latest
    version within clearance that is pending or accepted (as the actor page lists them), with
    versions published under an actor merged away counting for the actor it was merged into."""
    latest: dict[str, tuple[int, str | None, str]] = {}  # report -> (number, actor, state)
    for ttp_id, number, actor_id, state in db.execute(
        select(Version.ttp_report_id, Version.number, Version.threat_actor_id, Version.state).where(
            Version.org_id == p.org_id, Version.state.in_(MANAGEMENT_STATES), Version.tlp.in_(tlp_allowed(p))
        )
    ).tuples():
        if ttp_id not in latest or number > latest[ttp_id][0]:
            latest[ttp_id] = (number, actor_id, state)
    survivor = survivors(db, p.org_id)
    wanted = set(ids)
    for _, actor_id, state in latest.values():
        aid = survivor.get(actor_id, actor_id) if actor_id else None
        if aid is not None and aid in wanted:
            out[aid][state] += 1
            out[aid]["reports"] += 1


def _count_reports(db: Session, p: Principal, ids: list[str], out: dict[str, Counts]) -> None:
    for aid, status, n in db.execute(
        select(TTPReport.threat_actor_id, TTPReport.status, func.count())
        .where(TTPReport.threat_actor_id.in_(ids), ttp_report_clause(p), TTPReport.status != TTPStatus.WITHDRAWN)
        .group_by(TTPReport.threat_actor_id, TTPReport.status)
    ).all():
        out[aid]["reports"] += n
        if status == TTPStatus.ACCEPTED:
            out[aid]["accepted"] += n
        elif status == TTPStatus.WITH_MANAGEMENT:
            out[aid]["pending"] += n


def _clean_aliases(v: Iterable[object] | None) -> list[str]:
    return [str(x).strip()[:ALIAS_MAX_CHARS] for x in (v or []) if str(x).strip()][:MAX_ALIASES]


def _new_actor_kind(data: Mapping[str, Any]) -> str:
    kind = data.get("kind") or ActorKind.CLUSTER
    if kind not in ACTOR_KINDS or kind == ActorKind.UNKNOWN:
        raise HTTPException(422, "The actor's kind must be named or cluster")
    return str(kind)


def _proposal_workspace(p: Principal, workspace_id: str | None) -> str | None:
    """None when the Intel cell adds a catalog actor; otherwise the proposing team's workspace."""
    if p.is_intel:
        return None
    require(
        bool(workspace_id and p.in_workspace(workspace_id)), "Only the Intel cell or a team member can add an actor"
    )
    return workspace_id


def _refuse_duplicate(db: Session, p: Principal, name: str, *, renaming: ThreatActor | None = None) -> None:
    """Refuse a name an actor the caller can see already has, ignoring case (409, with that actor's
    id); `renaming` is the actor being renamed, whose own name doesn't count."""
    stmt = select(ThreatActor).where(
        ThreatActor.org_id == p.org_id,
        ThreatActor.merged_into_id.is_(None),
        func.lower(ThreatActor.name) == func.lower(name),
    )
    if renaming is not None:
        stmt = stmt.where(ThreatActor.id != renaming.id)
    dupe = next((a for a in db.scalars(stmt.order_by(ThreatActor.created_at, ThreatActor.id)) if can_see(p, a)), None)
    if dupe:
        raise HTTPException(409, {"message": f"{dupe.name} already exists", "actor_id": dupe.id})


def create(db: Session, p: Principal, data: Mapping[str, Any], workspace_id: str | None = None) -> ThreatActor:
    """Add an actor: a curated catalog entry from the Intel cell, or a team's proposal for
    `workspace_id`. Refuses a name the caller can already see (409, with the existing actor's id)."""
    name = (data.get("name") or "").strip()
    if not name:
        raise HTTPException(422, "An actor needs a name")
    kind = _new_actor_kind(data)
    ws = _proposal_workspace(p, workspace_id)
    curation = Curation.CURATED if p.is_intel else Curation.PROPOSED
    # Actors are added one at a time per organization, so a name added at the same instant is seen.
    lock(db, db.get_one(Organization, p.org_id))
    _refuse_duplicate(db, p, name)
    a = ThreatActor(
        org_id=p.org_id,
        name=name[:NAME_MAX_CHARS],
        kind=kind,
        curation=curation,
        proposed_workspace_id=ws,
        aliases=_clean_aliases(data.get("aliases")),
        description=(data.get("description") or "")[:DESCRIPTION_MAX_CHARS],
        attack_group_id=(data.get("attack_group_id") or None),
        created_by=p.id if p.is_user else None,
    )
    db.add(a)
    db.flush()
    audit(db, p, "threat_actor.created", target_type="threat_actor", target_id=a.id, curation=curation)
    return a


def update(db: Session, p: Principal, a: ThreatActor, data: Mapping[str, Any]) -> ThreatActor:
    """The Intel cell edits a catalog entry or curates a team's proposal. The default actor keeps
    its name and its `unknown` kind; no other actor may take that kind."""
    require(p.is_intel, "The Intel cell curates the actor catalog")
    _rename(db, p, a, data.get("name"))
    _update_kind(a, data)
    _update_details(a, data)
    if data.get("curation") == Curation.CURATED and a.curation == Curation.PROPOSED:
        a.curation = Curation.CURATED
        a.proposed_workspace_id = None
        audit(db, p, "threat_actor.curated", target_type="threat_actor", target_id=a.id)
    a.updated_at = utcnow()
    return a


def _rename(db: Session, p: Principal, a: ThreatActor, name: str | None) -> None:
    """A new name, checked as a new actor's is: not empty, and no other visible actor's (any case).

    Raises:
        HTTPException: 409 for the default actor or a name another visible actor has; 422 for an
            empty name.
    """
    if name is None:
        return
    name = name.strip()[:NAME_MAX_CHARS]
    if a.is_default and name != a.name:
        raise HTTPException(409, "The default actor keeps its name")
    if not name:
        raise HTTPException(422, "An actor needs a name")
    if name.lower() != a.name.lower():
        # renames happen one at a time per organization, as additions do (see `create`)
        lock(db, db.get_one(Organization, p.org_id))
        _refuse_duplicate(db, p, name, renaming=a)
    a.name = name


def _update_kind(a: ThreatActor, data: Mapping[str, Any]) -> None:
    if data.get("kind"):
        if data["kind"] not in ACTOR_KINDS or (data["kind"] == ActorKind.UNKNOWN) != a.is_default:
            raise HTTPException(422, "The actor's kind must be named or cluster")
        a.kind = data["kind"]


def _update_details(a: ThreatActor, data: Mapping[str, Any]) -> None:
    if data.get("aliases") is not None:
        a.aliases = _clean_aliases(data["aliases"])
    if data.get("description") is not None:
        a.description = data["description"][:DESCRIPTION_MAX_CHARS]
    if ATTACK_GROUP_FIELD in data:
        a.attack_group_id = data["attack_group_id"] or None


def merge(db: Session, p: Principal, dup: ThreatActor, into: ThreatActor) -> ThreatActor:
    """Fold a duplicate or a proposal into a catalog actor. Live TTP reports follow; versions keep
    the id they were published with and resolve through the pointer.

    Raises:
        HTTPException: 403 outside the Intel cell; 422 for the same actor; 409 for the default
            actor, or when another merge changed either actor after this request read it.
    """
    require(p.is_intel, "The Intel cell curates the actor catalog")
    if dup.id == into.id:
        raise HTTPException(422, "An actor cannot be merged into itself; pick a different actor")
    _lock_unmerged(db, dup, into)
    if dup.is_default:
        raise HTTPException(409, "The default actor cannot be merged away")
    for t in db.scalars(select(TTPReport).where(TTPReport.threat_actor_id == dup.id)).all():
        t.threat_actor_id = into.id
    into.aliases = _clean_aliases(list(dict.fromkeys([*(into.aliases or []), dup.name, *(dup.aliases or [])])))
    dup.merged_into_id = into.id
    dup.updated_at = into.updated_at = utcnow()
    audit(db, p, "threat_actor.merged", target_type="threat_actor", target_id=dup.id, into=into.id)
    return into


def _lock_unmerged(db: Session, *merging: ThreatActor) -> None:
    """Hold the actors for this merge (in one order, so two merges never wait on each other), and
    refuse when another merge changed either of them after this request read it: two actors merged
    into each other at once would point at each other."""
    seen = [a.merged_into_id for a in merging]
    for a in sorted(merging, key=lambda a: a.id):
        lock_and_reload(db, a)
    if [a.merged_into_id for a in merging] != seen:
        raise HTTPException(409, MERGED_MEANWHILE)


def ser(a: ThreatActor, counts: Mapping[str, int] | None = None) -> dict[str, Any]:
    """An actor for the API; `counts` (see `report_counts`) is added when given."""
    return {
        "id": a.id,
        "name": a.name,
        "aliases": a.aliases or [],
        "kind": a.kind,
        "curation": a.curation,
        "is_default": a.is_default,
        "proposed_workspace_id": a.proposed_workspace_id,
        "description": a.description,
        "attack_group_id": a.attack_group_id,
        "updated_at": iso(a.updated_at),
        **({"counts": counts} if counts is not None else {}),
    }
