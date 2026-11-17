"""Systems: canonical ids after merges, identifiers, resolution from observables, banding, device
types, and shared hosts.

A merge is an alias pointer (`merged_into_id`); references are never rewritten, so undo is
clearing the pointer. Everything that reads systems goes through `canonical_map`. Merging and
splitting live in `merges.py`, which identifiers a value names a system by in `matching.py`, and the
map every map and replay is drawn from in `map_context.py`.
"""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass
from typing import Final, overload

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and these shapes are
# returned by routes (environment/routes).
from typing_extensions import TypedDict

from ..core.locks import lock
from ..core.principal import Principal
from ..observables import service as obs_service
from ..observables import taxonomy as tx
from ..observables.internal_names import workspace_internal_domains
from ..observables.models import Observable
from .mapping import classify
from .matching import NAME_TYPES, endpoint_name, names_a_range, system_names
from .models import DEVICE_TYPES, Band, EnvSubnet, IdentifierType, System, SystemIdentifier, SystemKind, SystemSource
from .short_names import internal_fqdn_system_id

# Systems an inventory knows (staff, a CMDB, a diagram, the COP): blue unless a subnet says otherwise.
INVENTORY_SOURCES: Final = (SystemSource.STAFF, SystemSource.CMDB, SystemSource.MAP_AGENT, SystemSource.COP)
IDENTIFIER_ORDER: Final = tuple(IdentifierType)
MAX_LISTED_SYSTEMS: Final = 2000  # the most systems one list or search returns
RANGE_IS_NOT_A_SYSTEM: Final = "A range of addresses is a subnet, not a system: pick the systems in it instead"


class SystemCounts(TypedDict):
    """How many (canonical) systems a workspace has."""

    systems: int


class SystemConflict(HTTPException):
    """Adding an identifier that already names another system: the UI offers the merge."""

    def __init__(self, other: System, value: str, observable_id: str | None = None):
        super().__init__(
            409,
            {
                "message": f"{value} already identifies {other.label}",
                "system": {"id": other.id, "label": other.label},
                "value": value,
                "observable_id": observable_id,
                "offer": "merge",
            },
        )


# ---- canonical ids ------------------------------------------------------------------------


def canonical_map(db: Session, ws_id: str) -> dict[str, str]:
    """Every system id in the workspace -> the id of the system it is (after merges)."""
    ptr = dict(db.execute(select(System.id, System.merged_into_id).where(System.workspace_id == ws_id)).tuples().all())
    out: dict[str, str] = {}
    for sid in ptr:
        cur = sid
        seen: set[str] = set()
        while (nxt := ptr.get(cur)) and cur not in seen:
            seen.add(cur)
            cur = nxt
        out[sid] = cur
    return out


@overload
def canonical(db: Session, s: System) -> System: ...


@overload
def canonical(db: Session, s: System | None) -> System | None: ...


def canonical(db: Session, s: System | None) -> System | None:
    """The system `s` was merged into (following the chain), or `s` itself."""
    seen: set[str] = set()
    while s is not None and s.merged_into_id and s.id not in seen:
        seen.add(s.id)
        nxt = db.get(System, s.merged_into_id)
        if nxt is None:
            break
        s = nxt
    return s


def canonical_id(db: Session, system_id: str | None) -> str | None:
    """The id of the system `system_id` is after merges, or None when there is no such system."""
    if not system_id:
        return None
    s = canonical(db, db.get(System, system_id))
    return s.id if s else None


def get_in_workspace(db: Session, ws_id: str, system_id: str) -> System:
    """A system of this workspace, for ids that arrive in a request body.

    Raises:
        HTTPException: 422 when there is no such system in the workspace.
    """
    s = db.get(System, system_id)
    if not s or s.workspace_id != ws_id:
        raise HTTPException(422, "That system is not in this workspace")
    return s


# ---- identifiers --------------------------------------------------------------------------


def _identifier_rank(o: Observable) -> tuple[int, str]:
    rank = IDENTIFIER_ORDER.index(o.type) if o.type in IDENTIFIER_ORDER else len(IDENTIFIER_ORDER)
    return rank, o.value


