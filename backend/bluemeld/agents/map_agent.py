"""Map agent: vision extraction of a network diagram into a proposal the uploader
reviews. An outline first (its areas and how many hosts each holds); then two passes (nodes, then
links), or, for a diagram with more hosts than one answer holds, a pass per few areas
(map_parts.py). Dedupe against existing nodes, band classification from the workspace's subnets
(a host in one takes its band). Nothing enters the map until accepted."""

from __future__ import annotations

import hashlib
import ipaddress
from collections.abc import Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Final, Literal

from sqlalchemy.orm import Session
from typing_extensions import TypedDict

from ..core.locks import lock_and_reload
from ..core.models import Organization
from ..environment.mapping import classify
from ..environment.models import DEVICE_TYPES, Band, EnvUpload, System, UploadStatus
from ..environment.systems import device_type_of, find_system
from ..realtime import publish
from ..storage import get_storage
from .adapter import Adapter, Attachment, JSONSchema, ModelDisabled, ModelError, OutputTruncated
from .map_parts import (
    ONE_READ_MAX_HOSTS,
    OUTLINE_PROMPT,
    OUTLINE_SCHEMA,
    PART_MAX_HOSTS,
    Area,
    Outline,
    read_outline,
    split_into_parts,
)
from .models import AgentMessage, AgentName, AgentStatus
from .prompts import MAP_SYSTEM
from .routing import MODELS_SETTING


class ProposedHost(TypedDict):
    """A host read off the diagram, cleaned, banded, and matched to an existing system."""

    hostname: str
    ip: str
    role: str
    subnet: str
    device_type: str
    band: str
    existing_system_id: str | None


class ProposedSubnet(TypedDict):
    """A subnet read off the diagram, with its CIDR normalized."""

    cidr: str
    name: str


class MapProposal(TypedDict):
    """What the map agent proposes; the uploader reviews it before anything enters the map."""

    hosts: list[ProposedHost]
    subnets: list[ProposedSubnet]
    links: list[Mapping[str, Any]]  # the model's own link objects (`from`, `to`), kept as given
    summary: str
    source: Literal["map_agent"]


