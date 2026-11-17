"""Closed sets and limits shared across the TTP package: template field kinds and requirements,
who a serialized report is for, gap sources, and the length limits on what teams and the Intel
cell write. Column-backed statuses and kinds live in `models.py`."""

from __future__ import annotations

from enum import StrEnum
from typing import Final

from ..reports.models import GapSource


class FieldKind(StrEnum):
    """What fills a template field: linked items (observables, systems, evidence, events,
    supporting material) or a value the team types (text, a choice, a number)."""

    OBSERVABLE = "observable"
    SYSTEM = "system"
    EVIDENCE = "evidence"
    EVENT = "event"
    SUPPORT = "support"
    TEXT = "text"
    ENUM = "enum"
    NUMBER = "number"


class Requirement(StrEnum):
    """Whether an empty template field blocks submission or is only recommended."""

    REQUIRED = "required"
    RECOMMENDED = "recommended"


class Audience(StrEnum):
    """Who a serialized TTP report is for: the team's board, Intel review, an API client, or the
    snapshot a version freezes."""

    TEAM = "team"
    INTEL = "intel"
    CLIENT = "client"
    SNAPSHOT = "snapshot"


class ReportField(StrEnum):
    """The fields of a TTP report an edit may send (`service.update`)."""

    ATTACK_ID = "attack_id"
    TACTIC = "tactic"
    TITLE = "title"
    BEHAVIOR = "behavior"
    FIRST_SEEN = "first_seen"
    LAST_SEEN = "last_seen"
    PRECISION = "precision"
    CONFIDENCE = "confidence"
    TEMPLATE_VALUES = "template_values"
    THREAT_ACTOR_ID = "threat_actor_id"
    ATTRIBUTION_CONFIDENCE = "attribution_confidence"
    ATTRIBUTION_RATIONALE = "attribution_rationale"
    MANAGEMENT_TEXT = "management_text"
    INTEL_ASSESSMENT = "intel_assessment"
    TLP = "tlp"


class SuggestionType(StrEnum):
    """What a Management suggestion on a report asks the team to do with an observable."""

    TIE_OBSERVABLE = "tie_observable"
    UNTIE_OBSERVABLE = "untie_observable"


class SuggestionStatus(StrEnum):
    """Where a Management suggestion stands: open until the team applies or declines it."""

    OPEN = "open"
    APPLIED = "applied"
    DECLINED = "declined"


class SuggestionAction(StrEnum):
    """What the team (or the Intel cell, declining) does with an open suggestion."""

    APPLY = "apply"
    DECLINE = "decline"


# Fields typed by hand, rather than filled by linking items.
VALUE_FIELD_KINDS: Final = (FieldKind.TEXT, FieldKind.ENUM, FieldKind.NUMBER)
# The gaps a team sees and waives itself; version gaps are the Intel lead's.
TEAM_GAP_SOURCES: Final = (GapSource.TEMPLATE, GapSource.RUBRIC)

# The `field_key` of an observable filed as general support rather than under a template field.
SUPPORT_FIELD_KEY: Final = ""


TITLE_MAX_CHARS: Final = 300
TEXT_MAX_CHARS: Final = 20_000
TEMPLATE_VALUE_MAX_CHARS: Final = 2000