def identifiers(db: Session, system_ids: list[str]) -> dict[str, list[Observable]]:
    """Each system's own identifiers (not its aliases'), host names first, then IPs, domains, MACs."""
    out: dict[str, list[Observable]] = defaultdict(list)
    if not system_ids:
        return out
    # The link's system id alone, not the link row: a long list (1,000 systems) loads half the objects.
    for system_id, o in db.execute(
        select(SystemIdentifier.system_id, Observable)
        .join(Observable, Observable.id == SystemIdentifier.observable_id)
        .where(SystemIdentifier.system_id.in_(system_ids))
    ).all():
        out[system_id].append(o)
    for v in out.values():
        v.sort(key=_identifier_rank)
    return out


def identifiers_with_aliases(db: Session, s: System) -> list[Observable]:
    """A system's own identifiers plus those of every system merged into it."""
    return members_of(db, s).identifiers


def find_system(db: Session, ws_id: str, type_: str, value: str) -> System | None:
    """The (canonical) system an observable names in this workspace, if any. Host names and
    domains match each other, and a machine's FQDN matches its short name (`matching.system_names`)."""
    # Only a name reads the organization's internal domains: an address costs no extra query.
    internal = workspace_internal_domains(db, ws_id) if endpoint_name(type_, value)[0] in NAME_TYPES else ()
    for t, v in system_names(type_, value, internal):
        row = db.scalar(
            select(SystemIdentifier.system_id)
            .join(Observable, Observable.id == SystemIdentifier.observable_id)
            .where(Observable.workspace_id == ws_id, Observable.type == t, Observable.value == v)
        )
        if row:
            return canonical(db, db.get(System, row))
    return None


@dataclass(frozen=True)
class Members:
    """What a canonical system is made of: its own and its aliases' identifiers, and whether a
    system merged into it was blue (SPEC 4.5: the survivor then becomes blue)."""

    identifiers: list[Observable]
    blue_alias: bool


def members_of(db: Session, s: System) -> Members:
    """`s`'s identifiers with its aliases', and whether one of its aliases was blue."""
    aliases = sorted(sid for sid, c in canonical_map(db, s.workspace_id).items() if c == s.id and sid != s.id)
    blue = (
        bool(aliases)
        and db.scalar(select(System.id).where(System.id.in_(aliases), System.band == Band.BLUE).limit(1)) is not None
    )
    idmap = identifiers(db, [s.id, *aliases])
    return Members([o for sid in (s.id, *aliases) for o in idmap.get(sid, [])], blue)


def classify_system(db: Session, s: System, members: Members | None = None) -> None:
    """Fill in `s`'s subnet from its addresses and, unless a person locked its band, re-band it. A
    system in a subnet takes the subnet's band, whether an address or a person put it there; a
    system without identifiers is named by its label, and one a blue system was merged into is
    blue.

    Args:
        db: The request's session.
        s: The system; changed in place.
        members: Its identifiers and aliases when the caller has them; by default read here.
    """
    members = members if members is not None else members_of(db, s)
    ips = [o.value for o in members.identifiers if o.type == IdentifierType.IP]
    c = classify(db, s.workspace_id, ips=ips, names=_band_names(s, members), inventory=s.source in INVENTORY_SOURCES)
    s.subnet_id = c["subnet_id"] or s.subnet_id
    if not s.band_locked:
        s.band = Band.BLUE if members.blue_alias else _subnet_band(db, s.subnet_id) or c["band"]


def _subnet_band(db: Session, subnet_id: str | None) -> str | None:
    """The band of the subnet a system is in; None when it is in none."""
    subnet = db.get(EnvSubnet, subnet_id) if subnet_id else None
    return subnet.band if subnet else None


def _band_names(s: System, members: Members) -> list[str]:
    """The host names `s` is banded by: its own and its aliases', or its label when it has no
    identifiers at all."""
    names = [o.value for o in members.identifiers if o.type == IdentifierType.HOST]
    return names or ([] if members.identifiers else [s.label])


