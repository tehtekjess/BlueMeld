"""Response shapes of the COP: the picture, its TTP lines, link candidates, releases, a team's
diff against a release, and imports.

A release's `snapshot_json` freezes a picture and its lines; read back, it is untyped JSON (older
releases may lack keys), so the code that reads a snapshot treats it as `dict[str, Any]`."""

from __future__ import annotations

from typing import Any, Literal

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import TypedDict

from ..environment.map_layout import World

# ---- the picture --------------------------------------------------------------------------


class CopIdentifierOut(TypedDict):
    type: str
    value: str


class CopNode(TypedDict):
    """A COP system as the COP map and a release draw it (a superset of `LayoutNode`)."""

    id: str
    label: str
    band: str
    kind: str
    device_type: str
    subnet_id: str | None
    role: str
    owner: str
    criticality: str
    zone: str
    layer: str
    runs_on_id: str | None
    identifiers: list[CopIdentifierOut]


class LinkedTeamSystem(TypedDict):
    """A team's system linked to a COP system (Intel only)."""

    system_id: str
    label: str
    workspace_id: str
    workspace_name: str | None


class CopSystemOut(CopNode):
    """A COP system as Intel's list shows it: where it came from, and the team systems linked to it."""

    source: str
    linked: list[LinkedTeamSystem]


class PlacedCopNode(CopNode):
    """A COP node with its position on the map, as fractions of the picture's world."""

    x: float
    y: float


class CopMapNode(PlacedCopNode):
    state: str  # untouched | contained | compromised | touched


class CopSubnetOut(TypedDict):
    """A COP subnet: its band, and the read-only `is_blue` (`environment.mapping.is_blue_space`)."""

    id: str
    cidr: str
    name: str
    zone: str
    band: str
    is_blue: bool


# `from` is a keyword, so these use the functional syntax.
CopEdgeOut = TypedDict("CopEdgeOut", {"id": str, "from": str, "to": str, "kind": str, "label": str})


class CopPicture(TypedDict):
    nodes: list[PlacedCopNode]
    world: World
    subnets: list[CopSubnetOut]
    edges: list[CopEdgeOut]


class CopLineActor(TypedDict):
    """The actor a TTP line is drawn under, as its version's snapshot names it."""

    id: str | None
    name: str | None
    is_default: bool | None


class CopLineBase(TypedDict):
    """An accepted TTP report line on the COP, without its ends; the source team is never named."""

    layer: Literal["actor_ttps"]
    attack_id: str | None
    technique_name: str | None
    tactic: str | None
    actor: CopLineActor
    first_seen: str | None
    affected: list[str]  # COP system ids
    tlp: str


CopLine = TypedDict(
    "CopLine",
    {
        "layer": Literal["actor_ttps"],
        "attack_id": str | None,
        "technique_name": str | None,
        "tactic": str | None,
        "actor": CopLineActor,
        "first_seen": str | None,
        "affected": list[str],
        "tlp": str,
        "from": str | None,  # COP system ids; a line has at least one end
        "to": str | None,
    },
)


class CopMapOut(TypedDict):
    nodes: list[CopMapNode]
    world: World
    subnets: list[CopSubnetOut]
    edges: list[CopEdgeOut]
    lines: list[CopLine]
    network_model: str


# ---- building and linking -----------------------------------------------------------------


class BuildResult(TypedDict):
    systems_created: int
    subnets: int
    links: int


class CopSystemRef(TypedDict):
    id: str
    label: str


class CandidateSystem(TypedDict):
    id: str
    label: str
    workspace_id: str
    workspace_name: str | None
    band: str


class LinkEntry(TypedDict):
    """A team system that shares an identifier with a COP system."""

    system: CandidateSystem
    cop_system_id: str
    matched: list[str]  # the shared identifier values


class LinkCandidate(TypedDict):
    kind: Literal["link"]
    system: CandidateSystem
    cop_system_id: str
    matched: list[str]
    cop_system: CopSystemRef | None


class PromoteSystem(TypedDict):
    id: str
    workspace_id: str
    workspace_name: str | None
    label: str
    band: str


class PromoteCandidate(TypedDict):
    """Systems named the same way in more than one workspace: a discovery to promote."""

    kind: Literal["promote"]
    value: str
    type: str
    systems: list[PromoteSystem]


# ---- releases -----------------------------------------------------------------------------


class ReleaseCounts(TypedDict):
    systems: int
    subnets: int
    ttp_lines: int


class ReleaseDeliveryOut(TypedDict):
    """A team a COP release was delivered to, and when the team imported it."""

    workspace_id: str
    name: str | None
    imported_at: str | None


class ReleaseExtras(TypedDict, total=False):
    """What a route adds to a release: deliveries (Intel), the snapshot, or a team's import state."""

    delivered_to: list[ReleaseDeliveryOut]
    snapshot: dict[str, Any]
    delivered_at: str
    imported_at: str | None
    pending: dict[str, int] | None  # the latest release's diff counts, by status


class CopReleaseOut(ReleaseExtras):
    id: str
    number: int
    title: str
    note: str
    tlp: str
    layers: list[str]
    management_only: bool
    published_at: str
    counts: ReleaseCounts


# ---- a team's diff and import -------------------------------------------------------------


class DiffEntry(TypedDict):
    """A released COP system, as the team's diff lists it."""

    cop_system_id: str
    label: str
    band: str
    layer: str
    zone: str
    subnet: str | None
    identifiers: list[CopIdentifierOut]


class MatchedSystem(TypedDict):
    id: str
    label: str


class NewSystemRow(DiffEntry):
    """Not in the workspace yet; `matches_system` is a team system with the same identifier."""

    status: Literal["new"]
    matches_system: MatchedSystem | None


class FieldChange(TypedDict):
    field: str
    release: str
    last_import: str | None
    local: str
    locally_edited: bool


class LinkedSystemRow(DiffEntry):
    """Already linked: changed (the COP moved since the last import) or the same."""

    status: Literal["changed", "same"]
    system_id: str
    changes: list[FieldChange]


class ReleaseDiff(TypedDict):
    release: CopReleaseOut
    systems: list[NewSystemRow | LinkedSystemRow]
    counts: dict[str, int]  # by status: new, changed, same


class ImportResult(TypedDict):
    created: int
    linked: int
    updated: int
    kept_local: int


class LookupHit(TypedDict):
    """A system a release delivered to the team knows by the name or address the team typed."""

    release_id: str
    release_number: int
    cop_system_id: str
    label: str
    role: str
    band: str
