"""The Intel cell curates the COP: adding and editing COP systems, listing them with the team
systems linked to each, finding link and promotion candidates, linking a team's system to a COP
system or promoting it into one, and keeping red and grey infrastructure from vetted IOCs."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from contextlib import suppress
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.locks import lock_and_reload
from ..core.models import Workspace
from ..core.principal import Principal
from ..db import utcnow
from ..environment import systems as sysx
from ..environment.models import BANDS, DEVICE_TYPES, Band, IdentifierType, System, SystemIdentifier, SystemKind
from ..observables import validation
from ..observables.models import IocState, Observable
from .identifiers import SYNCED_FIELDS, add_cop_identifier, cop_identifiers, find_cop
from .models import SYSTEM_LAYERS, CopIdentifier, CopSource, CopSystem, Layer
from .shapes import (
    CandidateSystem,
    CopNode,
    CopSystemOut,
    LinkCandidate,
    LinkedTeamSystem,
    LinkEntry,
    PromoteCandidate,
)

MAX_TEXT_CHARS: Final = 300
# Free-text fields Intel may edit on a COP system.
EDITABLE_TEXT_FIELDS: Final = ("label", "kind", "role", "owner", "criticality", "zone")
# A value named in this many workspaces is one machine to promote into the COP.
MIN_PROMOTE_WORKSPACES: Final = 2
MAX_CANDIDATES: Final = 300
RED_INFRA_TYPES: Final = (IdentifierType.IP, IdentifierType.DOMAIN)
RED_INFRA_ROLE: Final = "Adversary infrastructure (vetted IOC)"

# (system id, workspace id, label, band) of a team system that could be promoted.
PromoteHit = tuple[str, str, str, str]


def workspace_names(db: Session, org_id: str) -> dict[str, str]:
    """The organization's workspace names by id."""
    return {w.id: w.name for w in db.scalars(select(Workspace).where(Workspace.org_id == org_id)).all()}


def layer_of(band: str) -> str:
    """Blue machines are the baseline; red and grey ones are the adversary's infrastructure."""
    return Layer.BASELINE if band == Band.BLUE else Layer.RED_INFRA


def cop_node(s: CopSystem, idents: Iterable[CopIdentifier], runs_on_id: str | None) -> CopNode:
    """A COP system as the COP map, a release, and Intel's list show it."""
    return {
        "id": s.id,
        "label": s.label,
        "band": s.band,
        "kind": s.kind,
        "device_type": s.device_type,
        "subnet_id": s.cop_subnet_id,
        "role": s.role,
        "owner": s.owner,
        "criticality": s.criticality,
        "zone": s.zone,
        "layer": s.layer,
        "runs_on_id": runs_on_id,
        "identifiers": [{"type": i.type, "value": i.value} for i in idents],
    }


# ---- COP systems --------------------------------------------------------------------------


def _set_device_band_layer(s: CopSystem, data: Mapping[str, Any]) -> None:
    if data.get("device_type") is not None:
        if data["device_type"] and data["device_type"] not in DEVICE_TYPES:
            raise HTTPException(422, "That is not a device type BlueMeld knows; pick one from the list")
        s.device_type = data["device_type"]
    if data.get("band"):
        if data["band"] not in BANDS:
            raise HTTPException(422, "The band must be red, grey or blue")
        s.band = data["band"]
    if data.get("layer"):
        if data["layer"] not in SYSTEM_LAYERS:
            raise HTTPException(422, "The layer must be baseline or red_infra")
        s.layer = data["layer"]


def edit_cop_system(db: Session, s: CopSystem, data: Mapping[str, Any]) -> None:
    """Apply the fields a request sent (absent ones are untouched) and add its identifiers.

    Raises:
        HTTPException: 422 for an unknown device type, band, or layer; 409 for an identifier that
            names another COP system.
    """
    for k in EDITABLE_TEXT_FIELDS:
        if data.get(k) is not None:
            setattr(s, k, str(data[k])[:MAX_TEXT_CHARS])
    _set_device_band_layer(s, data)
    if data.get("retired") is not None:
        s.retired = bool(data["retired"])
    for i in data.get("identifiers", []):
        if i.get("type") and i.get("value"):
            add_cop_identifier(db, s, i["type"], i["value"])
    s.updated_at = utcnow()


def add_cop_system(db: Session, p: Principal, data: Mapping[str, Any]) -> CopSystem:
    """A COP system Intel or an admin adds by hand, named by `label` or its first identifier
    with a value (`data` as `CopSystemIn` dumps it).

    Raises:
        HTTPException: 422 with neither a name nor an identifier, or a bad field.
    """
    values = [i["value"] for i in data.get("identifiers", []) if i["type"] and i["value"]]
    label = data.get("label") or next(iter(values), "")
    if not label:
        raise HTTPException(422, "Name it or give an identifier")
    label = label[:MAX_TEXT_CHARS]
    s = CopSystem(org_id=p.org_id, label=label, source=CopSource.MANUAL)
    db.add(s)
    db.flush()
    edit_cop_system(db, s, data)
    return s


