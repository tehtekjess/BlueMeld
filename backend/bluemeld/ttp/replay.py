"""Actor replay: one step per TTP report version, on the map where it happened.

In a `separate_enclaves` organization each team's enclave is its own map, so the replay is a set
of per-enclave documents shown side by side. In a `shared_network` organization with a COP, the
replay runs once across the COP (see `cop/replay.py`)."""

from __future__ import annotations

from collections.abc import Collection, Sequence
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..cop.models import NetworkModel
from ..cop.replay import cop_keyframes
from ..core.models import Organization, Workspace
from ..reports.keyframes import version_keyframes
from ..reports.models import Version, VersionState
from .assemble import items_from_snapshot
from .models import ThreatActor


def version_items(
    versions: Sequence[Version], draft_states: tuple[str, ...] = (VersionState.PENDING,)
) -> list[dict[str, Any]]:
    """One replay step per version (the report as a whole), tagged with its workspace and version;
    versions in `draft_states` are drawn as drafts."""
    out: list[dict[str, Any]] = []
    for v in versions:
        snap = v.snapshot_json or {}
        for it in items_from_snapshot(
            snap, {"id": v.id, "number": v.number}, draft=v.state in draft_states, per_event=False
        ):
            it["workspace_id"] = v.workspace_id
            it["version_id"] = v.id
            out.append(it)
    return out


def actor_replay(
    db: Session,
    actor: ThreatActor,
    versions: Sequence[Version],
    *,
    tlp: str | None = None,
    brief_version_id: str | None = None,
) -> dict[str, Any]:
    """The replay of an actor's versions: across the COP in a shared-network organization that has
    one, otherwise one document per enclave. `tlp` marks the documents; `brief_version_id` ties a
    replay frozen into a published brief to that brief."""
    org = db.get_one(Organization, actor.org_id)
    items = version_items(versions)
    who = {"id": actor.id, "name": actor.name}
    if org.setting("network_model", NetworkModel.SEPARATE_ENCLAVES) == NetworkModel.SHARED_NETWORK:
        doc = cop_keyframes(db, org, items, scope={"kind": "threat_actor", "id": actor.id}, tlp=tlp)
        if doc is not None:
            return {"mode": "cop", "actor": who, "keyframes": doc, "brief_version_id": brief_version_id}
    enclaves = _enclaves(db, org, actor, items, tlp=tlp)
    return {"mode": "per_enclave", "actor": who, "enclaves": enclaves, "brief_version_id": brief_version_id}


def workspace_names(db: Session, ws_ids: Collection[str]) -> dict[str, str]:
    """The names of these workspaces, by id."""
    if not ws_ids:
        return {}
    return {w.id: w.name for w in db.scalars(select(Workspace).where(Workspace.id.in_(list(ws_ids)))).all()}


def _enclaves(
    db: Session, org: Organization, actor: ThreatActor, items: Sequence[dict[str, Any]], *, tlp: str | None
) -> list[dict[str, Any]]:
    """One replay per workspace the items happened in, ordered by workspace name. Like a version's
    replay, each carries only the systems its versions touch, with their subnets (SPEC 4.15)."""
    by_ws: dict[str, list[dict[str, Any]]] = {}
    for it in items:
        by_ws.setdefault(it["workspace_id"], []).append(it)
    names = workspace_names(db, by_ws)
    return [
        {
            "workspace_id": ws_id,
            "name": names.get(ws_id),
            "keyframes": version_keyframes(
                db,
                ws_id,
                its,
                scope={"kind": "threat_actor", "id": actor.id, "workspace_id": ws_id},
                tlp=tlp,
                cluster_window_s=org.setting("replay_cluster_window_s"),
            ),
        }
        for ws_id, its in sorted(by_ws.items(), key=lambda kv: names.get(kv[0], ""))
    ]