def reclassify_workspace(db: Session, ws_id: str) -> None:
    """Re-band every canonical system of the workspace, after its subnets or inventory changed."""
    rows = db.scalars(select(System).where(System.workspace_id == ws_id)).all()
    cmap = canonical_map(db, ws_id)
    idmap = identifiers(db, [s.id for s in rows])
    by_canonical: dict[str, list[System]] = defaultdict(list)
    for s in rows:
        by_canonical[cmap.get(s.id, s.id)].append(s)
    for s in rows:
        if s.merged_into_id is None:
            aliases = [a for a in by_canonical[s.id] if a.id != s.id]
            own = idmap.get(s.id, []) + [o for a in aliases for o in idmap.get(a.id, [])]
            classify_system(db, s, Members(own, any(a.band == Band.BLUE for a in aliases)))


# ---- device types -------------------------------------------------------------------------

_DEVICE_WORDS = {
    "desktop": "workstation",
    "pc": "workstation",
    "endpoint": "workstation",
    "wks": "workstation",
    "notebook": "laptop",
    "phone": "mobile",
    "smartphone": "mobile",
    "tablet": "mobile",
    "cctv": "camera",
    "ot": "iot",
    "plc": "iot",
    "hmi": "iot",
    "scada": "iot",
    "dc": "domain_controller",
    "ad": "domain_controller",
    "db": "database",
    "sql": "database",
    "mail": "mail_server",
    "exchange": "mail_server",
    "smtp": "mail_server",
    "web": "web_server",
    "file": "file_server",
    "fileserver": "file_server",
    "nas": "storage",
    "san": "storage",
    "backup": "storage",
    "esx": "hypervisor",
    "esxi": "hypervisor",
    "vm": "virtual_machine",
    "virtual": "virtual_machine",
    "app": "application",
    "service": "application",
    "fw": "firewall",
    "ngfw": "firewall",
    "utm": "firewall",
    "rtr": "router",
    "gateway": "router",
    "sw": "switch",
    "ap": "access_point",
    "wap": "access_point",
    "wireless": "access_point",
    "wifi": "access_point",
    "wlan": "access_point",
    "concentrator": "vpn",
    "lb": "load_balancer",
    "ids": "sensor",
    "ips": "sensor",
    "saas": "cloud",
    "c&c": "c2",
}
# Device types whose name is two words, matched as a whole phrase.
_DEVICE_PHRASES = frozenset(
    {
        "domain controller",
        "access point",
        "load balancer",
        "virtual machine",
        "mail server",
        "web server",
        "file server",
    }
)


def device_type_of(value: str | None) -> str:
    """A device type from free text ("Cisco ASA firewall", "Domain Controller", "wap"); "" when
    nothing matches, so the map infers one."""
    s = (value or "").strip().lower()
    if not s:
        return ""
    key = re.sub(r"[\s\-/]+", "_", s)
    if key in DEVICE_TYPES:
        return key
    if s in _DEVICE_PHRASES:
        return s.replace(" ", "_")
    for w in re.split(r"[^a-z0-9&]+", s):
        if w in DEVICE_TYPES:
            return w
        if w in _DEVICE_WORDS:
            return _DEVICE_WORDS[w]
    return ""


# ---- creating systems and attaching identifiers -------------------------------------------


def _creator(p: Principal | None) -> str | None:
    return p.id if p and p.is_user else None


def create_system(
    db: Session,
    ws_id: str,
    label: str,
    *,
    source: str = SystemSource.DISCOVERY,
    p: Principal | None = None,
    **fields: object,
) -> System:
    """Add a system (flushed, so it has an id). `fields` sets other columns; None values are skipped."""
    s = System(workspace_id=ws_id, label=(label or "system")[:300], source=source, created_by=_creator(p))
    for k, v in fields.items():
        if v is not None and hasattr(s, k):
            setattr(s, k, v)
    db.add(s)
    db.flush()
    return s


def attach(db: Session, s: System, o: Observable, p: Principal | None = None) -> None:
    """Make `o` an identifier of `s`, refusing (409) when it already names another system."""
    si = db.get(SystemIdentifier, o.id)
    if si:
        owner = canonical(db, db.get(System, si.system_id))
        if owner and owner.id != canonical(db, s).id:
            raise SystemConflict(owner, o.value, o.id)
        return
    db.add(SystemIdentifier(observable_id=o.id, system_id=s.id, workspace_id=s.workspace_id, added_by=_creator(p)))
    db.flush()


