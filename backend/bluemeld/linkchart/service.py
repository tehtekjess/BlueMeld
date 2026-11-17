"""The link chart: boards, the observables that connect them, how each board saw each observable,
links set by people, suggested links, and the connected groups (candidate campaigns).

`build_chart` puts the parts together: `connections` (what connects boards), `groups` (connected
groups and their campaigns), and `board_entries` (each board's theory, TTP reports and own IOCs).
IOCs only one board has are listed on that board instead of drawn, so the chart shows connections
rather than every indicator.

`at` rebuilds the chart as it stood then: boards opened by then, observables tagged by then,
links made by then, and campaigns and questions as they were."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.models import Workspace
from ..serialize import iso, names_for
from .board_entries import board_entries, chart_actors, chart_ttps, ttp_actor_ids
from .connections import (
    chart_edges,
    chart_relations,
    drawn_observables,
    ioc_candidates,
    iocs_by_board,
    load_tags,
    observable_entries,
    person_links,
    related_observables,
    suggested_links,
)
from .groups import attach_campaigns, connected_groups
from .models import Campaign, ChartPosition
from .questions import anchor_counts
from .scope import ChartScope, load_scope
from .serialize import ser_campaign
from .shapes import Chart, ChartEdge, ChartGroup, ChartLink, ChartPoint, ChartRange, ChartRelation


def build_chart(db: Session, ws: Workspace, at: datetime | None = None) -> Chart:
    """The team's link chart, now or as it stood at `at`."""
    scope = load_scope(db, ws, at)
    tags = load_tags(db, scope)
    shown = drawn_observables(db, scope, tags) | related_observables(db, scope, tags)
    suggestions = suggested_links(db, scope, tags)
    shown |= {s["observable_id"] for s in suggestions}
    edges = chart_edges(db, scope, tags, shown)
    relations = chart_relations(db, scope, shown)
    links = person_links(db, scope)
    groups = connected_groups(scope, shown, _pairs(edges, relations, links))
    campaigns = _campaigns(db, scope)
    attach_campaigns(scope, groups, campaigns)
    ttps = chart_ttps(db, scope)
    actors = chart_actors(db, ttp_actor_ids(ttps) | {c.threat_actor_id for c in campaigns if c.threat_actor_id})
    campaign_names = names_for(db, [c.created_by for c in campaigns] + [c.theory_by for c in campaigns])
    return {
        "at": iso(at),
        "range": _range(scope),
        "boards": board_entries(db, scope, ttps=ttps, actors=actors, iocs=iocs_by_board(tags, shown)),
        "observables": observable_entries(db, tags, shown),
        "edges": edges,
        "relations": relations,
        "links": links,
        "suggestions": suggestions,
        "ioc_candidates": ioc_candidates(tags),
        "groups": groups,
        "campaigns": [
            ser_campaign(c, actors, at, campaign_names) for c in sorted(campaigns, key=lambda c: (c.created_at, c.id))
        ],
        "questions": anchor_counts(db, ws.id, at),
        "positions": _positions(db, ws.id),
    }


def _pairs(
    edges: Sequence[ChartEdge], relations: Sequence[ChartRelation], links: Sequence[ChartLink]
) -> list[tuple[str, str]]:
    """What joins boards into groups: edges, relations between observables, and person links."""
    return (
        [(e["board"], e["observable"]) for e in edges]
        + [(r["from"], r["to"]) for r in relations]
        + [(lk["from"], lk["to"]) for lk in links]
    )


def _campaigns(db: Session, scope: ChartScope) -> list[Campaign]:
    """The workspace's campaigns that existed at the chart's moment."""
    rows = db.scalars(
        select(Campaign).where(Campaign.workspace_id == scope.ws.id).order_by(Campaign.created_at, Campaign.id)
    ).all()
    return [c for c in rows if scope.existed(c.created_at)]


def _range(scope: ChartScope) -> ChartRange:
    first = min((i.opened_at for i in scope.boards), default=None)
    last = max((i.last_activity_at for i in scope.boards), default=None)
    return {"first": iso(first), "last": iso(last)}


def _positions(db: Session, ws_id: str) -> dict[str, ChartPoint]:
    rows = db.scalars(select(ChartPosition).where(ChartPosition.workspace_id == ws_id)).all()
    return {r.node_id: {"x": r.x, "y": r.y} for r in rows}


def group_for_campaign(db: Session, c: Campaign) -> ChartGroup | None:
    """The campaign's connected group on today's chart."""
    ws = db.get(Workspace, c.workspace_id)
    assert ws is not None  # nosec B101  # a campaign is deleted with its workspace
    chart = build_chart(db, ws)
    return next((g for g in chart["groups"] if g["campaign_id"] == c.id), None)
