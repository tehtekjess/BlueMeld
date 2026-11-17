"""Reading a big network diagram in parts (SPEC Part 5, map agent): the outline the map agent asks for first,
and the parts it then reads, a few areas at a time, so that no answer runs past the model's limit."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

from .adapter import JSONSchema

# An outline with more hosts than this is read in parts. One read lists about 60 tokens a host, so a
# 16,000-token answer holds about 250 (measured 2026-10-17); this leaves room for a count that is short.
ONE_READ_MAX_HOSTS: Final = 150
# The hosts a part may hold, by the outline's counts: with their links, about 90 tokens a host.
PART_MAX_HOSTS: Final = 60

OUTLINE_SCHEMA: JSONSchema = {
    "type": "object",
    "properties": {
        "areas": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"name": {"type": "string"}, "cidr": {"type": "string"}, "hosts": {"type": "integer"}},
                "required": ["name", "cidr", "hosts"],
                "additionalProperties": False,
            },
        },
        "hosts_outside": {"type": "integer"},
    },
    "required": ["areas", "hosts_outside"],
    "additionalProperties": False,
}
OUTLINE_PROMPT: Final = (
    "First an outline; do not list hosts yet. List each area of this diagram that holds hosts: a subnet, VLAN, "
    "site or zone drawn as a box or region. Use the smallest such areas, not ones that only hold other areas. "
    'For each, give its name (for one without a name, a few words saying where it is, such as "unnamed box, '
    'top left"), its CIDR (empty string when not shown), and how many hosts are drawn in it. Then count the '
    "hosts drawn outside every area."
)


@dataclass(frozen=True)
class Area:
    """An area of the diagram that holds hosts, as the outline gives it."""

    name: str
    cidr: str
    hosts: int

    def label(self) -> str:
        """How a prompt names the area: its name and CIDR."""
        return " ".join(x for x in (self.name, f"({self.cidr})" if self.cidr else "") if x) or "an unnamed area"


@dataclass(frozen=True)
class Outline:
    """The diagram's areas, and how many hosts are drawn outside them."""

    areas: tuple[Area, ...]
    outside: int

    @property
    def hosts(self) -> int:
        """How many hosts the outline counts in all."""
        return self.outside + sum(a.hosts for a in self.areas)


def _count(raw: object) -> int:
    """A count from the model's answer; 0 when it is not a number of at least 0."""
    if isinstance(raw, bool) or not isinstance(raw, (int, float)) or not math.isfinite(raw):
        return 0
    return max(0, int(raw))


def read_outline(answer: Mapping[str, Any]) -> Outline:
    """The outline in the model's answer (untyped JSON, checked only against the schema's outline)."""
    areas = tuple(
        Area(str(a.get("name") or "").strip(), str(a.get("cidr") or "").strip(), _count(a.get("hosts")))
        for a in answer.get("areas", [])
        if isinstance(a, Mapping)
    )
    return Outline(areas, _count(answer.get("hosts_outside")))


def split_into_parts(areas: Sequence[Area], most: int = PART_MAX_HOSTS) -> list[list[Area]]:
    """The areas in parts of at most `most` hosts each, in the outline's order (which follows the drawing);
    an area with more hosts than that is a part of its own.

    The whole diagram goes with every part. Cropping a big picture to each part was tried (2026-10-17): the
    outline placed the areas well in two reads of a 305-host diagram and too low in a third, whose crops lost
    the top rows of two floors, while the whole picture read all but one host."""
    parts: list[list[Area]] = []
    held = 0
    for a in areas:
        if parts and held + a.hosts <= most:
            parts[-1].append(a)
            held += a.hosts
        else:
            parts.append([a])
            held = a.hosts
    return parts
