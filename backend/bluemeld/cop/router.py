"""COP API: Intel builds, curates, links, and releases; Management reads the COP
map and releases within its clearance; teams see only releases delivered to their workspace,
and import them with a diff."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from fastapi import APIRouter, Depends, File, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session
from typing_extensions import NotRequired, TypedDict

from ..core.markings import reads_marking
from ..core.models import AccessMode, ApiScope
from ..core.principal import Principal, current_principal, org_of
from ..core.scoping import get_system, get_workspace, not_found, require, tlp_allowed
from ..db import get_db
from ..environment.mapping import served_map_document
from ..environment.models import UploadKind, UploadTarget
from ..environment.systems import canonical
from ..environment.uploads import mark_accepted, read_asset_list, save_upload, start_build
from ..environment.views import upload_out
from ..realtime import publish
from ..serialize import OkOut, iso
from . import curation, imports, picture, releases
from .build import apply_cop_proposal
from .models import CopRelease, CopReleaseWorkspace, CopSystem
from .shapes import (
    CopMapOut,
    CopReleaseOut,
    CopSystemOut,
    ImportResult,
    LinkCandidate,
    LookupHit,
    PromoteCandidate,
    ReleaseDiff,
    ReleaseExtras,
)

router = APIRouter(prefix="/v1", tags=["cop"])


class IdOut(TypedDict):
    """The id of what was created."""

    id: str


class BuildOut(TypedDict):
    """The upload, and for a CMDB CSV what building from it made."""

    upload: dict[str, Any]
    systems_created: NotRequired[int]
    subnets: NotRequired[int]
    links: NotRequired[int]


class LinkOut(TypedDict):
    """The COP system a team's system is now linked to, and the systems linked with it."""

    cop_system_id: str
    system_id: str
    linked: list[str]


class CopIdentifierIn(BaseModel):
    """An identifier that names a COP system; a blank one is skipped."""

    type: str
    value: str


class CopSystemIn(BaseModel):
    """A COP system's editable fields; a field left out is not changed."""

    label: str | None = None
    kind: str | None = None
    device_type: str | None = None
    band: str | None = None
    role: str | None = None
    owner: str | None = None
    criticality: str | None = None
    zone: str | None = None
    layer: str | None = None
    identifiers: list[CopIdentifierIn] = []
    retired: bool | None = None


class CopLinkIn(BaseModel):
    """A team's system to link to a COP system (or to promote into a new one)."""

    system_id: str
    cop_system_id: str | None = None  # absent: promote the team's system into the COP
    also_link: list[str] = []  # other teams' systems for the same machine, linked in one go


class ReleaseIn(BaseModel):
    """A release: its layers, TLP, and who receives it."""

    title: str | None = None
    note: str = ""
    tlp: str = "AMBER"
    layers: list[str] = ["baseline"]
    workspace_ids: list[str] = []
    management_only: bool = False


class ImportIn(BaseModel):
    """What to import from a release: all of it, or chosen COP systems, subnets, or zones."""

    all: bool = False
    cop_system_ids: list[str] = []
    subnets: list[str] = []
    zones: list[str] = []
    overwrite_local: list[str] = []
    mark_only: bool = False  # record the release as imported without changing any system


def _intel(p: Principal) -> None:
    require(p.is_intel, "The Intel cell curates the COP")


def _builder(p: Principal) -> None:
    require(p.is_intel or p.is_admin, "The Intel cell or an admin builds the COP")


def _reader(p: Principal) -> None:
    require(p.is_intel or p.is_management, "Only the Intel cell and Management can do this")


def _get_cop_system(db: Session, p: Principal, cid: str) -> CopSystem:
    s = db.get(CopSystem, cid)
    if not s or s.org_id != p.org_id:
        raise not_found("The COP system was not found")
    return s


# ---- Intel and Management: the COP itself -------------------------------------------------


