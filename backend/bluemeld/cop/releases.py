"""COP releases: the Intel lead releases chosen layers to chosen workspaces (or to Management
only) as an immutable, numbered snapshot; teams look up what a delivered release knows."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.locks import lock
from ..core.markings import marking_clause
from ..core.models import TLP, TLP_LEVELS, UNKNOWN_TLP_MESSAGE, Organization, Workspace
from ..core.principal import Principal
from ..core.scoping import tlp_allowed
from ..integrations.outbox import emit
from ..realtime import publish
from ..serialize import iso
from .curation import sync_red_infra
from .models import LAYERS, CopRelease, CopReleaseWorkspace, Layer
from .picture import release_snapshot
from .shapes import CopReleaseOut, LookupHit, ReleaseDeliveryOut, ReleaseExtras

MAX_TITLE_CHARS: Final = 300


@dataclass(frozen=True)
class _ReleaseRequest:
    """A release request, checked."""

    layers: list[str]
    tlp: str
    ws_ids: list[str]
    management_only: bool


def _layers(data: Mapping[str, Any]) -> list[str]:
    layers = list(dict.fromkeys(data.get("layers") or [Layer.BASELINE]))
    if any(x not in LAYERS for x in layers):
        raise HTTPException(422, f"Each layer must be one of {', '.join(LAYERS)}")
    return layers


def _tlp(data: Mapping[str, Any]) -> str:
    tlp = data.get("tlp") or TLP.AMBER
    if tlp not in TLP_LEVELS:
        raise HTTPException(422, UNKNOWN_TLP_MESSAGE)
    return str(tlp)


def _workspaces(db: Session, org: Organization, data: Mapping[str, Any]) -> list[str]:
    """The workspaces named, each once."""
    ws_ids = list(dict.fromkeys(data.get("workspace_ids") or []))
    valid = set(db.scalars(select(Workspace.id).where(Workspace.org_id == org.id)).all())
    if any(w not in valid for w in ws_ids):
        raise HTTPException(422, "That workspace is not in this organization")
    return ws_ids


def _checked(db: Session, p: Principal, org: Organization, data: Mapping[str, Any]) -> _ReleaseRequest:
    if not p.is_intel_lead:
        raise HTTPException(403, "Only the Intel lead releases the COP")
    layers = _layers(data)
    tlp = _tlp(data)
    management_only = bool(data.get("management_only"))
    # A Management-only release goes to no workspace, whichever the request names.
    ws_ids = [] if management_only else _workspaces(db, org, data)
    if not management_only and not ws_ids:
        raise HTTPException(422, "Pick the workspaces to release to, or release to Management only")
    return _ReleaseRequest(layers=layers, tlp=tlp, ws_ids=ws_ids, management_only=management_only)


def _deliver(db: Session, r: CopRelease, ws_ids: Sequence[str]) -> None:
    for w in ws_ids:
        db.add(CopReleaseWorkspace(release_id=r.id, workspace_id=w))
        publish(db, f"ws:{w}", "cop", release_id=r.id)
    db.flush()


def _announce(db: Session, p: Principal, r: CopRelease, req: _ReleaseRequest) -> None:
    """Tell integrations, the audit log, Management, and Intel about the release."""
    emit(
        db,
        r.org_id,
        "cop.released",
        {
            "release": {
                "id": r.id,
                "number": r.number,
                "layers": req.layers,
                "workspaces": len(req.ws_ids),
                "management_only": req.management_only,
            }
        },
    )
    audit(
        db,
        p,
        "cop.released",
        target_type="cop_release",
        target_id=r.id,
        number=r.number,
        layers=req.layers,
        workspaces=len(req.ws_ids),
    )
    publish(db, "mgmt", "cop", release_id=r.id, tlp=req.tlp)
    publish(db, "intel", "cop", release_id=r.id)


def release(db: Session, p: Principal, org: Organization, data: Mapping[str, Any]) -> CopRelease:
    """Release chosen layers; `data` is the request body, as sent. Releasing red infrastructure
    first brings in what vetted IOCs name. The caller commits.

    Raises:
        HTTPException: 403 unless `p` is the Intel lead; 422 for unknown layers, TLP, or
            workspaces, or no workspaces without `management_only`.
    """
    req = _checked(db, p, org, data)
    # Releases are made one at a time per organization: each takes the next number, and red
    # infrastructure brought in for one is there for the next.
    lock(db, org)
    if Layer.RED_INFRA in req.layers:
        sync_red_infra(db, org.id)
    snap = release_snapshot(db, org.id, req.layers, tlp=req.tlp)
    number = (db.scalar(select(func.max(CopRelease.number)).where(CopRelease.org_id == org.id)) or 0) + 1
    r = CopRelease(
        org_id=org.id,
        number=number,
        title=(data.get("title") or f"COP v{number}")[:MAX_TITLE_CHARS],
        note=data.get("note") or "",
        tlp=req.tlp,
        layers=req.layers,
        management_only=req.management_only,
        snapshot_json=snap,
        published_by=p.id,
    )
    db.add(r)
    db.flush()
    if not req.management_only:
        _deliver(db, r, req.ws_ids)
    _announce(db, p, r, req)
    return r


def ser_release(r: CopRelease, extra: ReleaseExtras | None = None) -> CopReleaseOut:
    """A release with its counts, plus what the route adds (`extra`)."""
    snap = r.snapshot_json or {}
    return {
        "id": r.id,
        "number": r.number,
        "title": r.title,
        "note": r.note,
        "tlp": r.tlp,
        "layers": r.layers or [],
        "management_only": r.management_only,
        "published_at": iso(r.published_at),
        "counts": {
            "systems": len(snap.get("nodes", [])),
            "subnets": len(snap.get("subnets", [])),
            "ttp_lines": len(snap.get("ttp_lines", [])),
        },
        **(extra or {}),
    }


def visible_releases(db: Session, p: Principal) -> list[CopRelease]:
    """The organization's releases, newest first: all for Intel, those within Management's clearance."""
    stmt = select(CopRelease).where(CopRelease.org_id == p.org_id)
    if not p.is_intel:
        stmt = stmt.where(CopRelease.tlp.in_(tlp_allowed(p)))
    return list(db.scalars(stmt.order_by(CopRelease.number.desc())).all())


def team_deliveries(db: Session, p: Principal, ws_id: str) -> list[tuple[CopRelease, CopReleaseWorkspace]]:
    """The releases delivered to a workspace within `p`'s clearance, newest first, with their delivery."""
    return list(
        db.execute(
            select(CopRelease, CopReleaseWorkspace)
            .join(CopReleaseWorkspace, CopReleaseWorkspace.release_id == CopRelease.id)
            .where(CopReleaseWorkspace.workspace_id == ws_id, marking_clause(p, CopRelease.tlp))
            .order_by(CopRelease.number.desc())
        )
        .tuples()
        .all()
    )


