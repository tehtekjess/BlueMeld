"""Map proposals: reading a CMDB or staff CSV into a proposal, and walking a proposal's subnets,
hosts, and links when it is applied to a workspace (`inventory.py`) or to the COP (`cop/build.py`).

A proposal comes from a CSV, the map agent, or the reviewer's edited copy of either. It is
untyped JSON: `{hosts: [{hostname, ip, role, subnet, owner, criticality, notes, runs_on, kind,
device_type}], subnets: [{cidr, name}], links: [{from, to}], summary, source}`.
"""

from __future__ import annotations

import csv
import io
import ipaddress
import re
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final, TypeVar

from fastapi import HTTPException

from .models import SYSTEM_KINDS
from .systems import device_type_of

T = TypeVar("T")

CSV_SOURCE: Final = "csv"
BYTE_ORDER_MARK: Final = "\ufeff"
# The header names an asset list may use for each field, as `header_key` reads a header (so "IP Address"
# is ip_address); the first one present wins.
COLUMN_NAMES: Final[Mapping[str, tuple[str, ...]]] = {
    "hostname": ("hostname", "host", "name", "computer", "device"),
    "ip": ("ip", "ip_address", "ipaddress", "address"),
    "role": ("role", "function", "type", "description"),
    "subnet": ("subnet", "cidr", "network", "vlan_cidr"),
    "owner": ("owner", "business_owner"),
    "criticality": ("criticality", "tier"),
    "notes": ("notes", "comment"),
    "runs_on": ("runs_on", "host_system", "hypervisor", "parent"),
    "kind": ("kind", "system_kind"),
    "device_type": ("device_type", "device_kind", "device_class", "asset_type", "asset_class", "equipment_type"),
}
# A `type` column names the device when another column already holds the role.
TYPE_COLUMN: Final = "type"
# What separates the words of a header name in words ("IP Address", "host-system").
HEADER_SEPARATORS: Final = re.compile(r"[\s-]+")


def text_of(row: Mapping[str, Any], key: str) -> str:
    """A proposal row's `key` when it is text; "" when it is missing or of another JSON type (a
    number, a list): an edited proposal is untyped JSON."""
    value = row.get(key)
    return value if isinstance(value, str) else ""


@dataclass(frozen=True)
class ProposedHost:
    """A host row of a proposal with its name and address trimmed; `row` is the row as sent."""

    hostname: str
    ip: str
    row: Mapping[str, Any]

    @property
    def keys(self) -> list[str]:
        """What links and `runs_on` may call this host: its lower-cased name, and its address."""
        return [k for k in (self.hostname.lower(), self.ip) if k]

    @property
    def kind(self) -> str:
        """The row's `SystemKind`; "" when it names none, or one BlueMeld does not know."""
        kind = self.text("kind")
        return kind if kind in SYSTEM_KINDS else ""

    def text(self, key: str) -> str:
        """The row's `key` as text (`text_of`)."""
        return text_of(self.row, key)


# ---- reading a CSV ------------------------------------------------------------------------


def header_key(name: str) -> str:
    """A header name as `COLUMN_NAMES` spells it: trimmed and lower-cased, with each run of spaces and
    dashes one underscore ("IP Address" and "ip-address" are both ip_address)."""
    return HEADER_SEPARATORS.sub("_", name.strip().lower())


def _columns(fieldnames: Sequence[str]) -> dict[str, str | None]:
    """The CSV header that holds each field, if any."""
    headers = {header_key(c): c for c in fieldnames}
    columns = {field: next((headers[n] for n in names if n in headers), None) for field, names in COLUMN_NAMES.items()}
    if columns["device_type"] is None and columns["role"] != headers.get(TYPE_COLUMN):
        columns["device_type"] = headers.get(TYPE_COLUMN)
    return columns


def _valid_ip(value: str) -> str:
    """`value` when it is an address, else ""."""
    if not value:
        return value
    try:
        ipaddress.ip_address(value)
    except ValueError:
        return ""
    return value