@router.get("/cop/map")
def cop_map(
    *,
    actor_id: str | None = None,
    layers: str = "baseline,red_infra,actor_ttps",
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> CopMapOut:
    """The live COP: every COP system, and accepted TTP lines from all teams (no team named),
    filterable by actor. Intel and Management only."""
    require(p.is_intel or p.is_management, "The COP map is for the Intel cell and Management")
    want = tuple(x for x in layers.split(",") if x)
    max_tlp_ok = None if p.is_intel else tlp_allowed(p)
    return picture.live_map(db, org_of(db, p), want, max_tlp_ok=max_tlp_ok, actor_id=actor_id)


@router.get("/cop/systems")
def cop_systems(*, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[CopSystemOut]:
    """Every live COP system by name, with its identifiers and the team systems linked to it.
    Intel only."""
    _intel(p)
    return curation.cop_systems(db, p.org_id)


@router.post("/cop/systems", status_code=201)
def create_cop_system(
    *, body: CopSystemIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> IdOut:
    """Add a COP system by hand, named by `label` or its first identifier. Intel or an admin."""
    _builder(p)
    s = curation.add_cop_system(db, p, body.model_dump(exclude_unset=True))
    db.commit()
    return {"id": s.id}


@router.patch("/cop/systems/{cop_id}")
def patch_cop_system(
    cop_id: str, *, body: CopSystemIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Edit a COP system, add identifiers, or retire it. Intel only."""
    _intel(p)
    s = _get_cop_system(db, p, cop_id)
    curation.edit_cop_system(db, s, body.model_dump(exclude_unset=True))
    publish(db, "intel", "cop")
    db.commit()
    return {"ok": True}


@router.post("/cop/build", status_code=201)
def build_cop(
    *, file: UploadFile = File(...), p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> BuildOut:
    """COP v0 from a CMDB CSV (applied now) or a diagram (read by the map agent, reviewed, then
    accepted through /environment/uploads/{id}/proposal/accept)."""
    _builder(p)
    u = save_upload(db, p, file, target=UploadTarget.COP)
    if u.kind == UploadKind.ASSET_LIST:
        proposal = read_asset_list(u)
        result = apply_cop_proposal(db, p, proposal)
        mark_accepted(u, proposal, result)
        db.commit()
        return {"upload": upload_out(u), **result}
    start_build(db, p, u)
    db.commit()
    return {"upload": upload_out(u)}


@router.get("/cop/link-candidates")
def link_candidates(
    *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[LinkCandidate | PromoteCandidate]:
    """Team systems that share an identifier with a COP system, and discoveries named the same
    way in more than one workspace (to promote). Intel only."""
    _intel(p)
    return curation.link_candidates(db, p.org_id)


@router.post("/cop/links")
def link_system(
    *, body: CopLinkIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> LinkOut:
    """Intel links a team's system to a COP system, or promotes it into a new one. Teams never
    see each other's systems through this."""
    _intel(p)
    s = get_system(db, p, body.system_id)
    if body.cop_system_id:
        cop = _get_cop_system(db, p, body.cop_system_id)
        curation.link(db, p, s, cop)
    else:
        cop = curation.promote(db, p, s)
    for other in body.also_link:
        curation.link(db, p, get_system(db, p, other), cop)
    publish(db, "intel", "cop")
    db.commit()
    return {
        "cop_system_id": cop.id,
        "system_id": canonical(db, s).id,
        "linked": [canonical(db, get_system(db, p, o)).id for o in body.also_link],
    }


@router.delete("/cop/links/{system_id}")
def unlink_system(system_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> OkOut:
    """Unlink a team's system from the COP. Intel only."""
    _intel(p)
    curation.unlink(db, p, get_system(db, p, system_id))
    db.commit()
    return {"ok": True}


# ---- releases -----------------------------------------------------------------------------


@router.post("/intel/cop/releases", status_code=201)
def publish_release(
    *, body: ReleaseIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CopReleaseOut:
    """Release chosen layers to chosen workspaces, or to Management only. The Intel lead only."""
    _intel(p)
    r = releases.release(db, p, org_of(db, p), body.model_dump())
    db.commit()
    return releases.ser_release(r)


def _deliveries(db: Session, p: Principal, rows: Sequence[CopRelease]) -> dict[str, ReleaseExtras]:
    """Intel sees which teams each release went to and whether they imported it; by release id."""
    if not p.is_intel:
        return {}
    sent = releases.deliveries(db, [r.id for r in rows], curation.workspace_names(db, p.org_id))
    return {i: {"delivered_to": d} for i, d in sent.items()}


@router.get("/cop/releases")
def list_releases(*, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[CopReleaseOut]:
    """Every release, newest first (Management: within its clearance). Intel and Management only."""
    _reader(p)
    rows = releases.visible_releases(db, p)
    extras = _deliveries(db, p, rows)
    return [releases.ser_release(r, extras.get(r.id)) for r in rows]


@router.get("/cop/releases/{release_id}")
def get_release(
    release_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CopReleaseOut:
    """A release with its snapshot. Intel and Management (within its clearance) only."""
    _reader(p)
    r = db.get(CopRelease, release_id)
    if not r or r.org_id != p.org_id or (not p.is_intel and not p.cleared_for(r.tlp)):
        raise not_found("The release was not found")
    return releases.ser_release(
        r, {"snapshot": served_map_document(r.snapshot_json), **_deliveries(db, p, [r]).get(r.id, {})}
    )


# ---- a team's side ------------------------------------------------------------------------


def _team_release(db: Session, p: Principal, ws_id: str, release_id: str) -> CopRelease:
    """A release delivered to the workspace, within the caller's clearance (404 otherwise)."""
    ws = get_workspace(db, p, ws_id, AccessMode.READ, scope=ApiScope.SYSTEMS_READ)
    r = db.get(CopRelease, release_id)
    if not r or r.org_id != p.org_id or not reads_marking(p, r.tlp) or not db.get(CopReleaseWorkspace, (r.id, ws.id)):
        raise not_found("The release was not found")
    return r


@router.get("/workspaces/{ws_id}/cop/releases")
def team_releases(
    ws_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[CopReleaseOut]:
    """Releases delivered to this workspace within the reader's clearance, newest first, with what
    an import would change. Service accounts need systems:read."""
    ws = get_workspace(db, p, ws_id, AccessMode.READ, scope=ApiScope.SYSTEMS_READ)
    out: list[CopReleaseOut] = []
    for i, (r, rw) in enumerate(releases.team_deliveries(db, p, ws.id)):
        d = imports.diff(db, ws.id, r) if i == 0 else None
        extras: ReleaseExtras = {
            "delivered_at": iso(rw.delivered_at),
            "imported_at": iso(rw.imported_at),
            "pending": d["counts"] if d else None,
        }
        out.append(releases.ser_release(r, extras))
    return out


@router.get("/workspaces/{ws_id}/cop/releases/{release_id}/diff")
def team_diff(
    ws_id: str, release_id: str, *, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> ReleaseDiff:
    """What importing the release would change: new, changed (local edits flagged), or the same."""
    r = _team_release(db, p, ws_id, release_id)
    return imports.diff(db, ws_id, r)


@router.post("/workspaces/{ws_id}/cop/releases/{release_id}/import")
def team_import(
    ws_id: str,
    release_id: str,
    *,
    body: ImportIn,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> ImportResult:
    """The team (or the Intel cell on its behalf) imports all or part of a release."""
    get_workspace(db, p, ws_id, AccessMode.READ if p.is_intel else AccessMode.MEMBER)
    r = _team_release(db, p, ws_id, release_id)
    out = imports.import_release(db, p, ws_id, r, data=body.model_dump())
    db.commit()
    return out


@router.get("/workspaces/{ws_id}/cop/lookup")
def team_lookup(
    ws_id: str, *, value: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[LookupHit]:
    """ "Import from COP": the systems a delivered release knows by this name or address."""
    ws = get_workspace(db, p, ws_id, AccessMode.READ, scope=ApiScope.SYSTEMS_READ)
    return releases.lookup(db, p, ws.id, value)
