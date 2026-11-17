"""Which values an observable type takes. `taxonomy.normalize` rewrites a value into its stored
form; this module refuses the values a type can't hold, before they are stored.

Only IPs are limited: an `ip` value is an address or a CIDR range, in the forms `ipaddrs.read_ip`
reads (the taxonomy's classifier and `frontend/src/shared/observables/normalize.ts` read the same).
The browser applies the same rule, so keep the two in step.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Final

from . import ipaddrs
from . import taxonomy as tx


def is_ip(value: str) -> bool:
    """Whether `value` is an IP observable: an IPv4 address (dotted quad), an IPv6 address in hex
    groups (full or compressed), or either with a prefix length (a CIDR range: `/24`, `/64`).

    Not: an octet over 255 or with a leading zero, a prefix longer than the address, a zone ID
    (`%eth0`), IPv4 inside IPv6 (`::ffff:10.0.0.1`), or a netmask (`/255.255.255.0`).
    """
    return ipaddrs.read_ip(value) is not None


# A type's `normalize` rule that also limits the values it takes, and what such a value is.
_VALIDATORS: Final[Mapping[str, tuple[Callable[[str], bool], str]]] = {
    "ip": (is_ip, "an IPv4 or IPv6 address, or a CIDR range"),
}


def invalid_value(type_key: str, value: str) -> str | None:
    """Why a value can't be of this type, as a message; None when it can. Other types than `ip`
    take any text.

    The value is checked as selected or typed, once cleaned (`taxonomy.clean_selection`) but
    before it is normalized, so the answer doesn't depend on how a Python version writes an
    address.
    """
    t = tx.type_def(type_key)
    validator = _VALIDATORS.get(t["normalize"]) if t else None
    v = tx.clean_selection(value)
    if validator is None or validator[0](v):
        return None
    return f"{v} is not {validator[1]}"
