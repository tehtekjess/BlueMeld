"""The steps of a replay: each step's animations, the node states after it, and its card.

`keyframes.compile_keyframes` groups a timeline into steps and assembles the document; this
module turns each group into a step. The vocabulary (animation types and styles) is in
`constants.py`.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Final

# pydantic (FastAPI response models) accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import TypedDict

from ..boards.models import EventKind, Precision
from ..core.wording import plural
from ..environment.containment import Standing, compromised, cut_off, taken_across
from ..environment.models import SYSTEM_STATE_RANK, Band, SystemState
from ..serialize import iso
from .constants import AnimationStyle, AnimationType, Audience

# A timeline item: an event dict or a replay item built from a TTP report snapshot (JSON-shaped).
Item = Mapping[str, Any]


class EvidenceCaption(TypedDict):
    """A management-visible evidence item as a step card's thumbnail shows it."""

    caption: str
    kind: str


class BoardRef(TypedDict):
    """The investigation a step's event came from, as a campaign or workspace replay names it."""

    number: int
    title: str


# Placeholder nodes for a network event whose other end is not on the map.
UNKNOWN_ORIGIN: Final = "__unknown_origin__"
UNKNOWN_DEST: Final = "__unknown_destination__"

STATE_RANK: Final = SYSTEM_STATE_RANK
HOST_LOCAL: Final = frozenset(
    {
        EventKind.EXECUTION,
        EventKind.PERSISTENCE,
        EventKind.CREDENTIAL,
        EventKind.DISCOVERY,
        EventKind.OTHER,
        EventKind.CONTAINMENT,
    }
)
NETWORK: Final = frozenset(
    {EventKind.DELIVERY, EventKind.CONNECTION, EventKind.MOVEMENT, EventKind.AUTH, EventKind.EXFIL}
)
COMPROMISING_TACTICS: Final = frozenset(
    {
        "execution",
        "persistence",
        "privilege-escalation",
        "lateral-movement",
        "impact",
        "defense-evasion",
        "credential-access",
        "collection",
    }
)
DEFAULT_TITLE: Final = "Activity"
KIND_TITLE: Final[Mapping[str, str]] = {
    EventKind.DELIVERY: "Delivery",
    EventKind.CONNECTION: "Connection",
    EventKind.EXECUTION: "Code execution",
    EventKind.AUTH: "Sign-in",
    EventKind.PERSISTENCE: "Persistence",
    EventKind.CREDENTIAL: "Credential access",
    EventKind.MOVEMENT: "Lateral movement",
    EventKind.DISCOVERY: "Discovery",
    EventKind.EXFIL: "Data exfiltration",
    EventKind.CONTAINMENT: "Containment",
    EventKind.OTHER: DEFAULT_TITLE,
}
# Edges by the bands they cross; any other pair of bands is a plain connection.
ROUTE_STYLES: Final[Mapping[tuple[str, str], AnimationStyle]] = {
    (Band.RED, Band.BLUE): AnimationStyle.INBOUND,
    (Band.GREY, Band.BLUE): AnimationStyle.INBOUND,
    (Band.BLUE, Band.BLUE): AnimationStyle.LATERAL,
    (Band.BLUE, Band.RED): AnimationStyle.OUTBOUND,
    (Band.BLUE, Band.GREY): AnimationStyle.OUTBOUND,
}
MAX_THUMBS_PER_CARD: Final = 6


def parse_time(t: str | None) -> datetime | None:
    """An item's ISO 8601 time (`Z` or an offset), or None when it has none."""
    if not t:
        return None
    return datetime.fromisoformat(t.replace("Z", "+00:00"))


def item_cut_off(e: Item) -> tuple[str, ...]:
    """The systems an item says were cut off the network, by id (`environment.containment.cut_off`). An
    item frozen before actions recorded them carries none, and is read from its ends."""
    ends = (e.get("source_system_id"), e.get("target_system_id"))
    return cut_off(e["kind"], ends, e.get("contained_system_ids"))


def first_time(grouped: Sequence[Sequence[Item]]) -> datetime | None:
    """The time of the first timed item of the first timed step."""
    return next((parse_time(e["occurred_at"]) for s in grouped for e in s if e.get("occurred_at")), None)


# ---- what happened at each step -----------------------------------------------------------


