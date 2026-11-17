"""How the environment API shows its rows: generic environment rows, systems (with their
identifiers, subnet, and merged aliases), and uploads."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from typing import Any, ClassVar, Final, Protocol

from sqlalchemy import FromClause, select
from sqlalchemy.orm import Session

from ..observables.models import Observable
from ..serialize import iso
from .listing import IdentifierRef, ListedSystem, identifier_refs
from .mapping import is_blue_space
from .models import EnvSubnet, EnvUpload, System
from .systems import canonical_map

# An upload's storage location and raw proposal stay on the server (the proposal has its own key).
UPLOAD_HIDDEN_COLUMNS: Final = frozenset({"storage_key", "proposal_json"})


class Tabled(Protocol):
    """A mapped row (`row_out` writes out its columns)."""

    __table__: ClassVar[FromClause]


def row_out(obj: Tabled) -> dict[str, Any]:
    """Every column of a row by name, with datetimes as ISO strings."""
    out: dict[str, Any] = {}
    for c in obj.__table__.columns:
        value = getattr(obj, c.name)
        out[c.name] = iso(value) if hasattr(value, "isoformat") else value
    return out


def env_row_out(obj: Tabled) -> dict[str, Any]:
    """A subnet, service, trust, or baseline as `row_out` writes it; a subnet also carries the
    read-only `is_blue` (`mapping.is_blue_space`)."""
    out = row_out(obj)
    if isinstance(obj, EnvSubnet):
        out["is_blue"] = is_blue_space(obj.band)
    return out


def ser_system(
    s: System | ListedSystem, idents: Sequence[Observable | IdentifierRef], subnet: EnvSubnet | None = None
) -> dict[str, Any]:
    """A system with its identifiers (its own and its aliases'); the system hub adds its own keys,
    so this is an open JSON object."""
    return {
        "id": s.id,
        "label": s.label,
        "kind": s.kind,
        "device_type": s.device_type,
        "band": s.band,
        "band_locked": s.band_locked,
        "role": s.role,
        "owner": s.owner,
        "criticality": s.criticality,
        "notes": s.notes,
        "subnet_id": s.subnet_id,
        "subnet": {"id": subnet.id, "cidr": subnet.cidr, "name": subnet.name} if subnet else None,
        "runs_on_id": s.runs_on_id,
        "merged_into_id": s.merged_into_id,
        "cop_system_id": s.cop_system_id,
        "source": s.source,
        "identifiers": [
            {"observable_id": o.id, "type": o.type, "subtype": o.subtype, "value": o.value, "ioc": o.ioc}
            for o in idents
        ],
        "first_seen": iso(s.first_seen),
    }


# A system as the API lists it: a row, or the listed columns of one (`search_systems`).
AnySystem = System | ListedSystem


def _subnets_of(db: Session, rows: Sequence[AnySystem]) -> dict[str, EnvSubnet]:
    wanted = {r.subnet_id for r in rows if r.subnet_id}
    return {s.id: s for s in db.scalars(select(EnvSubnet).where(EnvSubnet.id.in_(wanted))).all()}


def _merged_into_rows(db: Session, rows: Sequence[AnySystem]) -> dict[str, str]:
    """Each system merged into one of the rows, with that row's id: also one merged into a system
    that was merged into the row later (A into B, then B into C)."""
    row_ids = {r.id for r in rows}
    survivors: dict[str, str] = {}
    for ws_id in {r.workspace_id for r in rows}:
        survivors.update({sid: c for sid, c in canonical_map(db, ws_id).items() if c in row_ids and sid != c})
    return survivors


def _aliases_of(db: Session, rows: Sequence[AnySystem]) -> dict[str, list[System]]:
    """The systems merged into each row (`_merged_into_rows`), by survivor id, by label."""
    survivors = _merged_into_rows(db, rows)
    aliases: dict[str, list[System]] = defaultdict(list)
    if survivors:
        for a in db.scalars(select(System).where(System.id.in_(list(survivors))).order_by(System.label, System.id)):
            aliases[survivors[a.id]].append(a)
    return aliases


def systems_out(db: Session, rows: Sequence[AnySystem]) -> list[dict[str, Any]]:
    """Systems as the API lists them; identifiers of merged aliases show on the survivor."""
    if not rows:
        return []
    subnets = _subnets_of(db, rows)
    aliases = _aliases_of(db, rows)
    idmap = identifier_refs(db, [s.id for s in rows] + [a.id for v in aliases.values() for a in v])
    return [_system_out(s, aliases.get(s.id, []), idmap=idmap, subnets=subnets) for s in rows]


def _system_out(
    s: AnySystem,
    aliases: Sequence[System],
    *,
    idmap: Mapping[str, Sequence[IdentifierRef]],
    subnets: Mapping[str, EnvSubnet],
) -> dict[str, Any]:
    """One system with its aliases, their identifiers after its own."""
    idents = [o for sid in (s.id, *(a.id for a in aliases)) for o in idmap.get(sid, [])]
    d = ser_system(s, idents, subnets.get(s.subnet_id or ""))
    d["aliases"] = [{"id": a.id, "label": a.label} for a in aliases]
    return d


def upload_out(u: EnvUpload, *, full: bool = False) -> dict[str, Any]:
    """An upload and its proposal's summary; `full` adds the whole proposal (for review)."""
    d = {k: v for k, v in row_out(u).items() if k not in UPLOAD_HIDDEN_COLUMNS}
    d["proposal_summary"] = (u.proposal_json or {}).get("summary")
    if full:
        d["proposal"] = u.proposal_json
    return d