HOSTS_SCHEMA: JSONSchema = {
    "type": "array",
    "items": {
        "type": "object",
        "properties": {
            "hostname": {"type": "string"},
            "ip": {"type": "string"},
            "role": {"type": "string"},
            "subnet": {"type": "string"},
            "device": {"type": "string", "enum": ["", *DEVICE_TYPES]},
        },
        "required": ["hostname", "ip", "role", "subnet", "device"],
        "additionalProperties": False,
    },
}
LINK_LIST_SCHEMA: JSONSchema = {
    "type": "array",
    "items": {
        "type": "object",
        "properties": {"from": {"type": "string"}, "to": {"type": "string"}},
        "required": ["from", "to"],
        "additionalProperties": False,
    },
}
NODES_SCHEMA: JSONSchema = {
    "type": "object",
    "properties": {
        "hosts": HOSTS_SCHEMA,
        "subnets": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"cidr": {"type": "string"}, "name": {"type": "string"}},
                "required": ["cidr", "name"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["hosts", "subnets"],
    "additionalProperties": False,
}
LINKS_SCHEMA: JSONSchema = {
    "type": "object",
    "properties": {"links": LINK_LIST_SCHEMA},
    "required": ["links"],
    "additionalProperties": False,
}
# A part's hosts, and the links between them.
PART_SCHEMA: JSONSchema = {
    "type": "object",
    "properties": {"hosts": HOSTS_SCHEMA, "links": LINK_LIST_SCHEMA},
    "required": ["hosts", "links"],
    "additionalProperties": False,
}
# A part's hosts alone, when they and their links may be more than one answer holds.
PART_HOSTS_SCHEMA: JSONSchema = {
    "type": "object",
    "properties": {"hosts": HOSTS_SCHEMA},
    "required": ["hosts"],
    "additionalProperties": False,
}
NODES_PROMPT: Final = (
    "Pass 1 of 2. List every host (hostname, IP, role, subnet CIDR it sits in, device type from its icon; empty "
    "string when not shown) and every subnet (CIDR, name) drawn in this diagram."
)
LINKS_PROMPT: Final = (
    "Pass 2 of 2. These hosts were found: {names}. List every link drawn between two of them, using the names "
    "exactly as given."
)
_HOST_FIELDS: Final = (
    "For each: hostname, IP, role, the subnet CIDR it sits in, and the device type its icon shows (empty string "
    "when not shown)."
)
_AND_THEIR_LINKS: Final = " Then list every link drawn between two of the hosts you listed."
PART_HOSTS_PROMPT: Final = (
    "Part {part} of {parts}. List every host drawn inside these areas of the diagram: {areas}. "
    + _HOST_FIELDS
    + " Leave out hosts in other areas."
)
PART_PROMPT: Final = PART_HOSTS_PROMPT + _AND_THEIR_LINKS
OUTSIDE_HOSTS_PROMPT: Final = "List every host drawn outside these areas of the diagram: {areas}. " + _HOST_FIELDS
OUTSIDE_PROMPT: Final = OUTSIDE_HOSTS_PROMPT + _AND_THEIR_LINKS
PART_LINKS_PROMPT: Final = (
    "These hosts were found: {names}. List every link drawn between two of them, using the names exactly as given."
)
BETWEEN_PROMPT: Final = (
    "These hosts were found: {names}. List every link drawn between two hosts in different areas of the "
    "diagram, or between a host in an area and one outside every area, using the names exactly as given."
)
AREA_SEPARATOR: Final = "; "
# Parts read at the same time. Read one after another, a diagram of 305 hosts in 7 parts took 5 minutes
# (measured 2026-10-17); the worker takes back a job still running after 30 (worker.JOB_LEASE).
PARTS_AT_ONCE: Final = 4
MAX_HOST_NAMES_CHARS: Final = 20000
MAX_LOGGED_SUMMARY_CHARS: Final = 2000
TOO_BIG_ERROR: Final = (
    "The map agent could not read this diagram: it draws too many systems in one place to list in one answer. "
    "Upload it as smaller diagrams (a few subnets each), or as a CSV asset list."
)


def _normalized_ip(raw: str) -> str:
    """The address in canonical form; "" when it is empty or not an address."""
    ip = raw.strip()
    if not ip:
        return ""
    try:
        return str(ipaddress.ip_address(ip))
    except ValueError:
        return ""


def _match(db: Session, ws_id: str | None, hostname: str, ip: str) -> tuple[System | None, str]:
    """The workspace's existing system for the host, and the host's band (blue without a workspace)."""
    if not ws_id:
        return None, Band.BLUE
    existing = (find_system(db, ws_id, "host", hostname) if hostname else None) or (
        find_system(db, ws_id, "ip", ip) if ip else None
    )
    band = classify(db, ws_id, ips=[ip] if ip else None, names=[hostname] if hostname else None, inventory=True)
    return existing, band["band"]


def _clean_hosts(db: Session, ws_id: str | None, hosts: Sequence[Mapping[str, Any]]) -> list[ProposedHost]:
    """Hosts with a name or a valid address, each once (by name and address). Rows with one name and different
    addresses stay: accepting the proposal makes them one system with each address (a router at the edge of
    two parts can come back from both, with another of its addresses each time)."""
    seen: set[tuple[str, str]] = set()
    out: list[ProposedHost] = []
    for h in hosts:
        hostname = (h.get("hostname") or "").strip()
        ip = _normalized_ip(h.get("ip") or "")
        key = (hostname.lower(), ip)
        if not (hostname or ip) or key in seen:
            continue
        seen.add(key)
        existing, band = _match(db, ws_id, hostname, ip)
        out.append(
            {
                "hostname": hostname,
                "ip": ip,
                "role": (h.get("role") or "").strip(),
                "subnet": (h.get("subnet") or "").strip(),
                "device_type": device_type_of(h.get("device")),
                "band": band,
                "existing_system_id": existing.id if existing else None,
            }
        )
    return out


def _clean_subnets(subnets: Sequence[Mapping[str, Any]]) -> list[ProposedSubnet]:
    out: list[ProposedSubnet] = []
    for s in subnets:
        try:
            out.append({"cidr": str(ipaddress.ip_network(s.get("cidr", ""), strict=False)), "name": s.get("name", "")})
        except ValueError:
            continue
    return out


def _links_between(hosts: Sequence[ProposedHost], links: Sequence[Mapping[str, Any]]) -> list[Mapping[str, Any]]:
    """The links whose two ends are different proposed hosts (by name or address), each once whichever way it
    was given: a part and the pass for the links between areas can both list one."""
    names = {h["hostname"].lower() for h in hosts if h["hostname"]} | {h["ip"] for h in hosts if h["ip"]}
    seen: set[frozenset[str]] = set()
    kept: list[Mapping[str, Any]] = []
    for link in links:
        ends = frozenset((str(link.get("from") or "").lower(), str(link.get("to") or "").lower()))
        if _joins(link, names) and ends not in seen:
            seen.add(ends)
            kept.append(link)
    return kept


def _joins(link: Mapping[str, Any], names: set[str]) -> bool:
    if (link.get("from") or "").lower() not in names:
        return False
    return (link.get("to") or "").lower() in names and link["from"].lower() != link["to"].lower()


def _clean_proposal(
    db: Session, ws_id: str | None, nodes: Mapping[str, Any], links: Sequence[Mapping[str, Any]]
) -> MapProposal:
    """Tidy the model's answer (untyped JSON, checked only against the schema's outline). The summary counts a
    machine listed with several addresses once, as accepting the proposal does."""
    hosts = _clean_hosts(db, ws_id, nodes.get("hosts", []))
    subnets = _clean_subnets(nodes.get("subnets", []))
    kept = _links_between(hosts, links)
    machines = len({h["hostname"].lower() or h["ip"] for h in hosts})
    return {
        "hosts": hosts,
        "subnets": subnets,
        "links": kept,
        "summary": f"{machines} machines, {len(subnets)} subnets, {len(kept)} links proposed",
        "source": "map_agent",
    }


@dataclass
class _Reader:
    """Asks the map agent's model about one diagram, and keeps which models answered (for the agent log)."""

    adapter: Adapter
    page: Attachment
    models: set[str] = field(default_factory=set)

    def ask(self, prompt: str, schema: JSONSchema, *, cache: bool = False) -> dict[str, Any]:
        """The model's answer; with `cache`, the diagram is marked for the prompt cache (a request with the same
        schema again reads it)."""
        result = self.adapter.complete(
            "map_agent",
            MAP_SYSTEM,
            [{"role": "user", "content": prompt}],
            schema=schema,
            images=[self.page],
            cache_images=cache,
        )
        self.models.add(result.model)
        return result.output


def _names(hosts: Sequence[Mapping[str, Any]]) -> str:
    """The hosts' names (an address for a host without one), for a prompt about their links."""
    found = {str(h.get("hostname") or h.get("ip")) for h in hosts if h.get("hostname") or h.get("ip")}
    return ", ".join(sorted(found))[:MAX_HOST_NAMES_CHARS]


Read = tuple[Mapping[str, Any], list[Mapping[str, Any]]]  # the model's hosts and subnets, and its links
Found = tuple[list[Mapping[str, Any]], list[Mapping[str, Any]]]  # a part's hosts, and the links among them


def _read_whole(reader: _Reader) -> Read:
    """The hosts and subnets, then the links between those hosts, each in one answer."""
    nodes = reader.ask(NODES_PROMPT, NODES_SCHEMA)
    links = reader.ask(LINKS_PROMPT.format(names=_names(nodes.get("hosts", []))), LINKS_SCHEMA)
    return nodes, list(links.get("links", []))


@dataclass(frozen=True)
class _Part:
    """A part of the diagram to read: the prompt asking for its hosts, and whether to ask for its links in an
    answer of their own from the start (when the outline counts more hosts in it than a part holds, or its
    counts proved short)."""

    hosts_prompt: str
    apart: bool


def _labels(areas: Sequence[Area]) -> str:
    return AREA_SEPARATOR.join(a.label() for a in areas)


def _parts(outline: Outline, *, counted_short: bool) -> list[_Part]:
    """A few areas at a time (each on its own once the outline's counts proved short), and the hosts outside
    every area when the outline counts any, or its counts proved short."""
    groups = [[a] for a in outline.areas] if counted_short else split_into_parts(outline.areas)
    parts = [
        _Part(
            PART_HOSTS_PROMPT.format(part=n, parts=len(groups), areas=_labels(areas)),
            counted_short or sum(a.hosts for a in areas) > PART_MAX_HOSTS,
        )
        for n, areas in enumerate(groups, start=1)
    ]
    if outline.outside or counted_short:
        outside = OUTSIDE_HOSTS_PROMPT.format(areas=_labels(outline.areas))
        parts.append(_Part(outside, counted_short or outline.outside > PART_MAX_HOSTS))
    return parts


def _read_part(reader: _Reader, part: _Part) -> Found:
    """The part's hosts and the links among them in one answer; or, when they may be more than one holds (or
    were), the hosts in one answer and their links in another, which holds about 250 hosts.

    Raises:
        OutputTruncated: The part's hosts alone ran out of room.
    """
    if not part.apart:
        try:
            answer = reader.ask(part.hosts_prompt + _AND_THEIR_LINKS, PART_SCHEMA, cache=True)
            return list(answer.get("hosts", [])), list(answer.get("links", []))
        except OutputTruncated:
            pass  # the outline counted short: ask for the hosts and their links apart
    hosts = list(reader.ask(part.hosts_prompt, PART_HOSTS_SCHEMA, cache=True).get("hosts", []))
    links = reader.ask(PART_LINKS_PROMPT.format(names=_names(hosts)), LINKS_SCHEMA, cache=True)
    return hosts, list(links.get("links", []))


def _read_in_parts(reader: _Reader, outline: Outline, *, counted_short: bool = False) -> Read:
    """The parts, `PARTS_AT_ONCE` at a time, then the links between areas. The subnets are the outline's.

    Raises:
        ModelError: A part could not be read (the parts not yet started are not).
    """
    with ThreadPoolExecutor(max_workers=PARTS_AT_ONCE, thread_name_prefix="map-part") as pool:
        asked = [pool.submit(_read_part, reader, part) for part in _parts(outline, counted_short=counted_short)]
        try:
            found = [a.result() for a in asked]  # in the parts' order, whichever finished first
        except ModelError:
            pool.shutdown(cancel_futures=True)
            raise
    hosts = [h for part_hosts, _ in found for h in part_hosts]
    links = [link for _, part_links in found for link in part_links]
    between = reader.ask(BETWEEN_PROMPT.format(names=_names(hosts)), LINKS_SCHEMA, cache=True)
    links.extend(between.get("links", []))
    return {"hosts": hosts, "subnets": [{"cidr": a.cidr, "name": a.name} for a in outline.areas if a.cidr]}, links


def _read(reader: _Reader, outline: Outline) -> Read:
    """Read the diagram whole, or in parts when the outline counts more hosts than one answer holds (or the
    whole answer ran out of room after all, so the counts are short) and there are areas to split it by.

    Raises:
        OutputTruncated: The hosts of one area (or of the diagram outside every area), or of the whole
            diagram when it has no areas to split it by, held too much; or the outline, or the links
            between areas, did.
    """
    can_split = len(outline.areas) > 1
    if can_split and outline.hosts > ONE_READ_MAX_HOSTS:
        return _read_in_parts(reader, outline)
    try:
        return _read_whole(reader)
    except OutputTruncated:
        if not can_split:
            raise
        return _read_in_parts(reader, outline, counted_short=True)


def _read_diagram(db: Session, u: EnvUpload, org: Organization, data: bytes) -> tuple[MapProposal, str]:
    """Outline the diagram, then read it (whole or in parts).

    Returns:
        The cleaned proposal, and the models that answered (for the agent log).
    """
    reader = _Reader(Adapter(org.model_policy, org.setting(MODELS_SETTING)), (data, u.mime))
    nodes, links = _read(reader, read_outline(reader.ask(OUTLINE_PROMPT, OUTLINE_SCHEMA)))
    return _clean_proposal(db, u.workspace_id, nodes, links), ", ".join(sorted(reader.models))


def _fail(u: EnvUpload, e: ModelDisabled | ModelError) -> None:
    """Record on the upload why the model couldn't read it."""
    u.status = UploadStatus.FAILED
    too_big = isinstance(e, OutputTruncated)
    u.error = (
        TOO_BIG_ERROR
        if too_big
        else f"The map agent could not read this diagram: {e}. A CSV asset list needs no model."
    )


@dataclass
class _Run:
    """What one run of the map agent came to: a proposal and the models that answered, or a failure."""

    proposal: MapProposal | None = None
    model: str | None = None
    failure: ModelDisabled | ModelError | None = None

    def summary(self) -> str:
        return self.proposal["summary"] if self.proposal else ""


def _record(u: EnvUpload, run: _Run) -> None:
    """Put the run on the upload: its proposal, or why there is none."""
    if run.failure is not None:
        _fail(u, run.failure)
        return
    u.proposal_json = dict(run.proposal or {})  # the column holds untyped JSON
    u.status = UploadStatus.PROPOSAL_READY
    u.error = None


def _announce(db: Session, u: EnvUpload) -> None:
    """Tell the uploader's workspace (or the Intel cell) that the upload changed."""
    topic = f"ws:{u.workspace_id}" if u.workspace_id else "intel"
    publish(db, topic, "upload", upload_id=u.id, status=u.status, summary=(u.proposal_json or {}).get("summary"))


def _log_run(db: Session, u: EnvUpload, payload: Mapping[str, Any], *, data: bytes, run: _Run) -> None:
    """The run in the agent log: what it proposed, or why it failed, and the models that answered."""
    db.add(
        AgentMessage(
            org_id=payload["org_id"],
            workspace_id=u.workspace_id,
            agent=AgentName.MAP,
            trigger="upload",
            prompt_hash=hashlib.sha256(data).hexdigest(),
            response=run.summary()[:MAX_LOGGED_SUMMARY_CHARS],
            status=AgentStatus.OK if run.failure is None else AgentStatus.ERROR,
            model=run.model,
            error=None if run.failure is None else str(run.failure),
            user_id=payload.get("user_id"),
        )
    )


def run_map_agent(db: Session, payload: Mapping[str, Any]) -> None:
    """Worker job: read an uploaded diagram into a proposal, or record why it couldn't, then log
    the run and tell the uploader's workspace (or the Intel cell) that the upload changed. An upload
    discarded while it was read stays discarded; the run is logged all the same."""
    u = db.get(EnvUpload, payload["upload_id"])
    if not u or u.status != UploadStatus.PROCESSING:
        return  # gone, or no longer being read (discarded while it waited): left as it is
    org = db.get(Organization, payload["org_id"])
    assert org is not None  # nosec B101  # the job is queued by a member of this organization
    data = get_storage().get(u.storage_key)
    run = _Run()
    try:
        run.proposal, run.model = _read_diagram(db, u, org, data)
    except (ModelDisabled, ModelError) as e:
        run.failure = e
    lock_and_reload(db, u)  # a big diagram takes minutes to read: it may have been discarded meanwhile
    if u.status == UploadStatus.PROCESSING:
        _record(u, run)
        _announce(db, u)
    _log_run(db, u, payload, data=data, run=run)
    db.commit()
