"""Closed sets of the reports package that are not database columns: who a replay is compiled for,
and the animation vocabulary of the keyframe document (`keyframes.py`), which the storyboard
export (`exports/storyboard.py`) also reads."""

from __future__ import annotations

from enum import StrEnum


class Audience(StrEnum):
    """Who a replay is compiled for: Management reads only management text; the team also sees the analyst's."""

    MANAGEMENT = "management"
    TEAM = "team"


class AnimationType(StrEnum):
    """What a step animates: an edge between two systems, or a pulse on one."""

    EDGE = "edge"
    PULSE = "pulse"


class AnimationStyle(StrEnum):
    """How an animation is drawn. A pulse otherwise takes its event's kind as its style."""

    FIRST_CONTACT = "first_contact"
    INBOUND = "inbound"
    LATERAL = "lateral"
    OUTBOUND = "outbound"
    CONNECTION = "connection"
    CONTAINMENT = "containment"
    AFFECTED = "affected"
