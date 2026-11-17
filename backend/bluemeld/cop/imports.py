"""A team's side of a release: the diff against what it imported before, and importing all or
part of a release. Later releases arrive as a diff that never overwrites what the team edited
locally, unless the team says so per field."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from contextlib import suppress
from dataclasses import dataclass, field
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.principal import Principal
from ..db import utcnow
from ..environment import systems as sysx
from ..environment.mapping import stored_subnet_band
from ..environment.models import Band, EnvSubnet, System, SystemEdge, SystemKind, SystemSource
from ..observables import service as obs_service
from ..realtime import publish
from .identifiers import SYNCED_FIELDS
from .models import CopRelease, CopReleaseWorkspace, Layer
from .releases import ser_release
from .shapes import DiffEntry, FieldChange, ImportResult, LinkedSystemRow, NewSystemRow, ReleaseDiff

DIFF_STATUSES: Final = ("new", "changed", "same")
BAND_FIELD: Final = "band"
# A released node as the snapshot stores it (untyped JSON; see `cop/shapes.py`).
Node = Mapping[str, Any]


@dataclass
class _Tally:
    """What an import did."""

    created: int = 0
    linked: int = 0
    updated: int = 0
    kept_local: int = 0

    def result(self) -> ImportResult:
        """The import's counts, as the API returns them."""
        return {"created": self.created, "linked": self.linked, "updated": self.updated, "kept_local": self.kept_local}


@dataclass(frozen=True)
class _Import:
    """One release being imported into one workspace by one person."""

    db: Session
    p: Principal
    ws_id: str
    tally: _Tally = field(default_factory=_Tally)


def linked_systems(db: Session, ws_id: str) -> dict[str | None, System]:
    """The workspace's canonical systems linked to the COP, by COP system id."""
    return {
        s.cop_system_id: s
        for s in db.scalars(
            select(System)
            .where(System.workspace_id == ws_id, System.cop_system_id.is_not(None), System.merged_into_id.is_(None))
            .order_by(System.id)
        ).all()
    }


def _matching_system(db: Session, ws_id: str, n: Node) -> System | None:
    """The workspace system one of the released node's identifiers names, if any."""
    for i in n.get("identifiers", []):
        match = sysx.find_system(db, ws_id, i["type"], i["value"])
        if match:
            return match
    return None


def _released(n: Node) -> dict[str, Any]:
    return {f: n.get(f, "") for f in SYNCED_FIELDS}


def _is_blank(value: object) -> bool:
    """None or the empty string: a value the release does not set."""
    return value is None or (isinstance(value, str) and not value)


# ---- the diff -----------------------------------------------------------------------------


def _field_changes(released: Mapping[str, Any], s: System) -> list[FieldChange]:
    """The synced fields the release moved since the last import, flagging those the team edited."""
    synced = s.cop_synced or {}
    changes: list[FieldChange] = []
    for f in SYNCED_FIELDS:
        rv, sv, lv = released[f], synced.get(f), getattr(s, f)
        if rv != sv and not _is_blank(rv):
            changes.append(
                {
                    "field": f,
                    "release": rv,
                    "last_import": sv,
                    "local": lv,
                    "locally_edited": sv is not None and lv != sv,
                }
            )
    return changes


def _new_row(db: Session, ws_id: str, n: Node, entry: DiffEntry) -> NewSystemRow:
    """A released system the workspace does not have; it may match a team system by identifier."""
    match = _matching_system(db, ws_id, n)
    return {
        **entry,
        "status": "new",
        "matches_system": {"id": match.id, "label": match.label} if match else None,
    }


def _linked_row(n: Node, s: System, entry: DiffEntry) -> LinkedSystemRow:
    changes = _field_changes(_released(n), s)
    linked_row: LinkedSystemRow = {
        **entry,
        "status": "changed" if changes else "same",
        "system_id": s.id,
        "changes": changes,
    }
    return linked_row


