"""Common Operating Picture: the organization's picture of its blue space, built
and curated by the Intel cell across teams, released to workspaces in versions by layer.

A workspace system links to a COP system through `System.cop_system_id`; what that link means
depends on the organization's `network_model` (separate enclaves: copies; shared network: the
same machine)."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any, Final

from sqlalchemy import Boolean, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, new_id, utcnow
from ..environment.models import Band


class Layer(StrEnum):
    """A layer of the COP: the known network, the adversary's infrastructure, and what actors were seen doing."""

    BASELINE = "baseline"
    RED_INFRA = "red_infra"
    ACTOR_TTPS = "actor_ttps"


class NetworkModel(StrEnum):
    """Whether the organization's workspaces share one network or each is its own enclave."""

    SEPARATE_ENCLAVES = "separate_enclaves"
    SHARED_NETWORK = "shared_network"


class CopSource(StrEnum):
    """Where a COP node came from."""

    CMDB = "cmdb"
    MAP_AGENT = "map_agent"
    PROMOTED = "promoted"
    IOC = "ioc"
    MANUAL = "manual"


LAYERS: Final = tuple(Layer)
# The layers that hold COP systems; `actor_ttps` holds the lines drawn between them.
SYSTEM_LAYERS: Final = (Layer.BASELINE, Layer.RED_INFRA)
NETWORK_MODELS: Final = tuple(NetworkModel)


class CopSubnet(Base):
    """A subnet as the COP knows it, with its zone and its space (`Band`: red, grey or blue)."""

    __tablename__ = "cop_subnets"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("csub"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    cidr: Mapped[str] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(200), default="")
    zone: Mapped[str] = mapped_column(String(120), default="")
    band: Mapped[str] = mapped_column(String(10), default=Band.BLUE)


class CopSystem(Base):
    """A machine on the COP. Teams' systems link to it; it is retired, never deleted."""

    __tablename__ = "cop_systems"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("csys"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    label: Mapped[str] = mapped_column(String(300))
    kind: Mapped[str] = mapped_column(String(20), default="host")
    device_type: Mapped[str] = mapped_column(String(32), default="")
    band: Mapped[str] = mapped_column(String(10), default="blue")
    role: Mapped[str] = mapped_column(String(200), default="")
    owner: Mapped[str] = mapped_column(String(200), default="")
    criticality: Mapped[str] = mapped_column(String(20), default="")
    zone: Mapped[str] = mapped_column(String(120), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    cop_subnet_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    runs_on_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    layer: Mapped[str] = mapped_column(String(12), default="baseline")  # SYSTEM_LAYERS
    source: Mapped[str] = mapped_column(String(20), default="cmdb")  # CopSource
    retired: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class CopIdentifier(Base):
    """A normalized name or address of a COP system; one names at most one system per organization."""

    __tablename__ = "cop_identifiers"
    __table_args__ = (UniqueConstraint("org_id", "type", "value"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    cop_system_id: Mapped[str] = mapped_column(ForeignKey("cop_systems.id", ondelete="CASCADE"), index=True)
    type: Mapped[str] = mapped_column(String(20))
    value: Mapped[str] = mapped_column(String(1000))


class CopEdge(Base):
    """A trust or a diagram link between two COP systems."""

    __tablename__ = "cop_edges"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("cedg"))
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    from_id: Mapped[str] = mapped_column(String(40))
    to_id: Mapped[str] = mapped_column(String(40))
    kind: Mapped[str] = mapped_column(String(20), default="trust")  # trust | link
    label: Mapped[str] = mapped_column(String(120), default="")


class CopRelease(Base):
    """An immutable, versioned release of chosen layers, to chosen workspaces or to Management
    only. `snapshot_json` freezes what was released; teams import all or part of it."""

    __tablename__ = "cop_releases"
    __table_args__ = (UniqueConstraint("org_id", "number"),)
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("copr"))
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    number: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(300), default="")
    note: Mapped[str] = mapped_column(Text, default="")
    tlp: Mapped[str] = mapped_column(String(20), default="AMBER")
    layers: Mapped[list[str]] = mapped_column(JSONType, default=list)
    management_only: Mapped[bool] = mapped_column(Boolean, default=False)
    snapshot_json: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)  # see cop/shapes.py
    published_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    published_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class CopReleaseWorkspace(Base):
    """A release delivered to a workspace, and when the team imported it."""

    __tablename__ = "cop_release_workspaces"
    release_id: Mapped[str] = mapped_column(ForeignKey("cop_releases.id", ondelete="CASCADE"), primary_key=True)
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True)
    delivered_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    imported_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    imported_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
