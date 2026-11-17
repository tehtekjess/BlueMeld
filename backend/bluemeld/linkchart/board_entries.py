"""The boards on the link chart: each one's status at the chart's moment, its theory (the written
assessment, else the latest hypothesis), its TTP reports with their suspected actors, and the IOCs
only it has."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final, Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Hypothesis, Investigation, InvestigationStatus
from ..serialize import iso, names_for
from ..ttp.assemble import key_for, technique_refs
from ..ttp.models import ThreatActor, TTPReport, TTPStatus
from .scope import ChartScope
from .serialize import ser_actor
from .shapes import BoardIOC, BoardTTP, ChartActor, ChartBoard, ChartTTP

MAX_IOCS_HERE: Final = 25


def chart_ttps(db: Session, scope: ChartScope) -> dict[str, list[ChartTTP]]:
    """Each board's TTP reports by the chart's moment (withdrawn ones left out), by report number."""
    ttps: dict[str, list[ChartTTP]] = defaultdict(list)
    if not scope.board_ids:
        return ttps
    rows = db.scalars(
        select(TTPReport)
        .where(TTPReport.investigation_id.in_(scope.board_ids), TTPReport.status != TTPStatus.WITHDRAWN)
        .order_by(TTPReport.number)
    ).all()
    # One query for every report's technique, not one a report.
    techniques = technique_refs(db, (t.attack_id for t in rows))
    for t in rows:
        if scope.existed(t.created_at):
            ttps[t.investigation_id].append(_chart_ttp(db, scope, t, techniques))
    return ttps


def _chart_ttp(db: Session, scope: ChartScope, t: TTPReport, techniques: Mapping[str, dict[str, Any]]) -> ChartTTP:
    tech = techniques.get(t.attack_id or "")
    return {
        "id": t.id,
        "key": key_for(db, t, scope.ws),
        "attack_id": t.attack_id,
        "technique": tech["name"] if tech else None,
        "tactic": t.tactic,
        "status": t.status,
        "threat_actor_id": t.threat_actor_id,
    }


def ttp_actor_ids(ttps: Mapping[str, Sequence[ChartTTP]]) -> set[str]:
    """The suspected actors of the boards' TTP reports."""
    return {x["threat_actor_id"] for entries in ttps.values() for x in entries if x["threat_actor_id"]}


def chart_actors(db: Session, actor_ids: Iterable[str]) -> dict[str, ChartActor]:
    """The threat actors, by id."""
    ids = set(actor_ids)
    if not ids:
        return {}
    return {a.id: ser_actor(a) for a in db.scalars(select(ThreatActor).where(ThreatActor.id.in_(ids))).all()}


@dataclass(frozen=True)
class _Lookups:
    """What the board entries draw on, loaded once for all of them."""

    at: datetime | None
    hypotheses: Mapping[str, Hypothesis]  # each board's latest, by the chart's moment
    owners: Mapping[str, str]  # who opened each board, by user id
    ttps: Mapping[str, Sequence[ChartTTP]]
    actors: Mapping[str, ChartActor]
    iocs: Mapping[str, Sequence[BoardIOC]]


def board_entries(
    db: Session,
    scope: ChartScope,
    *,
    ttps: Mapping[str, Sequence[ChartTTP]],
    actors: Mapping[str, ChartActor],
    iocs: Mapping[str, Sequence[BoardIOC]],
) -> list[ChartBoard]:
    """The chart's boards, by number.

    Args:
        db: The session; nothing is written.
        scope: The chart's boards and moment.
        ttps: Each board's TTP reports (`chart_ttps`).
        actors: Threat actors by id, for the TTP reports' suspected actors.
        iocs: The IOCs only one board has, by board (`connections.iocs_by_board`).
    """
    lookups = _Lookups(
        at=scope.at,
        hypotheses=_latest_hypotheses(db, scope),
        owners=names_for(db, [i.opened_by for i in scope.boards]),
        ttps=ttps,
        actors=actors,
        iocs=iocs,
    )
    return [_board_entry(inv, lookups) for inv in sorted(scope.boards, key=lambda i: i.number)]


def _latest_hypotheses(db: Session, scope: ChartScope) -> dict[str, Hypothesis]:
    if not scope.board_ids:
        return {}
    rows = db.scalars(
        select(Hypothesis)
        .where(Hypothesis.investigation_id.in_(scope.board_ids))
        .order_by(Hypothesis.created_at, Hypothesis.id)
    ).all()
    return {h.investigation_id: h for h in rows if scope.existed(h.created_at)}


def _board_entry(inv: Investigation, lookups: _Lookups) -> ChartBoard:
    status = _status_at(inv, lookups.at)
    theory, source = _theory(inv, lookups.hypotheses.get(inv.id), lookups.at)
    return {
        "id": inv.id,
        "number": inv.number,
        "title": inv.title,
        "status": status,
        "origin": inv.origin,
        "opened_at": iso(inv.opened_at),
        "opened_by": lookups.owners.get(inv.opened_by or ""),
        "last_activity_at": iso(inv.last_activity_at),
        "closed_at": iso(inv.closed_at) if status == InvestigationStatus.CLOSED else None,
        "theory": theory,
        "theory_source": source,
        "confidence": inv.assessment_confidence,
        "ttps": [_board_ttp(x, lookups.actors) for x in lookups.ttps.get(inv.id, [])],
        "iocs_here": sorted(lookups.iocs.get(inv.id, []), key=lambda o: (o["type"], o["value"]))[:MAX_IOCS_HERE],
    }


def _board_ttp(x: ChartTTP, actors: Mapping[str, ChartActor]) -> BoardTTP:
    """A board's TTP report as the chart sends it: its suspected actor in place of the actor's id."""
    return {
        "id": x["id"],
        "key": x["key"],
        "attack_id": x["attack_id"],
        "technique": x["technique"],
        "tactic": x["tactic"],
        "status": x["status"],
        "threat_actor": actors.get(x["threat_actor_id"] or ""),
    }


def _status_at(inv: Investigation, at: datetime | None) -> str:
    """The board's status now, or as it was at `at` (open until it was closed)."""
    if at is None:
        return inv.status
    return InvestigationStatus.CLOSED if inv.closed_at and inv.closed_at <= at else InvestigationStatus.OPEN


def _theory(
    inv: Investigation, latest: Hypothesis | None, at: datetime | None
) -> tuple[str, Literal["assessment", "hypothesis"] | None]:
    """The board's theory and where it comes from: today's written assessment, else the latest
    hypothesis by the chart's moment."""
    if at is None and (inv.assessment or "").strip():
        return inv.assessment.strip(), "assessment"
    if latest is not None:
        return latest.text, "hypothesis"
    return "", None