def deliveries(
    db: Session, release_ids: Sequence[str], ws_names: Mapping[str, str]
) -> dict[str, list[ReleaseDeliveryOut]]:
    """The workspaces each release went to, and when each imported it, by workspace name; by
    release id, in one query for them all."""
    sent: dict[str, list[ReleaseDeliveryOut]] = {i: [] for i in release_ids}
    if not release_ids:
        return sent
    rows = db.scalars(select(CopReleaseWorkspace).where(CopReleaseWorkspace.release_id.in_(release_ids))).all()
    for d in sorted(rows, key=lambda d: (ws_names.get(d.workspace_id) or "", d.workspace_id)):
        sent[d.release_id].append(
            {"workspace_id": d.workspace_id, "name": ws_names.get(d.workspace_id), "imported_at": iso(d.imported_at)}
        )
    return sent


def _hits_in(r: CopRelease, needle: str, out: list[LookupHit]) -> None:
    """Add the release's systems named `needle` (by an identifier or the label) to `out`, once each."""
    for n in (r.snapshot_json or {}).get("nodes", []):
        vals = {i["value"].lower() for i in n.get("identifiers", [])} | {n["label"].lower()}
        if needle in vals and not any(o["cop_system_id"] == n["id"] for o in out):
            out.append(
                {
                    "release_id": r.id,
                    "release_number": r.number,
                    "cop_system_id": n["id"],
                    "label": n["label"],
                    "role": n.get("role", ""),
                    "band": n["band"],
                }
            )


def lookup(db: Session, p: Principal, ws_id: str, value: str) -> list[LookupHit]:
    """ "Import from COP": a name or address the team typed that a release delivered to them
    (within `p`'s clearance) knows but their workspace does not. The newest release that knows it
    answers."""
    v = value.strip()
    if not v:
        return []
    rel_ids = list(
        db.scalars(select(CopReleaseWorkspace.release_id).where(CopReleaseWorkspace.workspace_id == ws_id)).all()
    )
    if not rel_ids:
        return []
    out: list[LookupHit] = []
    stmt = select(CopRelease).where(CopRelease.id.in_(rel_ids), marking_clause(p, CopRelease.tlp))
    for r in db.scalars(stmt.order_by(CopRelease.number.desc())).all():
        _hits_in(r, v.lower(), out)
        if out:
            break
    return out