def diff(db: Session, ws_id: str, r: CopRelease) -> ReleaseDiff:
    """Per released COP system: new (not in the workspace), changed (the COP moved since the
    last import; fields the team edited locally are flagged, never overwritten), or same."""
    snap = r.snapshot_json or {}
    linked = linked_systems(db, ws_id)
    subnet_names = {s["id"]: s for s in snap.get("subnets", [])}
    rows: list[NewSystemRow | LinkedSystemRow] = []
    for n in snap.get("nodes", []):
        entry: DiffEntry = {
            "cop_system_id": n["id"],
            "label": n["label"],
            "band": n["band"],
            "layer": n.get("layer", Layer.BASELINE),
            "zone": n.get("zone", ""),
            "subnet": (subnet_names.get(n.get("subnet_id") or "") or {}).get("cidr"),
            "identifiers": n.get("identifiers", []),
        }
        s = linked.get(n["id"])
        rows.append(_new_row(db, ws_id, n, entry) if s is None else _linked_row(n, s, entry))
    return {
        "release": ser_release(r),
        "systems": rows,
        "counts": {k: len([x for x in rows if x["status"] == k]) for k in DIFF_STATUSES},
    }


# ---- importing ----------------------------------------------------------------------------


@dataclass(frozen=True)
class _Pick:
    """What an import request picked from a release."""

    everything: bool
    ids: set[str]
    subnets: set[str]
    zones: set[str]
    subnet_cidrs: Mapping[str, str | None]  # released subnet id -> its CIDR

    def wants(self, n: Node) -> bool:
        """Whether the request picked this released node."""
        if self.everything or n["id"] in self.ids:
            return True
        if self.subnet_cidrs.get(n.get("subnet_id") or "") in self.subnets:
            return True
        return bool(n.get("zone") and n["zone"] in self.zones)


def _chosen_nodes(snap: Mapping[str, Any], data: Mapping[str, Any]) -> list[Node]:
    """The released nodes the request picked: all, or by COP system, subnet, or zone."""
    pick = _Pick(
        everything=bool(data.get("all")),
        ids=set(data.get("cop_system_ids") or []),
        subnets=set(data.get("subnets") or []),
        zones=set(data.get("zones") or []),
        subnet_cidrs={s["id"]: s.get("cidr") for s in snap.get("subnets", [])},
    )
    return [n for n in snap.get("nodes", []) if pick.wants(n)]


def _import_subnets(db: Session, ws_id: str, snap: Mapping[str, Any], nodes: Sequence[Node]) -> dict[str, str]:
    """The workspace subnet for each released subnet the chosen nodes sit in, created if missing."""
    subnets = {s["id"]: s for s in snap.get("subnets", [])}
    ws_sub: dict[str, str] = {}
    for n in nodes:
        sid = n.get("subnet_id")
        if not (sid and sid in subnets and sid not in ws_sub):
            continue
        cs = subnets[sid]
        row = db.scalar(select(EnvSubnet).where(EnvSubnet.workspace_id == ws_id, EnvSubnet.cidr == cs["cidr"]))
        if row is None:
            row = EnvSubnet(
                workspace_id=ws_id,
                cidr=cs["cidr"],
                name=cs.get("name", ""),
                band=stored_subnet_band(cs),
                cop_subnet_id=sid,
            )
            db.add(row)
            db.flush()
        ws_sub[sid] = row.id
    return ws_sub


def _new_system(run: _Import, n: Node) -> System:
    """Link the workspace system an identifier names, or create one from the released node."""
    released = _released(n)
    s = _matching_system(run.db, run.ws_id, n)
    if s:
        for f in SYNCED_FIELDS:
            if not getattr(s, f) and released[f]:
                setattr(s, f, released[f])
        run.tally.linked += 1
    else:
        # the release's band is the Fusion cell's call (red infrastructure stays red): lock it
        # so the workspace's inventory banding does not pull it into blue space
        s = sysx.create_system(
            run.db,
            run.ws_id,
            n["label"],
            source=SystemSource.COP,
            p=run.p,
            kind=n.get("kind") or SystemKind.HOST,
            band=n.get("band") or Band.BLUE,
            band_locked=bool(n.get("band")),
            device_type=n.get("device_type", ""),
            role=n.get("role", ""),
            owner=n.get("owner", ""),
            criticality=n.get("criticality", ""),
        )
        run.tally.created += 1
    for i in n.get("identifiers", []):
        with suppress(HTTPException):  # already names another system: leave it for a merge
            o = obs_service.get_or_create(run.db, run.ws_id, i["type"], i["value"])
            sysx.attach(run.db, s, o, run.p)
    s.cop_system_id = n["id"]
    s.cop_synced = released
    return s


