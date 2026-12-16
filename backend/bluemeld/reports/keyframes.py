"""Play-mode keyframe compiler.

Input is the map context (`environment.map_context.map_context`: nodes with positions, the world
they are fractions of, subnets, static edges) and an ordered timeline of items: investigation
events, or TTP reports turned into items by `ttp.assemble.timeline_items`. Output is a
self-contained document: node positions and their world, steps with animations, cumulative node
states, camera targets, and card text. Playback reads only this document, so every viewer of a
version sees the same replay.

Items carry `source_system_id`, `target_system_id`, optional `affected_system_ids` (pulsed),
`kind`, optional `tactic`, `occurred_at`, descriptions, `evidence_ids`, and card extras.
Each step is compiled by `keyframe_steps.py`.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from types import MappingProxyType
from typing import Any, Final, Unpack

from sqlalchemy.orm import Session

# pydantic (FastAPI response models) accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict

from ..db import utcnow
from ..environment.map_context import MapContext, MapNode, map_context
from ..environment.map_layout import COORD_DIGITS, PLACEHOLDER_KIND, World
from ..environment.map_world import cropped
from ..environment.mapping import is_blue_space, world_of
from ..environment.models import Band
from ..serialize import iso
from .constants import Audience
from .keyframe_steps import (
    UNKNOWN_DEST,
    UNKNOWN_ORIGIN,
    BoardRef,
    CardContext,
    EvidenceCaption,
    Item,
    ReplayState,
    compile_steps,
    first_time,
    item_cut_off,
    parse_time,
)

__all__ = [
    "UNKNOWN_DEST",
    "UNKNOWN_ORIGIN",
    "BoardRef",
    "EvidenceCaption",
    "Item",
    "KeyframeOptions",
    "compile_keyframes",
    "default_cluster_window",
    "group_steps",
    "version_keyframes",
    "workspace_keyframes",
]


class KeyframeOptions(TypedDict, total=False):
    """The optional settings of `compile_keyframes`, passed through `workspace_keyframes`.

    `tlp` and `version_id` are copied into the document; `cluster_window_s` is the
    organization's `replay_cluster_window_s` setting as stored (free-form JSON): a whole number
    of seconds overrides the default step window, and anything else is ignored;
    `evidence_captions` maps management-visible evidence ids to thumbnails; `boards` names each
    investigation in campaign and workspace replays; `draft` marks the document as a draft;
    `audience` is `management` (the default) or `team`, which also sees the analyst's text.
    """

    tlp: str | None
    version_id: str | None
    cluster_window_s: object  # an organization setting, narrowed by `_configured_window`
    evidence_captions: Mapping[str, EvidenceCaption] | None
    boards: Mapping[str, BoardRef] | None
    draft: bool
    audience: str


MAX_EVENTS_UNCLUSTERED: Final = 500
# Below this many events, steps hold only events at the same instant unless a window is configured.
CLUSTER_FROM_EVENTS: Final = 60
DEFAULT_CLUSTER_WINDOW_S: Final = 300
TRAIL_POLICY: Final = "persist_faded"

# Map positions are fractions of the world's width and height.
DEFAULT_POSITION: Final = 0.5
_PLACEHOLDER: Final = {
    "band": Band.GREY,
    "kind": PLACEHOLDER_KIND,
    "subnet": None,
    "subnet_id": None,
    "role": "",
    "runs_on_id": None,
}
# Placed in the middle of grey space (of the map, when the part of the team's map a replay shows has
# no grey space), this far (world units) from the top and the bottom of the map.
PLACEHOLDER_EDGE: Final = 30
MIDDLE: Final = 0.5
# "Unknown origin" sits at the top of the map, "Unknown destination" at the bottom (`_placeholder`).
ORIGIN_NODE: Final = MappingProxyType({"id": UNKNOWN_ORIGIN, "label": "Unknown origin", **_PLACEHOLDER})
DEST_NODE: Final = MappingProxyType({"id": UNKNOWN_DEST, "label": "Unknown destination", **_PLACEHOLDER})


def default_cluster_window(n_events: int, configured: int | None = None) -> int:
    """The step window in seconds: the configured one, except that more than
    `MAX_EVENTS_UNCLUSTERED` events always cluster by at least the default window."""
    if n_events > MAX_EVENTS_UNCLUSTERED:
        return max(DEFAULT_CLUSTER_WINDOW_S, configured or 0)
    if configured is not None:
        return max(0, configured)
    return 0 if n_events < CLUSTER_FROM_EVENTS else DEFAULT_CLUSTER_WINDOW_S


def _configured_window(setting: object) -> int | None:
    """The step window an organization configured: a whole number of seconds, else None."""
    return setting if isinstance(setting, int) and not isinstance(setting, bool) else None


def group_steps(events: Sequence[Item], window_s: int) -> list[list[Item]]:
    """Same timestamp always shares a step; with a window, events within `window_s` of the
    step's first event join it. Unknown-time events go last, one per step."""
    timed = sorted((e for e in events if e.get("occurred_at")), key=_time_key)
    steps: list[list[Item]] = []
    start: datetime | None = None
    for e in timed:
        t = parse_time(e["occurred_at"])
        assert t is not None  # nosec B101  # timed events have a time
        if start is not None and _joins_step(t, start, window_s):
            steps[-1].append(e)
        else:
            steps.append([e])
            start = t
    steps.extend([e] for e in events if not e.get("occurred_at"))
    return steps