def add_identifier(db: Session, s: System, type_: str, value: str, *, p: Principal | None = None) -> Observable:
    """Name `s` by an observable (created if new), then re-band it.

    Raises:
        HTTPException: 422 when the type does not name systems.
        SystemConflict: 409 when the observable already names another system.
    """
    type_, value = endpoint_name(type_, value)
    if not tx.identifies_system(type_):
        raise HTTPException(422, "Systems are identified by IP addresses, host names, domains, or MAC addresses")
    if names_a_range(type_, value):
        raise HTTPException(422, RANGE_IS_NOT_A_SYSTEM)
    o = obs_service.get_or_create(db, s.workspace_id, type_, value, created_by=_creator(p))
    attach(db, s, o, p)
    classify_system(db, canonical(db, s))
    return o


def remove_identifier(db: Session, s: System, observable_id: str) -> None:
    """Stop an observable naming `s` (or one of its aliases).

    Raises:
        HTTPException: 422 when it is not an identifier of this system.
    """
    si = db.get(SystemIdentifier, observable_id)
    if not si or canonical_id(db, si.system_id) != canonical(db, s).id:
        raise HTTPException(422, "That identifier does not belong to this system")
    db.delete(si)


def resolve_system(
    db: Session,
    ws_id: str,
    type_: str,
    value: str,
    *,
    source: str = SystemSource.DISCOVERY,
    p: Principal | None = None,
) -> System:
    """The system an observable names, discovered on first sight (new external addresses land
    in grey, machine names in blue). A short name no system has is first looked for as the start of
    one internal FQDN (`FS-PORT-03` for `fs-port-03.halcyon.test`), so a log's short name doesn't
    duplicate the machine an inventory named in full.

    Raises:
        HTTPException: 422 when the type does not name systems.
    """
    t, v = endpoint_name(type_, value)
    if not tx.identifies_system(t):
        raise HTTPException(422, "The source and target must each be a system, or an ip, host, domain or url")
    if names_a_range(t, v):
        raise HTTPException(422, RANGE_IS_NOT_A_SYSTEM)
    found = find_system(db, ws_id, t, v)
    if found is None and (fqdn_id := internal_fqdn_system_id(db, ws_id, t, v)):
        found = canonical(db, db.get(System, fqdn_id))
    if found:
        return found
    o = obs_service.get_or_create(db, ws_id, t, v, created_by=_creator(p))
    # Two requests discovering the value at the same instant: the second waits, then finds the
    # system the first made, instead of making a second one for the same identifier.
    lock(db, o)
    found = find_system(db, ws_id, t, v)
    if found:
        return found
    kind = SystemKind.HOST if t == IdentifierType.HOST else SystemKind.UNKNOWN
    s = create_system(db, ws_id, o.value, source=source, p=p, kind=kind)
    attach(db, s, o, p)
    classify_system(db, s, Members([o], blue_alias=False))
    if s.band == Band.BLUE and s.kind == SystemKind.UNKNOWN:
        s.kind = SystemKind.HOST
    return s


def set_runs_on(db: Session, s: System, host_id: str | None) -> None:
    """Make `s` a guest of another system (a VM on its hypervisor), or clear that with None. A
    host that runs on its guests is refused (422); a guest that was a plain host becomes a VM."""
    if not host_id:
        s.runs_on_id = None
        return
    host = canonical(db, get_in_workspace(db, s.workspace_id, host_id))
    me = canonical(db, s)
    cur: System | None = host
    seen: set[str] = set()
    while cur is not None and cur.id not in seen:
        if cur.id == me.id:
            raise HTTPException(422, "That would make a system run on itself")
        seen.add(cur.id)
        cur = canonical(db, db.get(System, cur.runs_on_id)) if cur.runs_on_id else None
    s.runs_on_id = host.id
    if s.kind == SystemKind.HOST:
        s.kind = SystemKind.VM


def system_counts(db: Session, ws_id: str) -> SystemCounts:
    """How many canonical systems the workspace has."""
    return {
        "systems": db.scalar(
            select(func.count())
            .select_from(System)
            .where(System.workspace_id == ws_id, System.merged_into_id.is_(None))
        )
        or 0
    }