@dataclass(frozen=True)
class _Ends:
    """An event's systems on the map; an end the map does not show is None."""

    source: str | None
    target: str | None
    affected: tuple[str, ...] = ()
    contained: tuple[str, ...] = ()

    def landed(self, kind: str) -> str | None:
        """Where the event's effect lands: its target, or its source for a host-local kind; nowhere
        for credentials that one system took by asking another."""
        if taken_across(kind, self.source, self.target):
            return None
        return self.target or (self.source if kind in HOST_LOCAL else None)

    def touched(self) -> Iterator[str]:
        """Every system the event touches."""
        return (n for n in (self.source, self.target, *self.affected, *self.contained) if n)

    def contained_alone(self) -> Iterator[str]:
        """The systems the event contained besides its ends: those of an isolated range."""
        return (n for n in self.contained if n not in (self.source, self.target))


@dataclass
class ReplayState:
    """What compiling the steps accumulates over the map's shown nodes: node states, the standing of
    each contained one, the first-contact step, and whether the unknown-origin and unknown-destination
    placeholders are needed."""

    shown: Mapping[str, Mapping[str, Any]]
    canonical: Mapping[str, str]
    state: dict[str, str] = field(default_factory=dict)
    standing: defaultdict[str, Standing] = field(default_factory=lambda: defaultdict(Standing))
    first_contact_step: int | None = None
    need_origin: bool = False
    need_dest: bool = False

    def canon(self, system_id: str | None) -> str | None:
        """The canonical system the map shows for an id, or None when the map does not show it."""
        if not system_id:
            return None
        c = self.canonical.get(system_id, system_id)
        return c if c in self.shown else None

    def band(self, node_id: str) -> str:
        """The node's band (red, grey or blue)."""
        return str(self.shown[node_id]["band"])

    def ends(self, e: Item) -> _Ends:
        """The event's source, target and affected systems as the map shows them."""
        f, t = self.canon(e.get("source_system_id")), self.canon(e.get("target_system_id"))
        canon_affected = (self.canon(x) for x in e.get("affected_system_ids") or [])
        contained = dict.fromkeys(self.canon(x) for x in item_cut_off(e))
        return _Ends(f, t, tuple(a for a in canon_affected if a and a not in (f, t)), tuple(c for c in contained if c))

    def contact(self, step_index: int) -> AnimationStyle:
        """First contact the first time anything reaches our side; inbound after that."""
        if self.first_contact_step is not None:
            return AnimationStyle.INBOUND
        self.first_contact_step = step_index
        return AnimationStyle.FIRST_CONTACT

    def bump(self, node_id: str, state: str) -> None:
        """Raise a node's state; a contained node changes only by `compromise`."""
        current = self.state.get(node_id)
        if STATE_RANK[state] > STATE_RANK.get(current or SystemState.UNTOUCHED, 0):
            self.state[node_id] = state

    def compromise(self, node_id: str, at: datetime | None) -> None:
        """Something compromised the node at this time. A contained node is compromised again only by
        what is known to have happened after it was contained."""
        self.standing[node_id].compromise(at)
        if self.state.get(node_id) != SystemState.CONTAINED:
            self.bump(node_id, SystemState.COMPROMISED)
        elif self.standing[node_id].active_again_at:
            self.state[node_id] = SystemState.COMPROMISED

    def apply(self, e: Item, ends: _Ends) -> None:
        """Apply one event to the node states."""
        for n in ends.touched():
            self.bump(n, SystemState.TOUCHED)
        at = parse_time(e.get("occurred_at"))
        for n in self._compromised(e, ends):
            self.compromise(n, at)
        for n in ends.contained:
            self.standing[n].contain(at, e.get("precision") or Precision.SECOND)
            self.state[n] = SystemState.CONTAINED

    def _compromised(self, e: Item, ends: _Ends) -> list[str]:
        """The nodes the event compromises: none for a response action, whatever report cites it."""
        kind = e["kind"]
        if kind == EventKind.CONTAINMENT:
            return []
        nodes: list[str] = []
        if e.get("tactic") in COMPROMISING_TACTICS:
            nodes += [n for n in (ends.landed(kind), *ends.affected) if n and self.band(n) == Band.BLUE]
        # A kind that compromises its system does so whatever the tactic, as on the board's own
        # replay (whose events carry none), red and grey systems included.
        by_kind = compromised(kind, ends.source, ends.target)
        return [*nodes, by_kind] if by_kind else nodes


