"""An event suggestion's source and target: which of a log line's endpoints its fields name, else
what the line's shape says (`suggestions`).

Fields are read as tools write them: `src=`/`dst=` and their kin, ECS (`source.ip`, `host.name`),
CEF (`shost`, `dhost`), Splunk's Windows fields (`Source_Network_Address`, `Workstation_Name`,
`Target_Server_Name`, `ComputerName`), Windows' own (`Computer`, `IpAddress`, Sysmon's `DestinationIp`),
and an endpoint sensor's (`Host`, `RemoteAddress`). An Apache or NCSA access log line runs from its client
to its virtual host, if it names one.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Final

from ..observables.constants import BuiltinType
from ..observables.ipaddrs import CIDR_SEP
from ..observables.taxonomy import LABEL_SEP, refang
from .extractor import Found, normalize
from .extractor_patterns import ACCESS_LOG_TIME
from .models import EventKind

# What an event's source or target may be typed as (or pick a system): the event form's pickers
# use the same list. A MAC address names a system but is not an event endpoint.
ENDPOINT_TYPES: Final = (BuiltinType.IP, BuiltinType.HOST, BuiltinType.DOMAIN, BuiltinType.URL)
# The endpoints that are machines, for working out the other end of a line.
MACHINE_TYPES: Final = (BuiltinType.HOST, BuiltinType.IP)
ARROW: Final = "->"
MIN_ENDPOINTS: Final = 2
# Values a field gives when it names no machine: none, or this machine itself.
NO_ENDPOINT: Final = frozenset({"", "-", "::1", "127.0.0.1"})
# Windows writes an IPv4 client as IPv4 inside IPv6 (`::ffff:10.4.2.17`); the event's end is the IPv4.
IPV4_MAPPED_PREFIX: Final = "::ffff:"
# Kinds where Windows' client fields (IpAddress, WorkstationName) say where the event came from.
LOGON_KINDS: Final = frozenset({EventKind.AUTH, EventKind.MOVEMENT})
# An address with the port a field writes after it: `198.51.100.77:443`, `[2001:db8::50]:443`.
RE_WITH_PORT = re.compile(r"(\d{1,3}(?:\.\d{1,3}){3}|\[[^\]]+\]):\d{1,5}")
# An endpoint as a field writes it, in a group: a name, or an address (an IPv6 one in brackets too).
_ENDPOINT = r"([\w.:\[\]-]+)"
# A field's value after its name: `=`, `:` or nothing, quoted or not.
_VALUE = rf"[\"']?\s*[=:]?\s*[\"']?{_ENDPOINT}"


def _keys(*names: str) -> str:
    """Field names as one alternation, longest first, so `src_ip` is tried before `src`."""
    return "|".join(sorted(names, key=len, reverse=True))


RE_SRC = re.compile(
    r"\b(?:"
    + _keys(
        r"source\.ip",
        r"source\.address",
        "src",
        "source",
        "src_ip",
        "src_host",
        "sourceip",
        "source_ip",
        "from",
        "client",
        "c_ip",
        r"id\.orig_h",
        "shost",
        "source_network_address",
        "source_address",
        "source_workstation",
        "sourcehostname",
        "client_address",
        "workstation_name",
        "workstation",
    )
    + r")"
    + _VALUE,
    re.I,
)
RE_DST = re.compile(
    r"\b(?:"
    + _keys(
        r"destination\.ip",
        r"destination\.address",
        "dst",
        "dest",
        "destination",
        "dst_ip",
        "destip",
        "dest_ip",
        "dest_host",
        "to",
        "server",
        "s_ip",
        r"id\.resp_h",
        "dhost",
        "destinationip",
        "destinationhostname",
        "target_server_name",
        "targetservername",
        "target_server",
        "computername",
    )
    + r")"
    + _VALUE,
    re.I,
)
# The client of a logon or a ticket request: Windows' `IpAddress` or `WorkstationName`, as XML's
# `<Data Name="IpAddress">` or as a key, or a sensor's `RemoteAddress`.
_REMOTE: Final = r"remote[_ ]?(?:address|ip)(?:ip4|ip6)?"
RE_LOGON_SRC = re.compile(
    rf"(?:<Data Name=[\"'](?:IpAddress|WorkstationName)[\"']>|\b(?:ipaddress|workstationname|{_REMOTE})[\"']?"
    r"\s*[=:]\s*[\"']?)" + _ENDPOINT,
    re.I,
)
# What a sensor's host connected to, for anything but a logon.
RE_REMOTE_DST = re.compile(rf"\b{_REMOTE}{_VALUE}", re.I)
# Splunk's `host` and Windows' `Computer`: the machine that logged the line, its target when no
# destination is named (the server a logon reached; the web host a proxy line went to). Not ECS's
# `host.name`.
RE_HOST_DST = re.compile(r"\b(?:host|computer)(?![.\w])[\"']?\s*[=:]\s*[\"']?" + _ENDPOINT, re.I)
# The machine that reported a process or network event (ECS), its source when no source is named.
RE_HOST_SRC = re.compile(r"\bhost\.(?:name|hostname)" + _VALUE, re.I)
# An Apache or NCSA access log line: an optional virtual host (vhost_combined), the client, then the
# identity, the user and the bracketed time.
RE_ACCESS_LOG = re.compile(rf"^\s*(?:([\w.-]+)(?::\d+)?\s+)?{_ENDPOINT}\s+\S+\s+\S+\s+{ACCESS_LOG_TIME}\s+\"")


def _node(nodes: Sequence[Found], value: str) -> Found | None:
    """The endpoint written as `value` (without its port, and an IPv4 inside IPv6 read as the IPv4);
    none for a value that names no machine (`-`, loopback)."""
    v = refang(value)
    if with_port := RE_WITH_PORT.fullmatch(v):
        v = with_port.group(1).strip("[]")
    if v.lower().startswith(IPV4_MAPPED_PREFIX):
        v = v[len(IPV4_MAPPED_PREFIX) :]
    if v.lower() in NO_ENDPOINT:
        return None
    return next((f for f in nodes if f.value == normalize(f.type, v)), None)


def _named(rx: re.Pattern[str], line: str, nodes: Sequence[Found]) -> Found | None:
    """The first endpoint a field `rx` reads names (a field naming none is passed over)."""
    return next((f for m in rx.finditer(line) if (f := _node(nodes, m.group(1))) is not None), None)


def _remote(line: str, nodes: Sequence[Found], kind: str) -> Found | None:
    """The other end of a connection as the sensor on this one names it; none for a logon, whose remote
    end is its source."""
    return None if kind in LOGON_KINDS else _named(RE_REMOTE_DST, line, nodes)


def _around_arrow(nodes: list[Found], arrow: int) -> tuple[Found | None, Found | None]:
    """The endpoint just before the arrow, and the one just after it."""
    before = [f for f in nodes if f.end <= arrow]
    return (before[-1] if before else None), next((f for f in nodes if f.start >= arrow), None)


def _unnamed_ends(line: str, nodes: list[Found]) -> tuple[Found | None, Found | None]:
    """Source and target when no field names them: either side of an arrow, else the first two
    endpoints, else a lone endpoint as the target."""
    if ARROW in line and len(nodes) >= MIN_ENDPOINTS:
        return _around_arrow(nodes, line.index(ARROW))
    if len(nodes) >= MIN_ENDPOINTS:
        return nodes[0], nodes[1]
    if len(nodes) == 1:
        return None, nodes[0]
    return None, None


def _source_before(nodes: list[Found], dst: Found) -> Found | None:
    """ "WKS-07 ... to 203.0.113.44": the machine named before the destination is the source."""
    return next((f for f in nodes if f.end <= dst.start and f.value != dst.value and f.type in MACHINE_TYPES), None)


def _other_machine(nodes: list[Found], src: Found) -> Found | None:
    """ "dc01 sshd: Accepted password ... from 10.4.2.11": the other machine is the destination."""
    return next((f for f in nodes if f.value != src.value and f.type in MACHINE_TYPES), None)


def _is_endpoint(f: Found) -> bool:
    """Whether a value can be an event's source or target: an address, a host, a domain or a URL,
    but never a range of addresses (a subnet is no system) nor loopback."""
    if f.type == BuiltinType.IP and (CIDR_SEP in f.value or f.value in NO_ENDPOINT):
        return False
    return f.type in ENDPOINT_TYPES


def _same_machine(a: Found, b: Found) -> bool:
    """Whether two host names name one machine: a short name and an FQDN that starts with it
    (`FS-PORT-03` and `fs-port-03.halcyon.test`), as systems match them."""
    if a.type != BuiltinType.HOST or b.type != BuiltinType.HOST or (LABEL_SEP in a.value and LABEL_SEP in b.value):
        return False
    return a.value.split(LABEL_SEP, 1)[0].upper() == b.value.split(LABEL_SEP, 1)[0].upper()


def _distinct(nodes: list[Found]) -> list[Found]:
    """The endpoints, a machine named twice (short name and FQDN) once, where it is first named."""
    out: list[Found] = []
    for f in nodes:
        if not any(_same_machine(f, g) for g in out):
            out.append(f)
    return out


def _reported_ends(line: str, nodes: list[Found], kind: str, dst: Found | None) -> tuple[Found | None, Found | None]:
    """Ends when no source field is named: for a logon or a ticket request, Windows' client fields
    are the source; for anything else, the machine that reported it (`host.name`) is, when the line
    goes somewhere else, and is where it happened when it doesn't."""
    if kind in LOGON_KINDS:
        src = _named(RE_LOGON_SRC, line, nodes)
        return (src, dst or _other_machine(nodes, src)) if src else (None, None)
    host = _named(RE_HOST_SRC, line, nodes)
    if host is None:
        return None, None
    other = dst or _other_machine(nodes, host)
    return (host, other) if other is not None else (None, host)


def _access_log_ends(line: str, nodes: list[Found]) -> tuple[Found | None, Found | None] | None:
    """An access log line's client as its source and its virtual host, if named, as its target;
    None for any other line."""
    m = RE_ACCESS_LOG.match(line)
    if not m:
        return None
    return _node(nodes, m.group(2)), _node(nodes, m.group(1)) if m.group(1) else None


def ends(line: str, found: list[Found], kind: str) -> tuple[Found | None, Found | None]:
    """The line's source and target: those its fields name, else what the line's shape says. A
    machine is never both. `kind` is what the line reads as (`event_kinds.guess_kind`)."""
    nodes = _distinct([f for f in found if _is_endpoint(f)])
    access = _access_log_ends(line, nodes)
    if access is not None:
        return access
    src = _named(RE_SRC, line, nodes)
    dst = _named(RE_DST, line, nodes) or _remote(line, nodes, kind) or _named(RE_HOST_DST, line, nodes)
    if src is not None:
        return src, dst or _other_machine(nodes, src)
    reported = _reported_ends(line, nodes, kind, dst)
    if reported != (None, None):
        return reported
    if dst is not None:
        return _source_before(nodes, dst), dst
    return _unnamed_ends(line, nodes)
