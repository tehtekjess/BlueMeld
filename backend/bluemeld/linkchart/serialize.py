"""Serializers the chart and the campaign routes share: a campaign and its suspected actor."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime

from ..serialize import iso
from ..ttp.models import ThreatActor
from .models import Campaign, CampaignStatus, TheoryMode
from .scope import existed_at
from .shapes import CampaignAuthorOut, CampaignDraftOut, CampaignOut, ChartActor


def ser_actor(a: ThreatActor) -> ChartActor:
    """A threat actor as the chart names it."""
    return {"id": a.id, "name": a.name, "is_default": a.is_default}


def ser_campaign(
    c: Campaign,
    actors: Mapping[str, ChartActor] | None = None,
    at: datetime | None = None,
    names: Mapping[str, str] | None = None,
) -> CampaignOut:
    """A campaign as it stood at `at` (None: now): open until it was closed.

    Args:
        c: The campaign.
        actors: Threat actors by id; the campaign's suspected actor is looked up here.
        at: The chart's moment.
        names: People by user id: who named the campaign and wrote its theory.
    """
    closed = c.status == CampaignStatus.CLOSED and existed_at(c.closed_at, at)
    return {
        "id": c.id,
        "name": c.name,
        "confidence": c.confidence,
        "threat_actor": _actor(c, actors),
        "threat_actor_id": c.threat_actor_id,
        "status": "closed" if closed else "open",
        "closed_at": iso(c.closed_at) if closed else None,
        "board_ids": list(c.board_ids or []),
        "theory_mode": c.theory_mode,
        "theory_text": c.theory_text,
        "draft": _draft(c),
        "created_by": {"name": (names or {}).get(c.created_by or ""), "cell": c.created_cell},
        "theory_by": _theory_author(c, names or {}),
        "created_at": iso(c.created_at),
        "updated_at": iso(c.updated_at),
    }


def _actor(c: Campaign, actors: Mapping[str, ChartActor] | None) -> ChartActor | None:
    """The campaign's suspected actor, from the chart's actors."""
    return (actors or {}).get(c.threat_actor_id) if c.threat_actor_id else None


def _draft(c: Campaign) -> CampaignDraftOut:
    """The assistant's latest draft of the theory (or the outline), and whether one is coming."""
    return {
        "text": c.draft_text,
        "board_ids": list(c.draft_board_ids or []),
        "at": iso(c.draft_at),
        "source": c.draft_source,
        "pending": c.draft_pending,
    }


def _theory_author(c: Campaign, names: Mapping[str, str]) -> CampaignAuthorOut | None:
    """Who wrote the theory by hand, and for which cell; none while it is the assistant's draft."""
    if not c.theory_by or c.theory_mode != TheoryMode.OWN:
        return None
    return {"name": names.get(c.theory_by), "cell": c.theory_cell or "team"}
