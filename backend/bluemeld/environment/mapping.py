"""Network map bands: a system's band from the workspace's subnets, and stored map documents (replays,
COP releases) as the API serves them. The layout itself is in `map_layout.py`."""

from __future__ import annotations

import ipaddress
from collections.abc import Iterable, Mapping, Sequence
from ipaddress import IPv4Address, IPv4Network, IPv6Address, IPv6Network
from typing import Any, TypeGuard

from sqlalchemy import select
from sqlalchemy.orm import Session
from typing_extensions import TypedDict

from .map_layout import World
from .map_world import default_world
from .models import BANDS, Band, EnvSubnet

IPAddress = IPv4Address | IPv6Address
IPNetwork = IPv4Network | IPv6Network


class Classification(TypedDict):
    """A system's band, and the subnet that decided it (if one did)."""

    band: str
    subnet_id: str | None


def is_blue_space(band: str) -> bool:
    """The `is_blue` flag a subnet's band replaced (0012_subnet_band), which subnet responses still
    carry, read-only, for integrations written before it: true only for blue space."""
    return band == Band.BLUE


def stored_subnet_band(subnet: Mapping[str, Any]) -> str:
    """The band of a subnet as a stored document (a COP release's snapshot, a version's or a brief's
    replay) holds it. One stored before subnets had a band has only `is_blue`: blue when it was set,
    else grey."""
    band = subnet.get("band")
    if isinstance(band, str) and band in BANDS:
        return band
    return Band.BLUE if subnet.get("is_blue", True) else Band.GREY


def served_map_document(doc: Mapping[str, Any] | None) -> dict[str, Any]:
    """A stored replay document or COP snapshot as the API serves it, whenever it was stored: every
    subnet with its `band` (`stored_subnet_band`) and its read-only `is_blue`, and every map in it
    (a level with `nodes`) with its `world` (`world_of`: the smallest, 1600×1000, for one stored
    before maps grew). Covers the top, `keyframes`, and each of `enclaves` (a per-team actor
    replay). No document serves as an empty one."""
    out = dict(doc or {})
    stored = out.get("subnets")
    if isinstance(stored, list):
        out["subnets"] = [_served_subnet(s) if isinstance(s, Mapping) else s for s in stored]
    if isinstance(out.get("nodes"), list):
        out["world"] = world_of(out)
    keyframes = out.get("keyframes")
    if isinstance(keyframes, Mapping):
        out["keyframes"] = served_map_document(keyframes)
    enclaves = out.get("enclaves")
    if isinstance(enclaves, list):
        out["enclaves"] = [served_map_document(e) if isinstance(e, Mapping) else e for e in enclaves]
    return out


def _is_world(value: object) -> TypeGuard[World]:
    if not isinstance(value, Mapping):
        return False
    size = (value.get("width"), value.get("height"))
    return all(isinstance(v, (int, float)) and v > 0 for v in size) and isinstance(value.get("bands"), list)


def world_of(doc: Mapping[str, Any]) -> World:
    """The world a stored map document (a replay's keyframes, a COP release's snapshot) is drawn in:
    its own, or the smallest for one stored before maps grew (or with a world that is not one)."""
    world = doc.get("world")
    return world if _is_world(world) else default_world()


def _served_subnet(subnet: Mapping[str, Any]) -> dict[str, Any]:
    band = stored_subnet_band(subnet)
    return {**subnet, "band": band, "is_blue": is_blue_space(band)}


# Internal address space. `ipaddress.is_private` also covers documentation and benchmarking
# ranges (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24, 198.18.0.0/15) that exercises use for
# adversary infrastructure, so it cannot decide the band on its own.
INTERNAL_NETS = [
    ipaddress.ip_network(n)
    for n in (
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "127.0.0.0/8",
        "169.254.0.0/16",
        "100.64.0.0/10",
        "fc00::/7",
        "fe80::/10",
        "::1/128",
    )
]


def is_internal(addr: IPAddress) -> bool:
    """Whether an address is in internal (RFC 1918, loopback, link-local, CGNAT, ULA) space."""
    return any(addr.version == n.version and addr in n for n in INTERNAL_NETS)


def parse_ip(value: str | None) -> IPAddress | None:
    """The address `value` spells, or None when it is empty or not an address."""
    if not value:
        return None
    try:
        return ipaddress.ip_address(value)
    except ValueError:
        return None


def subnets(db: Session, ws_id: str) -> list[tuple[EnvSubnet, IPNetwork]]:
    """The workspace's subnets with their parsed networks, most specific first; bad CIDRs are skipped."""
    out: list[tuple[EnvSubnet, IPNetwork]] = []
    for s in db.scalars(select(EnvSubnet).where(EnvSubnet.workspace_id == ws_id).order_by(EnvSubnet.id)).all():
        try:
            out.append((s, ipaddress.ip_network(s.cidr, strict=False)))
        except ValueError:
            continue
    out.sort(key=lambda t: t[1].prefixlen, reverse=True)  # most specific first
    return out


def _match_subnet(
    ips: Iterable[str], nets: Sequence[tuple[EnvSubnet, IPNetwork]]
) -> tuple[IPAddress | None, EnvSubnet | None]:
    """The most specific subnet holding any of the addresses, with that address (the first one
    in a tie); else the first address and no subnet."""
    addrs = [a for a in (parse_ip(ip) for ip in ips) if a is not None]
    # `nets` is most specific first, so the first subnet that holds any address is the most specific.
    for subnet, net in nets:
        held = next((a for a in addrs if a.version == net.version and a in net), None)
        if held is not None:
            return held, subnet
    return (addrs[0] if addrs else None), None


def _band(subnet: EnvSubnet | None, addr: IPAddress | None, *, has_names: bool, inventory: bool) -> str:
    if subnet is not None:
        return subnet.band
    if inventory:
        return Band.BLUE
    if addr is not None:
        return Band.BLUE if is_internal(addr) else Band.GREY
    # a machine name (bare or internal FQDN) is an internal machine
    return Band.BLUE if has_names else Band.GREY


def classify(
    db: Session,
    ws_id: str,
    *,
    ips: list[str] | None = None,
    names: list[str] | None = None,
    inventory: bool = False,
) -> Classification:
    """Band and subnet for a system from its identifiers and the workspace's subnets.
    Inventory systems (staff, CMDB, diagram, COP) are blue unless a subnet says otherwise."""
    nets = subnets(db, ws_id) if ips else []
    addr, subnet = _match_subnet(ips or [], nets)
    band = _band(subnet, addr, has_names=bool(names), inventory=inventory)
    return {"band": band, "subnet_id": subnet.id if subnet else None}