def _linked_team_systems(db: Session, ws_names: Mapping[str, str]) -> dict[str, list[LinkedTeamSystem]]:
    """The canonical team systems linked to each COP system."""
    links: dict[str, list[LinkedTeamSystem]] = {}
    for s in db.scalars(
        select(System)
        .where(
            System.workspace_id.in_(list(ws_names)), System.cop_system_id.is_not(None), System.merged_into_id.is_(None)
        )
        .order_by(System.label, System.id)
    ).all():
        if s.cop_system_id is None:  # never: the query keeps linked systems only
            continue
        links.setdefault(s.cop_system_id, []).append(
            {
                "system_id": s.id,
                "label": s.label,
                "workspace_id": s.workspace_id,
                "workspace_name": ws_names.get(s.workspace_id),
            }
        )
    return links


def cop_systems(db: Session, org_id: str) -> list[CopSystemOut]:
    """Every live COP system by name, with its identifiers and the team systems linked to it."""
    rows = db.scalars(
        select(CopSystem)
        .where(CopSystem.org_id == org_id, CopSystem.retired.is_(False))
        .order_by(CopSystem.label, CopSystem.id)
    ).all()
    idents = cop_identifiers(db, [s.id for s in rows])
    links = _linked_team_systems(db, workspace_names(db, org_id))
    return [
        {
            **cop_node(s, idents.get(s.id, []), s.runs_on_id),
            "source": s.source,
            "linked": links.get(s.id, []),
        }
        for s in rows
    ]


# ---- link and promotion candidates --------------------------------------------------------


def _candidate_system(s: System, ws_names: Mapping[str, str]) -> CandidateSystem:
    return {
        "id": s.id,
        "label": s.label,
        "workspace_id": s.workspace_id,
        "workspace_name": ws_names.get(s.workspace_id),
        "band": s.band,
    }


def _unlinked_identifiers(db: Session, ws_ids: Sequence[str]) -> Sequence[tuple[System, Observable]]:
    """Each identifier of each canonical team system not linked to the COP yet."""
    return (
        db.execute(
            select(System, Observable)
            .join(SystemIdentifier, SystemIdentifier.system_id == System.id)
            .join(Observable, Observable.id == SystemIdentifier.observable_id)
            .where(System.workspace_id.in_(ws_ids), System.merged_into_id.is_(None), System.cop_system_id.is_(None))
            .order_by(System.label, System.id, Observable.type, Observable.value)
        )
        .tuples()
        .all()
    )


def _link_candidates(db: Session, entries: Mapping[str, LinkEntry]) -> list[LinkCandidate | PromoteCandidate]:
    wanted = {v["cop_system_id"] for v in entries.values()}
    cops = {c.id: c for c in db.scalars(select(CopSystem).where(CopSystem.id.in_(wanted))).all()} if entries else {}
    return [
        {
            "kind": "link",
            **v,
            "cop_system": (
                {"id": v["cop_system_id"], "label": cops[v["cop_system_id"]].label}
                if v["cop_system_id"] in cops
                else None
            ),
        }
        for v in entries.values()
    ]


def _promote_candidates(
    hits_by_value: Mapping[tuple[str, str], set[PromoteHit]], ws_names: Mapping[str, str]
) -> list[PromoteCandidate]:
    out: list[PromoteCandidate] = []
    for (t, v), hits in sorted(hits_by_value.items(), key=lambda kv: kv[0]):
        if len({h[1] for h in hits}) < MIN_PROMOTE_WORKSPACES:
            continue
        out.append(
            {
                "kind": "promote",
                "value": v,
                "type": t,
                "systems": [
                    {
                        "id": h[0],
                        "workspace_id": h[1],
                        "workspace_name": ws_names.get(h[1]),
                        "label": h[2],
                        "band": h[3],
                    }
                    for h in sorted(hits, key=lambda h: (ws_names.get(h[1], ""), h[2], h[0]))
                ],
            }
        )
    return out