def _time_key(e: Item) -> tuple[datetime | None, str]:
    return parse_time(e["occurred_at"]), e.get("created_at") or ""


def _joins_step(t: datetime, start: datetime, window_s: int) -> bool:
    if window_s == 0:
        return t == start
    return window_s > 0 and (t - start).total_seconds() <= window_s


def _card_context(replay: ReplayState, options: KeyframeOptions) -> CardContext:
    labels = {n["id"]: n["label"] for n in replay.shown.values()}
    # An item may still name a system merged into another (a snapshot from before the merge):
    # its card names the surviving system, where the step draws it.
    labels.update({alias: labels[c] for alias, c in replay.canonical.items() if c in labels and alias not in labels})
    labels.update({UNKNOWN_ORIGIN: str(ORIGIN_NODE["label"]), UNKNOWN_DEST: str(DEST_NODE["label"])})
    return CardContext(
        labels=labels,
        captions=options.get("evidence_captions") or {},
        boards=options.get("boards") or {},
        audience=options.get("audience", Audience.MANAGEMENT),
    )


def _node_out(node: Mapping[str, Any], subnets: Mapping[str, Mapping[str, Any]]) -> dict[str, Any]:
    sn = subnets.get(node.get("subnet_id") or "")
    return {
        "id": node["id"],
        "label": node["label"],
        "band": node["band"],
        "kind": node.get("kind", "host"),
        "device_type": node.get("device_type", ""),
        "subnet": sn["cidr"] if sn else None,
        "subnet_id": node.get("subnet_id"),
        "role": node.get("role", ""),
        "runs_on_id": node.get("runs_on_id"),
        "x": node.get("x", DEFAULT_POSITION),
        "y": node.get("y", DEFAULT_POSITION),
    }


def _placeholder(node: Mapping[str, Any], world: World, *, at_top: bool) -> dict[str, Any]:
    """An "Unknown origin" (at the top) or "Unknown destination" node, in the middle of grey space, or
    of the map when it has none (a version's replay cropped to blue or red space: `map_world.cropped`)."""
    grey = next((b for b in world["bands"] if b["band"] == Band.GREY), None)
    x = (grey["x0"] + grey["x1"]) * MIDDLE if grey else world["width"] * MIDDLE
    y = PLACEHOLDER_EDGE if at_top else world["height"] - PLACEHOLDER_EDGE
    return {**node, "x": round(x / world["width"], COORD_DIGITS), "y": round(y / world["height"], COORD_DIGITS)}


def _nodes_out(replay: ReplayState, subnets: Mapping[str, Mapping[str, Any]], world: World) -> list[dict[str, Any]]:
    nodes = [_node_out(node, subnets) for node in replay.shown.values()]
    if replay.need_origin:
        nodes.append(_placeholder(ORIGIN_NODE, world, at_top=True))
    if replay.need_dest:
        nodes.append(_placeholder(DEST_NODE, world, at_top=False))
    return nodes


def _subnet_out(s: Mapping[str, Any]) -> dict[str, Any]:
    band = s["band"]
    return {"id": s["id"], "name": s.get("name", ""), "cidr": s["cidr"], "band": band, "is_blue": is_blue_space(band)}


def _subnets_out(subnets: Mapping[str, Mapping[str, Any]]) -> list[dict[str, Any]]:
    return [_subnet_out(s) for s in subnets.values()]


