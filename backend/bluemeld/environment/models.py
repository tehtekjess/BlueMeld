"""environment: systems (the machines on the map), their identifiers, subnets, services,
edges (trusts and diagram links), baselines, uploads, map positions, and the mind map."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from enum import StrEnum
from typing import Any, Final

from sqlalchemy import Boolean, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, new_id, utcnow


class Band(StrEnum):
    """Which side of the map a system sits on: the adversary's, the contested middle, or ours."""

    RED = "red"
    GREY = "grey"
    BLUE = "blue"


class SystemKind(StrEnum):
    """What sort of thing a system is."""

    HOST = "host"
    VM = "vm"
    CONTAINER = "container"
    NETWORK_DEVICE = "network_device"
    SERVICE = "service"
    UNKNOWN = "unknown"


class EdgeKind(StrEnum):
    """An edge between systems: a trust relationship, or a link drawn on a diagram."""

    TRUST = "trust"
    LINK = "link"


class SystemState(StrEnum):
    """What the events say happened to a system, in rank order: a later state outranks an earlier one."""

    UNTOUCHED = "untouched"
    TOUCHED = "touched"
    COMPROMISED = "compromised"
    CONTAINED = "contained"


class IdentifierType(StrEnum):
    """The observable types that name a system, in the order a system lists its identifiers."""

    HOST = "host"
    IP = "ip"
    DOMAIN = "domain"
    MAC = "mac"


class SystemSource(StrEnum):
    """Where a system came from: an inventory (staff, a CMDB, a diagram, the COP) or the investigation."""

    STAFF = "staff"
    CMDB = "cmdb"
    INVESTIGATOR = "investigator"
    MAP_AGENT = "map_agent"
    DISCOVERY = "discovery"
    COP = "cop"
    MANUAL = "manual"
    SEED = "seed"


class EnvRowKind(StrEnum):
    """The plain environment rows the API lists and edits under `/environment/{kind}`."""

    SUBNETS = "subnets"
    SERVICES = "services"
    TRUSTS = "trusts"
    BASELINES = "baselines"


class UploadKind(StrEnum):
    """What an environment upload is."""

    DIAGRAM = "diagram"
    ASSET_LIST = "asset_list"


class UploadStatus(StrEnum):
    """An environment upload's lifecycle, from upload through the map agent's proposal to a decision."""

    UPLOADED = "uploaded"
    PROCESSING = "processing"
    PROPOSAL_READY = "proposal_ready"
    ACCEPTED = "accepted"
    DISCARDED = "discarded"
    FAILED = "failed"


class UploadTarget(StrEnum):
    """Which map an environment upload feeds."""

    WORKSPACE = "workspace"
    ORGANIZATION_MAP = "organization_map"
    COP = "cop"


BANDS: Final = tuple(Band)
SYSTEM_KINDS: Final = tuple(SystemKind)
EDGE_KINDS: Final = tuple(EdgeKind)
# How far along a system is; replays and the map only ever move a system up this rank.
SYSTEM_STATE_RANK: Final[Mapping[str, int]] = {state: rank for rank, state in enumerate(SystemState)}
# Keys of `System.cop_synced` that record containment reaching a system from another team's
# linked system (a shared network); the rest are the COP values last applied.
COP_CONTAINED_AT: Final = "_contained_at"
COP_CONTAINED_BY: Final = "_contained_by"
# What the map draws for a system. Empty means the map infers it from the role, name, and kind.
DEVICE_TYPES = (
    "workstation",
    "laptop",
    "host",
    "mobile",
    "printer",
    "camera",
    "iot",
    "server",
    "domain_controller",
    "database",
    "mail_server",
    "web_server",
    "file_server",
    "storage",
    "hypervisor",
    "virtual_machine",
    "container",
    "application",
    "firewall",
    "router",
    "switch",
    "access_point",
    "vpn",
    "load_balancer",
    "proxy",
    "sensor",
    "cloud",
    "internet",
    "c2",
    "adversary",
    "unknown",
)


class EnvSubnet(Base):
    """A range of addresses the workspace knows, in red, grey or blue space (`Band`): the customer's
    own network, outside it, or the attacker's. Its systems take its band (SPEC 4.5)."""

    __tablename__ = "env_subnets"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("sub"))
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    cidr: Mapped[str] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(200), default="")
    band: Mapped[str] = mapped_column(String(10), default=Band.BLUE)
    notes: Mapped[str] = mapped_column(Text, default="")
    cop_subnet_id: Mapped[str | None] = mapped_column(String(40), nullable=True)


