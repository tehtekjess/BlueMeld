"""IP observables: the forms an `ip` value takes, and the form it is stored in.

An `ip` value is an IPv4 address (a dotted quad), an IPv6 address in hex groups (full or compressed),
or either with a prefix length (a CIDR range; host bits are allowed and dropped). `validation.is_ip`
refuses anything else, and `taxonomy.normalize` writes a value in its stored form with `ip_text`.
`frontend/src/shared/observables/normalize.ts` applies the same rules; the parity corpus
(`parity_vectors.json`) checks that the two agree. `is_external` gives the taxonomy's IOC hint.
"""

from __future__ import annotations

import ipaddress
from collections.abc import Sequence
from typing import Final

from ..environment.mapping import is_internal

CIDR_SEP: Final = "/"
ZONE_SEP: Final = "%"  # an IPv6 zone ID: fe80::1%eth0
DOTTED_SEP: Final = "."  # IPv4 inside IPv6: ::ffff:10.0.0.1
IPV6_GROUPS: Final = 8
IPV6_GROUP_BITS: Final = 16
IPV6_GROUP_MASK: Final = (1 << IPV6_GROUP_BITS) - 1
# "::" stands for a run of at least two zero groups, never for one (RFC 5952).
MIN_ZERO_RUN: Final = 2
ZERO_GROUP: Final = "0"
# Enough digits for any prefix length (128), once leading zeros are dropped. A longer prefix is
# never read as a number: Python refuses to convert more than 4,300 digits.
MAX_PREFIX_DIGITS: Final = 3

IpAddress = ipaddress.IPv4Address | ipaddress.IPv6Address
IpValue = IpAddress | ipaddress.IPv4Network | ipaddress.IPv6Network


def _address(text: str) -> IpAddress | None:
    """`text` as an IPv4 address, or an IPv6 address written in hex groups; None otherwise."""
    try:
        addr = ipaddress.ip_address(text)
    except ValueError:
        return None
    if isinstance(addr, ipaddress.IPv6Address) and (ZONE_SEP in text or DOTTED_SEP in text):
        return None
    return addr


def _prefix_length(prefix: str, max_prefixlen: int) -> int | None:
    """A prefix length written in ASCII digits (leading zeros allowed), if the address has that
    many bits; None otherwise."""
    digits = prefix.lstrip("0")
    if not (prefix.isascii() and prefix.isdigit()) or len(digits) > MAX_PREFIX_DIGITS:
        return None
    length = int(digits or "0")
    return length if length <= max_prefixlen else None


def read_ip(value: str) -> IpValue | None:
    """`value` as an IP observable: an address, or a range for a value with a prefix length;
    None when it is neither.

    Not an IP: an octet over 255 or with a leading zero, a prefix longer than the address, a zone
    ID (`%eth0`), IPv4 inside IPv6 (`::ffff:10.0.0.1`), or a netmask (`/255.255.255.0`).
    """
    text, sep, prefix = value.partition(CIDR_SEP)
    addr = _address(text)
    if addr is None or not sep:
        return addr
    length = _prefix_length(prefix, addr.max_prefixlen)
    if length is None:
        return None
    if isinstance(addr, ipaddress.IPv6Address):
        return ipaddress.IPv6Network((addr, length), strict=False)
    return ipaddress.IPv4Network((addr, length), strict=False)


def _longest_zero_run(groups: Sequence[str]) -> tuple[int, int]:
    """Where the first longest run of "0" groups starts, and its length (0 when there is none)."""
    best_start, best_length, run_start = 0, 0, 0
    for i, group in enumerate(groups):
        if group != ZERO_GROUP:
            run_start = i + 1
        elif i + 1 - run_start > best_length:
            best_start, best_length = run_start, i + 1 - run_start
    return best_start, best_length


def _ipv6_text(addr: ipaddress.IPv6Address) -> str:
    """`addr` in hex groups, its longest run of zero groups written "::" (RFC 5952).

    Python writes the same, except that from 3.13 it writes an IPv4-mapped address with a dotted
    quad (`::ffff:192.0.2.1`), a form an `ip` value can't take.
    """
    n = int(addr)
    groups = [f"{(n >> (IPV6_GROUP_BITS * i)) & IPV6_GROUP_MASK:x}" for i in reversed(range(IPV6_GROUPS))]
    start, length = _longest_zero_run(groups)
    if length < MIN_ZERO_RUN:
        return ":".join(groups)
    return ":".join(groups[:start]) + "::" + ":".join(groups[start + length :])


def ip_text(ip: IpValue) -> str:
    """The stored form of an address or range: canonical, IPv6 in hex groups, a range as its
    network (`10.4.2.0/24`)."""
    if isinstance(ip, ipaddress.IPv6Network):
        return f"{_ipv6_text(ip.network_address)}{CIDR_SEP}{ip.prefixlen}"
    if isinstance(ip, ipaddress.IPv6Address):
        return _ipv6_text(ip)
    return str(ip)


def is_external(value: str) -> bool:
    """Whether an address, or a range's first address, is outside the organization's network
    (`environment.mapping.is_internal`); False when `value` is neither."""
    ip = read_ip(value)
    if ip is None:
        return False
    addr = ip.network_address if isinstance(ip, ipaddress.IPv4Network | ipaddress.IPv6Network) else ip
    return not is_internal(addr)