def _static_edges(ctx: Mapping[str, Any], nodes: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    shown_ids = {node["id"] for node in nodes}
    return [
        {"from": e["from"], "to": e["to"], "kind": e["kind"], "count": 1}
        for e in ctx.get("edges", [])
        if e["from"] in shown_ids and e["to"] in shown_ids
    ]


def _total_elapsed_s(timeline: Sequence[Item], start: datetime | None) -> int | None:
    if not start:
        return None
    last = max((t for t in (parse_time(e.get("occurred_at")) for e in timeline) if t is not None), default=start)
    return int((last - start).total_seconds())


def compile_keyframes(
    ctx: Mapping[str, Any],
    timeline: Sequence[Item],
    scope: Mapping[str, str | None],
    **options: Unpack[KeyframeOptions],
) -> dict[str, Any]:
    """Compile a timeline into a replay document over a map.

    Args:
        ctx: A map context (`environment.map_context.map_context`): nodes, their world (the
            smallest when it has none), subnets, static edges and the canonical id of merged
            systems.
        timeline: The events or report items to play, in any order.
        scope: What the replay covers (`{"kind": ..., "id": ...}`), copied into the document.
        **options: See `KeyframeOptions`.
    """
    shown: dict[str, Mapping[str, Any]] = {n["id"]: n for n in ctx["nodes"]}
    replay = ReplayState(shown=shown, canonical=ctx.get("canonical") or {})
    window = default_cluster_window(len(timeline), _configured_window(options.get("cluster_window_s")))
    grouped = group_steps(timeline, window)
    steps = compile_steps(replay, grouped, _card_context(replay, options))
    subnets: dict[str, Mapping[str, Any]] = {s["id"]: s for s in ctx.get("subnets", [])}
    world = world_of(ctx)
    nodes = _nodes_out(replay, subnets, world)
    return {
        "version_id": options.get("version_id"),
        "scope": scope,
        "tlp": options.get("tlp"),
        "draft": options.get("draft", False),
        "generated_at": iso(utcnow()),
        "nodes": nodes,
        "world": world,
        "subnets": _subnets_out(subnets),
        "static_edges": _static_edges(ctx, nodes),
        "steps": steps,
        "first_contact_step": replay.first_contact_step,
        "total_elapsed_s": _total_elapsed_s(timeline, first_time(grouped)),
        "trail_policy": TRAIL_POLICY,
        "cluster_window_s": window,
    }


def _involved(timeline: Sequence[Item]) -> set[str]:
    """Every system the timeline's items name: sources, targets, affected and contained systems."""
    return {
        i
        for e in timeline
        for i in (
            e.get("source_system_id"),
            e.get("target_system_id"),
            *(e.get("affected_system_ids") or []),
            *item_cut_off(e),
        )
        if i
    }


def workspace_keyframes(
    db: Session,
    workspace_id: str,
    timeline: Sequence[Item],
    scope: Mapping[str, str | None],
    **kw: Unpack[KeyframeOptions],
) -> dict[str, Any]:
    """Compile the team's own replay against the workspace's current map, in its whole world (a
    version's replay shows only part of it: `version_keyframes`)."""
    return compile_keyframes(map_context(db, workspace_id, include=_involved(timeline)), timeline, scope, **kw)


def _touched_node(node: MapNode, kept: set[str]) -> dict[str, Any]:
    """A kept node; a guest whose host is not kept keeps no host."""
    return {**node, "runs_on_id": node["runs_on_id"] if node["runs_on_id"] in kept else None}


def _in_crop(nodes: Sequence[Mapping[str, Any]], world: World) -> tuple[list[dict[str, Any]], World]:
    """The nodes in the part of `world` around them (`map_world.cropped`), and that part: where the
    team's map has them, without telling its size."""
    crop = cropped(world, {n["id"]: (n["x"], n["y"]) for n in nodes})
    return [{**n, "x": crop.positions[n["id"]][0], "y": crop.positions[n["id"]][1]} for n in nodes], crop.world


def _touched_only(ctx: MapContext, involved: set[str]) -> dict[str, Any]:
    """The map context cut down to the systems the timeline touches (by their canonical id), the
    subnets they sit in, and the edges between them, in the part of the team's world around those
    systems (`_in_crop`)."""
    kept = {ctx["canonical"].get(i, i) for i in involved}
    nodes, world = _in_crop([_touched_node(n, kept) for n in ctx["nodes"] if n["id"] in kept], ctx["world"])
    subnet_ids = {n["subnet_id"] for n in nodes}
    return {
        **ctx,
        "nodes": nodes,
        "world": world,
        "subnets": [s for s in ctx["subnets"] if s["id"] in subnet_ids],
        "edges": [e for e in ctx["edges"] if {e["from"], e["to"]} <= kept],
        "truncated": None,
    }


def version_keyframes(
    db: Session,
    workspace_id: str,
    timeline: Sequence[Item],
    scope: Mapping[str, str | None],
    **kw: Unpack[KeyframeOptions],
) -> dict[str, Any]:
    """Compile a version's replay (or its preview): only the systems the version's items touch,
    with their subnets, in the part of the team's world around them, so the replay shows Management
    nothing else of the team's map, its size included (SPEC 4.15)."""
    involved = _involved(timeline)
    ctx = _touched_only(map_context(db, workspace_id, include=involved), involved)
    return compile_keyframes(ctx, timeline, scope, **kw)