def _valid_cidr(value: str) -> str:
    """The network `value` spells, normalized, else ""."""
    if not value:
        return value
    try:
        return str(ipaddress.ip_network(value, strict=False))
    except ValueError:
        return ""


def _host_row(cells: Mapping[str, str]) -> dict[str, str]:
    kind = cells["kind"].lower()
    return {
        "hostname": cells["hostname"],
        "ip": _valid_ip(cells["ip"]),
        "role": cells["role"],
        "subnet": _valid_cidr(cells["subnet"]),
        "owner": cells["owner"],
        "criticality": cells["criticality"],
        "notes": cells["notes"],
        "runs_on": cells["runs_on"],
        "kind": kind if kind in SYSTEM_KINDS else "",
        "device_type": device_type_of(cells["device_type"]),
    }


def parse_asset_csv(text: str) -> dict[str, Any]:
    """CMDB or staff CSV -> proposal. Columns (case-insensitive, flexible names):
    hostname|host|name, ip|ip_address|address, role|function|type, subnet|cidr|network,
    owner, criticality, notes, runs_on|host_system|hypervisor, kind, device_type|asset_type (free
    text like "Firewall" or "Access point"; a `type` column counts when `role` is present).

    Raises:
        HTTPException: 422 when the CSV has no header row.
    """
    reader = csv.DictReader(io.StringIO(text.lstrip(BYTE_ORDER_MARK)))
    if not reader.fieldnames:
        raise HTTPException(422, "The CSV has no header row")
    columns = _columns(reader.fieldnames)
    hosts: list[dict[str, str]] = []
    subnets: dict[str, dict[str, str]] = {}
    for row in reader:
        cells = {field: (row.get(column) or "").strip() if column else "" for field, column in columns.items()}
        if not (cells["hostname"] or cells["ip"]):
            continue
        host = _host_row(cells)
        if host["subnet"]:
            subnets.setdefault(host["subnet"], {"cidr": host["subnet"], "name": ""})
        hosts.append(host)
    return {
        "hosts": hosts,
        "subnets": list(subnets.values()),
        "links": [],
        "summary": f"{len(hosts)} machines, {len(subnets)} subnets, 0 links proposed",
        "source": CSV_SOURCE,
    }


# ---- walking a proposal -------------------------------------------------------------------


def _rows(proposal: Mapping[str, Any], key: str) -> list[Mapping[str, Any]]:
    """The proposal's `key` list without the items that are not objects; [] when it is no list."""
    rows = proposal.get(key)
    return [r for r in rows if isinstance(r, Mapping)] if isinstance(rows, list) else []


def proposed_subnets(proposal: Mapping[str, Any]) -> Iterator[tuple[str, Mapping[str, Any]]]:
    """Each proposed subnet with its CIDR normalized; rows without a valid CIDR (as text) are skipped."""
    for s in _rows(proposal, "subnets"):
        try:
            cidr = str(ipaddress.ip_network(text_of(s, "cidr"), strict=False))
        except ValueError:
            continue
        yield cidr, s


def proposed_hosts(proposal: Mapping[str, Any]) -> Iterator[ProposedHost]:
    """Each proposed host that has a name or an address (as text)."""
    for h in _rows(proposal, "hosts"):
        hn, ip = text_of(h, "hostname").strip(), text_of(h, "ip").strip()
        if hn or ip:
            yield ProposedHost(hn, ip, h)


def proposed_links(proposal: Mapping[str, Any], by_key: Mapping[str, T]) -> Iterator[tuple[T, T]]:
    """Each proposed link whose two ends `by_key` knows (by lower-cased name or address)."""
    for link in _rows(proposal, "links"):
        a, b = by_key.get(text_of(link, "from").lower()), by_key.get(text_of(link, "to").lower())
        if a and b:
            yield a, b