class System(Base):
    """A machine (or VM, container, device, service) in one workspace. Merged systems keep their
    identifiers and point at the survivor; nothing that references them is rewritten."""

    __tablename__ = "systems"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("sys"))
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    label: Mapped[str] = mapped_column(String(300))
    kind: Mapped[str] = mapped_column(String(20), default="host")
    device_type: Mapped[str] = mapped_column(String(32), default="")  # DEVICE_TYPES; "" infers
    band: Mapped[str] = mapped_column(String(10), default="grey")
    band_locked: Mapped[bool] = mapped_column(Boolean, default=False)  # reclassified by a person
    role: Mapped[str] = mapped_column(String(200), default="")
    owner: Mapped[str] = mapped_column(String(200), default="")
    criticality: Mapped[str] = mapped_column(String(20), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    subnet_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    runs_on_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    merged_into_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    merged_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    merged_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    cop_system_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    cop_synced: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)  # COP values last applied here
    source: Mapped[str] = mapped_column(String(20), default="discovery")  # SystemSource
    first_seen: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)


class SystemIdentifier(Base):
    """An observable (ip, host, domain, mac) that names a system. One observable names at most
    one system; "observed on" relationships come from events, not from here."""

    __tablename__ = "system_identifiers"
    observable_id: Mapped[str] = mapped_column(ForeignKey("observables.id", ondelete="CASCADE"), primary_key=True)
    system_id: Mapped[str] = mapped_column(ForeignKey("systems.id", ondelete="CASCADE"), index=True)
    workspace_id: Mapped[str] = mapped_column(String(40), index=True)
    added_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    added_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class SystemEdge(Base):
    """Static structure only: trusts from the Environment and links from diagrams. Event and
    TTP lines are computed, never stored."""

    __tablename__ = "system_edges"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("edge"))
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    from_system_id: Mapped[str] = mapped_column(String(40), index=True)
    to_system_id: Mapped[str] = mapped_column(String(40), index=True)
    kind: Mapped[str] = mapped_column(String(20), default="link")  # trust | link
    label: Mapped[str] = mapped_column(String(120), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class SystemPosition(Base):
    """Where someone placed a system on the workspace map: `x` as a share of the column of `band` (the
    system's band when it was placed; `map_world.share_of_column`), `y` as a share of the world's
    height. The map serves `x` in the column of the system's band now (0013_band_positions)."""

    __tablename__ = "system_positions"
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True)
    system_id: Mapped[str] = mapped_column(String(40), primary_key=True)
    band: Mapped[str] = mapped_column(String(10), default=Band.GREY)
    x: Mapped[float] = mapped_column(Float)
    y: Mapped[float] = mapped_column(Float)
    updated_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class EnvService(Base):
    """A service the environment runs (a name and port, optionally on one system)."""

    __tablename__ = "env_services"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("svc"))
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    system_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    port: Mapped[str] = mapped_column(String(40), default="")
    notes: Mapped[str] = mapped_column(Text, default="")


class EnvBaseline(Base):
    """A note on what normal looks like, for the workspace or for one system."""

    __tablename__ = "env_baselines"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("bsl"))
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    system_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    text: Mapped[str] = mapped_column(Text)


class EnvUpload(Base):
    """A diagram or asset list uploaded to build a map, and the proposal read from it."""

    __tablename__ = "env_uploads"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("upl"))
    workspace_id: Mapped[str | None] = mapped_column(
        ForeignKey("workspaces.id", ondelete="CASCADE"), index=True, nullable=True
    )
    org_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)  # COP builds have no workspace
    kind: Mapped[str] = mapped_column(String(20))  # diagram | asset_list
    filename: Mapped[str] = mapped_column(String(300))
    storage_key: Mapped[str] = mapped_column(String(300))
    sha256: Mapped[str] = mapped_column(String(64))
    mime: Mapped[str] = mapped_column(String(120))
    size: Mapped[int] = mapped_column(Integer, default=0)
    # uploaded | processing | proposal_ready | accepted | discarded | failed
    status: Mapped[str] = mapped_column(String(20), default="uploaded")
    target: Mapped[str] = mapped_column(String(20), default="workspace")  # workspace | organization_map | cop
    proposal_json: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    uploaded_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
