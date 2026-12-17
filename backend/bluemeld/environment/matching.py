"""Which identifiers a value names a system by (SPEC 4.5): a URL by its host part, a host name and a
domain by each other, a machine's FQDN also by its short name, and a range of addresses by none.

`systems.find_system` looks one value's candidates up, and `known_systems.known_system_names` many values'
at once; `short_names` matches the other way, a short name to the system an internal FQDN names.
"""

from __future__ import annotations

import ipaddress
from collections.abc import Sequence
from typing import Final

from ..observables import ipaddrs
from ..observables import taxonomy as tx
from ..observables import urls
from ..observables.taxonomy import LABEL_SEP
from .models import IdentifierType

# The identifier types a machine name is written as; each matches the other.
NAME_TYPES: Final = (IdentifierType.HOST, IdentifierType.DOMAIN)
URL_TYPE: Final = "url"  # a URL names the system its host part names


def endpoint_name(type_: str, value: str) -> tuple[str, str]:
    """URLs resolve by their host part."""
    if type_ != URL_TYPE:
        return type_, value
    host = urls.url_host(tx.clean_selection(value))
    try:
        ipaddress.ip_address(host)
    except ValueError:
        return IdentifierType.DOMAIN, host
    return IdentifierType.IP, host


def name_variants(type_: str, value: str, internal_domains: Sequence[str] = ()) -> list[tuple[str, str]]:
    """The (type, value) pairs a host name or domain matches: either type, and, for a machine's
    FQDN, its short name (`web01.corp.local` ~ `WEB01`). A public domain's first label is no
    machine of ours (`vpn.evil.example` is not `VPN`): only a host name, or a domain under an
    internal TLD or one of the organization's `internal_domains`, matches a short name."""
    v = value.strip().rstrip(LABEL_SEP)
    out: list[tuple[str, str]] = [
        (IdentifierType.HOST, tx.normalize(IdentifierType.HOST, v)),
        (IdentifierType.DOMAIN, tx.normalize(IdentifierType.DOMAIN, v)),
    ]
    if LABEL_SEP in v and (type_ == IdentifierType.HOST or tx.is_internal_name(v, internal_domains)):
        out.append((IdentifierType.HOST, tx.normalize(IdentifierType.HOST, v.split(LABEL_SEP)[0])))
    return out


def names_a_range(type_: str, value: str) -> bool:
    """An `ip` value with a prefix length (`10.4.0.0/24`): it names a subnet, never a system."""
    if type_ != IdentifierType.IP:
        return False
    return isinstance(ipaddrs.read_ip(tx.refang(value.strip())), (ipaddress.IPv4Network, ipaddress.IPv6Network))


def system_names(type_: str, value: str, internal_domains: Sequence[str] = ()) -> list[tuple[str, str]]:
    """The identifiers, as (type, stored value) pairs, that a value names a system by: a URL by its
    host part, a host name or domain by `name_variants`, anything else as it is stored; none for a
    value that names no system (a type that identifies none, or a range of addresses)."""
    t, v = endpoint_name(type_, value)
    if not tx.identifies_system(t) or names_a_range(t, v):
        return []
    return name_variants(t, v, internal_domains) if t in NAME_TYPES else [(t, tx.normalize(t, v))]