def _update_linked(run: _Import, n: Node, s: System, overwrite: set[str]) -> None:
    """Apply the fields the release moved, keeping the team's local edits unless `overwrite` names them."""
    released = _released(n)
    synced = dict(s.cop_synced or {})
    for f in SYNCED_FIELDS:
        rv, sv, lv = released[f], synced.get(f), getattr(s, f)
        if rv == sv or _is_blank(rv):
            continue
        if sv is not None and lv != sv and f not in overwrite:
            run.tally.kept_local += 1  # the team edited it: keep theirs
        else:
            setattr(s, f, rv)
            run.tally.updated += 1
            if f == BAND_FIELD:
                s.band_locked = True  # the Fusion cell's call: the workspace's re-banding keeps it
        synced[f] = rv
    s.cop_synced = synced


def _import_node(run: _Import, n: Node, s: System | None, overwrite: set[str]) -> System:
    if s is None:
        s = _new_system(run, n)
    else:
        _update_linked(run, n, s, overwrite)
    if n.get("band") and s.band != n["band"] and not s.band_locked and n.get("layer") == Layer.RED_INFRA:
        # red infrastructure stays red: locked, as a new system from the release is
        s.band, s.band_locked = n["band"], True
    return s


def _import_runs_on(run: _Import, nodes: Sequence[Node], by_cop: Mapping[str, System]) -> None:
    """Shared hosts between imported systems, unless a system already runs on something."""
    for n in nodes:
        host = n.get("runs_on_id")
        if host and host in by_cop and not by_cop[n["id"]].runs_on_id:
            with suppress(HTTPException):  # a cycle in the workspace: leave it
                sysx.set_runs_on(run.db, by_cop[n["id"]], by_cop[host].id)


def _import_edges(run: _Import, edges: Sequence[Mapping[str, Any]], by_cop: Mapping[str, System]) -> None:
    """Released edges between imported systems that the workspace does not have yet."""
    for e in edges:
        a, b = by_cop.get(e["from"]), by_cop.get(e["to"])
        if not (a and b):
            continue
        if not run.db.scalar(
            select(SystemEdge).where(
                SystemEdge.workspace_id == run.ws_id,
                SystemEdge.from_system_id == a.id,
                SystemEdge.to_system_id == b.id,
                SystemEdge.kind == e["kind"],
            )
        ):
            run.db.add(
                SystemEdge(
                    workspace_id=run.ws_id,
                    from_system_id=a.id,
                    to_system_id=b.id,
                    kind=e["kind"],
                    label=e.get("label", ""),
                )
            )


def _mark_imported(db: Session, p: Principal, ws_id: str, r: CopRelease) -> None:
    rw = db.get(CopReleaseWorkspace, (r.id, ws_id))
    if rw:
        rw.imported_at = utcnow()
        rw.imported_by = p.id


def import_release(db: Session, p: Principal, ws_id: str, r: CopRelease, *, data: Mapping[str, Any]) -> ImportResult:
    """Import all or part of a release: by COP system, subnet, or zone. New systems are created
    (or an existing system with a matching identifier is linked); changed fields apply only
    where the team did not edit them, unless `overwrite_local` names the field. `mark_only`
    records the release as imported and changes nothing else. The caller commits.

    Raises:
        HTTPException: 422 when the request picks nothing.
    """
    run = _Import(db, p, ws_id)
    if data.get("mark_only"):
        _mark_imported(db, p, ws_id, r)
        audit(db, p, "cop.marked_imported", target_type="cop_release", target_id=r.id, workspace_id=ws_id)
        publish(db, f"ws:{ws_id}", "map")
        return run.tally.result()
    snap = r.snapshot_json or {}
    nodes = _chosen_nodes(snap, data)
    if not nodes:
        raise HTTPException(422, "Pick systems, subnets, or zones to import (or all)")
    overwrite = set(data.get("overwrite_local") or [])
    linked = linked_systems(db, ws_id)
    ws_sub = _import_subnets(db, ws_id, snap, nodes)
    by_cop: dict[str, System] = {}
    for n in nodes:
        s = _import_node(run, n, linked.get(n["id"]), overwrite)
        if n.get("subnet_id") in ws_sub and not s.subnet_id:
            s.subnet_id = ws_sub[n["subnet_id"]]
        by_cop[n["id"]] = s
    _import_runs_on(run, nodes, by_cop)
    _import_edges(run, snap.get("edges", []), by_cop)
    _mark_imported(db, p, ws_id, r)
    db.flush()
    sysx.reclassify_workspace(db, ws_id)
    audit(db, p, "cop.imported", target_type="cop_release", target_id=r.id, workspace_id=ws_id, **run.tally.result())
    publish(db, f"ws:{ws_id}", "map")
    return run.tally.result()