def link_candidates(db: Session, org_id: str, limit: int = MAX_CANDIDATES) -> list[LinkCandidate | PromoteCandidate]:
    """Team systems that are not linked yet but share an identifier with a COP system, and team
    discoveries named the same way in more than one workspace (promotion candidates)."""
    ws_names = workspace_names(db, org_id)
    cop_idx = {
        (i.type, i.value): i.cop_system_id
        for i in db.scalars(select(CopIdentifier).where(CopIdentifier.org_id == org_id)).all()
    }
    to_link: dict[str, LinkEntry] = {}
    to_promote: dict[tuple[str, str], set[PromoteHit]] = defaultdict(set)
    for s, o in _unlinked_identifiers(db, list(ws_names)):
        cid = cop_idx.get((o.type, o.value))
        if cid:
            entry = to_link.setdefault(
                s.id, {"system": _candidate_system(s, ws_names), "cop_system_id": cid, "matched": []}
            )
            entry["matched"].append(o.value)
        else:
            to_promote[(o.type, o.value)].add((s.id, s.workspace_id, s.label, s.band))
    out = _link_candidates(db, to_link)
    out += _promote_candidates(to_promote, ws_names)
    return out[:limit]


# ---- linking and promoting ----------------------------------------------------------------


def link(db: Session, p: Principal, s: System, cop: CopSystem) -> None:
    """Link a team's system (canonical) to a COP system; its identifiers name the COP system too.

    Raises:
        HTTPException: 422 for a retired COP system or one of another organization.
    """
    if cop.org_id != p.org_id or cop.retired:
        raise HTTPException(422, "That COP system is retired or is not in this organization")
    s = sysx.canonical(db, s)
    s.cop_system_id = cop.id
    s.cop_synced = {f: getattr(cop, f) for f in SYNCED_FIELDS}
    for o in sysx.identifiers_with_aliases(db, s):
        with suppress(HTTPException):  # already names another COP system: keep that one
            add_cop_identifier(db, cop, o.type, o.value)
    audit(db, p, "cop.linked", target_type="system", target_id=s.id, cop_system_id=cop.id)


def unlink(db: Session, p: Principal, s: System) -> System:
    """Unlink a team's system (canonical) from the COP; returns the canonical system."""
    s = sysx.canonical(db, s)
    s.cop_system_id = None
    s.cop_synced = {}
    audit(db, p, "cop.unlinked", target_type="system", target_id=s.id)
    return s


def promote(db: Session, p: Principal, s: System) -> CopSystem:
    """A team's discovery becomes a COP system (red and grey infrastructure land in that layer).
    Promoting a system that is linked already (a second click, or two at the same instant)
    answers with its COP system and makes no other."""
    s = sysx.canonical(db, s)
    lock_and_reload(db, s)  # a promote at the same instant waits, then finds the link
    if s.cop_system_id:
        linked = db.get(CopSystem, s.cop_system_id)
        assert linked is not None  # nosec B101  # COP systems are retired, never deleted
        return linked
    cop = CopSystem(
        org_id=p.org_id,
        label=s.label,
        kind=s.kind,
        device_type=s.device_type,
        band=s.band,
        role=s.role,
        owner=s.owner,
        criticality=s.criticality,
        layer=layer_of(s.band),
        source=CopSource.PROMOTED,
    )
    db.add(cop)
    db.flush()
    link(db, p, s, cop)
    return cop


def _red_infra_system(db: Session, org_id: str, o: Observable) -> CopSystem:
    cop = CopSystem(
        org_id=org_id,
        label=o.value,
        kind=SystemKind.UNKNOWN,
        band=Band.RED,
        layer=Layer.RED_INFRA,
        source=CopSource.IOC,
        role=RED_INFRA_ROLE,
    )
    db.add(cop)
    db.flush()
    add_cop_identifier(db, cop, o.type, o.value)
    return cop


def sync_red_infra(db: Session, org_id: str) -> int:
    """Red and grey infrastructure from vetted IOCs (ip and domain), without naming the team;
    returns how many COP systems it added."""
    ws_ids = list(db.scalars(select(Workspace.id).where(Workspace.org_id == org_id)).all())
    made = 0
    for o in db.scalars(
        select(Observable)
        .where(
            Observable.workspace_id.in_(ws_ids), Observable.ioc == IocState.YES, Observable.type.in_(RED_INFRA_TYPES)
        )
        .order_by(Observable.workspace_id, Observable.type, Observable.value)
    ).all():
        if validation.invalid_value(o.type, o.value) is not None:
            continue  # stored before IPs were validated: it can name no COP system
        cop = find_cop(db, org_id, o.type, o.value)
        if cop is None:
            cop = _red_infra_system(db, org_id, o)
            made += 1
        # the team system this IOC names is that machine: link it, so the team's accepted TTP
        # lines draw on the COP (the link is Intel's data; teams never see each other's systems).
        # Nothing of the COP's is applied to it yet: the team's import of a release brings it.
        s = sysx.find_system(db, o.workspace_id, o.type, o.value)
        if s is not None and not s.cop_system_id:
            s.cop_system_id = cop.id
            s.cop_synced = {}
    return made