def _edge_style(replay: ReplayState, kind: str, ends: tuple[str, str], *, step_index: int) -> AnimationStyle:
    if kind == EventKind.CONTAINMENT:
        return AnimationStyle.CONTAINMENT
    style = ROUTE_STYLES.get((replay.band(ends[0]), replay.band(ends[1])), AnimationStyle.CONNECTION)
    if style == AnimationStyle.INBOUND:
        return replay.contact(step_index)
    if kind == EventKind.EXFIL and style != AnimationStyle.LATERAL:
        return AnimationStyle.OUTBOUND
    return style


@dataclass
class _StepBuilder:
    """One step's animations, and the nodes they involve, in the order they were added."""

    replay: ReplayState
    index: int
    animations: list[dict[str, Any]] = field(default_factory=list)
    nodes: list[str] = field(default_factory=list)

    def add_event(self, e: Item) -> None:
        """Animate one event of the step and apply it to the node states."""
        ends = self.replay.ends(e)
        self._animate(e, ends)
        for a in ends.affected:
            self._add({"type": AnimationType.PULSE, "node": a, "style": AnimationStyle.AFFECTED, "event": e["id"]}, a)
        for c in ends.contained_alone():
            self._add({"type": AnimationType.PULSE, "node": c, "style": e["kind"], "event": e["id"]}, c)
        self.replay.apply(e, ends)

    def _add(self, animation: dict[str, Any], *nodes: str) -> None:
        self.animations.append(animation)
        self.nodes.extend(nodes)

    def _animate(self, e: Item, ends: _Ends) -> None:
        f, t = ends.source, ends.target
        if f and t and f != t:
            self._edge(e, f, t)
            return
        node = t or f
        if not node:
            return
        if e["kind"] not in NETWORK or (f and t):
            # a host-local event, or one whose two ends are the same system
            self._add({"type": AnimationType.PULSE, "node": node, "style": e["kind"], "event": e["id"]}, node)
        elif t:
            self._from_unknown_origin(e, t)
        else:
            self._to_unknown_destination(e, node)

    def _edge(self, e: Item, f: str, t: str) -> None:
        style = _edge_style(self.replay, e["kind"], (f, t), step_index=self.index)
        draft = {"draft": True} if e.get("draft") else {}
        self._add({"type": AnimationType.EDGE, "from": f, "to": t, "style": style, "event": e["id"], **draft}, f, t)

    def _from_unknown_origin(self, e: Item, t: str) -> None:
        self.replay.need_origin = True
        style = self.replay.contact(self.index) if self.replay.band(t) == Band.BLUE else AnimationStyle.INBOUND
        self._add(
            {"type": AnimationType.EDGE, "from": UNKNOWN_ORIGIN, "to": t, "style": style, "event": e["id"]},
            UNKNOWN_ORIGIN,
            t,
        )

    def _to_unknown_destination(self, e: Item, f: str) -> None:
        self.replay.need_dest = True
        animation = {
            "type": AnimationType.EDGE,
            "from": f,
            "to": UNKNOWN_DEST,
            "style": AnimationStyle.OUTBOUND,
            "event": e["id"],
        }
        self._add(animation, f, UNKNOWN_DEST)


# ---- the card each step shows -------------------------------------------------------------


@dataclass(frozen=True)
class CardContext:
    """What every step card is written with: node labels, management-visible evidence thumbnails,
    the investigations a campaign or workspace replay names, and the audience."""

    labels: Mapping[str, str]
    captions: Mapping[str, EvidenceCaption]
    boards: Mapping[str, BoardRef]
    audience: str


def _title(events: Sequence[Item], labels: Mapping[str, str]) -> str:
    if len(events) > 1:
        return _group_title(events)
    e = events[0]
    k = e.get("title_prefix") or KIND_TITLE.get(e["kind"], DEFAULT_TITLE)
    f, t = e.get("source_system_id"), e.get("target_system_id")
    if f and t:
        return f"{k}: {labels.get(f, '?')} → {labels.get(t, '?')}"
    node = t or f
    if not node:
        held = item_cut_off(e)
        return f"{k}: {plural(len(held), 'system')}" if held else str(k)
    return f"{k} on {labels.get(node, '?')}" if e["kind"] in HOST_LOCAL else f"{k}: {labels.get(node, '?')}"


def _group_title(events: Sequence[Item]) -> str:
    kinds = {e["kind"] for e in events}
    k = KIND_TITLE.get(next(iter(kinds)), DEFAULT_TITLE) if len(kinds) == 1 else DEFAULT_TITLE
    return f"{k}: {len(events)} {'reports' if events[0].get('ttp') else 'events'}"


def _joined(evs: Sequence[Item], *keys: str) -> str:
    """Each item's first non-empty text of `keys`, joined with spaces."""
    return " ".join(next((str(e[k]) for k in keys if e.get(k)), "").strip() for e in evs).strip()


def _technique(tech: Mapping[str, Any] | None) -> dict[str, Any] | None:
    if not tech:
        return None
    return {"id": tech["id"], "gloss": tech.get("gloss") or tech.get("name") or ""}


def _actor(actor: Any) -> Any:
    # A team item names its actor as text; a TTP item carries the actor's observable.
    return actor if isinstance(actor, str) or actor is None else actor.get("value")


def _thumbs(evs: Sequence[Item], captions: Mapping[str, EvidenceCaption]) -> list[dict[str, str]]:
    thumbs = [{"id": i, **captions[i]} for e in evs for i in e.get("evidence_ids") or [] if i in captions]
    return thumbs[:MAX_THUMBS_PER_CARD]


def _card_extras(evs: Sequence[Item], ctx: CardContext) -> dict[str, Any]:
    e0 = evs[0]
    extras: dict[str, Any] = {k: e0[k] for k in ("ttp", "threat_actor") if e0.get(k)}
    if e0.get("draft"):
        extras["draft"] = True
    if ctx.audience != Audience.MANAGEMENT:
        extras["analyst_text"] = _joined(evs, "description_analyst")
    inv_id = e0.get("investigation_id")
    board = ctx.boards.get(inv_id or "")
    if board is not None:
        extras["investigation"] = {"id": inv_id, **board}
    return extras


def _card(evs: Sequence[Item], ctx: CardContext) -> dict[str, Any]:
    e0 = evs[0]
    t0 = parse_time(e0.get("occurred_at"))
    return {
        "title": _title(evs, ctx.labels),
        "management_text": _joined(evs, "description_management", "description_analyst"),
        "technique": _technique(e0.get("technique")),
        "actor": _actor(e0.get("actor")),
        "evidence_thumbs": _thumbs(evs, ctx.captions),
        "kind": e0["kind"],
        "precision": e0.get("precision") or (Precision.SECOND if t0 else Precision.UNKNOWN),
        "time_unknown": t0 is None,
        "event_count": len(evs),
        **_card_extras(evs, ctx),
    }


def _elapsed_s(start: datetime | None, t: datetime | None) -> int | None:
    return int((t - start).total_seconds()) if (t and start) else None


def compile_steps(replay: ReplayState, grouped: Sequence[Sequence[Item]], ctx: CardContext) -> list[dict[str, Any]]:
    """One step per group, numbered from 1: its animations, the node states after it, the nodes
    the camera fits (this step's and the previous step's), and its card.

    Args:
        replay: The state to accumulate into; read it after the call for the first-contact step
            and the placeholders needed.
        grouped: The timeline grouped into steps (`keyframes.group_steps`).
        ctx: What the cards are written with.
    """
    start = first_time(grouped)
    steps: list[dict[str, Any]] = []
    prev_nodes: list[str] = []
    for idx, evs in enumerate(grouped, start=1):
        step = _StepBuilder(replay, idx)
        for e in evs:
            step.add_event(e)
        t0 = parse_time(evs[0].get("occurred_at"))
        steps.append(
            {
                "index": idx,
                "t": iso(t0),
                "elapsed_s": _elapsed_s(start, t0),
                "events": [e["id"] for e in evs],
                "animations": step.animations,
                "node_states": dict(replay.state),
                "camera": {"fit": list(dict.fromkeys(step.nodes + prev_nodes))},
                "card": _card(evs, ctx),
            }
        )
        prev_nodes = list(dict.fromkeys(step.nodes))
    return steps
