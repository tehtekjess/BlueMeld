"""Board routes for the ATT&CK catalog (tactics, techniques, and a team's use of each) and a
board's hypotheses."""

from __future__ import annotations

from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, Final

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and FastAPI turns a route's
# return annotation into its response model.
from typing_extensions import TypedDict

from ...core.models import AccessMode, ApiScope, Workspace
from ...core.principal import Principal, current_principal
from ...core.scoping import get_investigation, get_workspace, not_found
from ...db import get_db
from ...linkchart.models import Campaign
from ...linkchart.service import group_for_campaign
from ...serialize import iso, names_for
from ...ttp.assemble import ttp_ref
from ...ttp.models import ThreatActor, TTPReport, TTPStatus
from .. import service
from ..models import Hypothesis, Investigation, Tactic, Technique
from ..views import HypothesisOut, hypothesis_out

router = APIRouter()

CATALOG_LIMIT: Final = 2000
SUBTECHNIQUE_SEPARATOR: Final = "."


@router.get("/tactics", dependencies=[Depends(current_principal)])
def tactics(db: Session = Depends(get_db)) -> list[dict[str, str]]:
    """The ATT&CK tactics, in the matrix's column order."""
    return [
        {"id": t.id, "shortname": t.shortname, "name": t.name, "description": t.description}
        for t in db.scalars(select(Tactic).order_by(Tactic.order, Tactic.id)).all()
    ]


class TechniqueRow(TypedDict):
    """A technique in the catalog, with the team's TTP report counts when a workspace is given."""

    attack_id: str
    name: str
    tactics: list[str]
    is_subtechnique: bool
    parent_id: str | None
    gloss: str
    own_count: int
    sub_count: int


@dataclass
class TechniqueFilters:
    """What the catalog is narrowed to (`q`, `tactic`), and whose TTP reports it counts."""

    q: str | None = None
    tactic: str | None = None
    workspace_id: str | None = None
    actor_id: str | None = None
    campaign_id: str | None = None


@router.get("/techniques")
def techniques(
    filters: TechniqueFilters = Depends(),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> list[TechniqueRow]:
    """The ATT&CK catalog. With `workspace_id`, `own_count` counts that team's TTP reports per
    technique (withdrawn ones left out) and `sub_count` its reports on the technique's
    sub-techniques, narrowed to one threat actor's reports or one campaign's boards when asked,
    so the matrix shows which stages have evidence and which don't."""
    stmt = select(Technique)
    if filters.q:
        q = filters.q.lower()
        stmt = stmt.where(
            or_(
                func.lower(Technique.attack_id).contains(q, autoescape=True),
                func.lower(Technique.name).contains(q, autoescape=True),
            )
        )
    rows = list(db.scalars(stmt.order_by(Technique.attack_id).limit(CATALOG_LIMIT)).all())
    if filters.tactic:
        rows = [t for t in rows if filters.tactic in (t.tactics or [])]
    counts = _team_counts(db, p, filters, filters.workspace_id) if filters.workspace_id else {}
    sub_counts = _sub_counts(counts)
    return [
        {
            "attack_id": t.attack_id,
            "name": t.name,
            "tactics": t.tactics,
            "is_subtechnique": t.is_subtechnique,
            "parent_id": t.parent_id,
            "gloss": t.gloss,
            "own_count": counts.get(t.attack_id, 0),
            "sub_count": sub_counts.get(t.attack_id, 0),
        }
        for t in rows
    ]


def _team_counts(db: Session, p: Principal, filters: TechniqueFilters, workspace_id: str) -> dict[str | None, int]:
    """The team's live TTP reports per technique, for one actor or campaign when asked (a service
    account needs `reports:read`)."""
    ws = get_workspace(db, p, workspace_id, AccessMode.READ, scope=ApiScope.REPORTS_READ)
    where: list[ColumnElement[bool]] = [TTPReport.workspace_id == ws.id, TTPReport.status != TTPStatus.WITHDRAWN]
    if filters.actor_id:
        merged = set(db.scalars(select(ThreatActor.id).where(ThreatActor.merged_into_id == filters.actor_id)).all())
        where.append(TTPReport.threat_actor_id.in_({filters.actor_id} | merged))
    if filters.campaign_id:
        where.append(TTPReport.investigation_id.in_(_campaign_boards(db, p, ws, filters.campaign_id)))
    return dict(
        db.execute(select(TTPReport.attack_id, func.count()).where(*where).group_by(TTPReport.attack_id)).tuples().all()
    )


def _campaign_boards(db: Session, p: Principal, ws: Workspace, campaign_id: str) -> list[str]:
    """The boards of a campaign in the workspace, as today's chart groups them.

    Raises:
        HTTPException: 404 for a campaign outside the workspace or a caller outside the team.
    """
    camp = db.get(Campaign, campaign_id)
    if not camp or camp.workspace_id != ws.id or not p.in_workspace(ws.id):
        raise not_found("The campaign was not found")
    group = group_for_campaign(db, camp)
    return group["board_ids"] if group else list(camp.board_ids or [])


def _sub_counts(counts: dict[str | None, int]) -> dict[str, int]:
    """A report on a sub-technique (T1059.001) also counts toward its parent's row (T1059)."""
    sub_counts: dict[str, int] = {}
    for attack_id, n in counts.items():
        if attack_id and SUBTECHNIQUE_SEPARATOR in attack_id:
            parent = attack_id.split(SUBTECHNIQUE_SEPARATOR)[0]
            sub_counts[parent] = sub_counts.get(parent, 0) + n
    return sub_counts


class InvestigationBrief(TypedDict):
    """A board that reports a technique."""

    id: str
    number: int
    title: str
    status: str


class TechniqueOut(TypedDict):
    """A technique in full; with `workspace_id`, the team's boards and TTP reports on it."""

    attack_id: str
    name: str
    tactics: list[str]
    description: str
    detection: str
    gloss: str
    url: str
    is_subtechnique: bool
    parent_id: str | None
    subtechniques: list[dict[str, str]]
    own_investigations: list[InvestigationBrief]
    own_ttp_reports: list[dict[str, Any]]


@router.get("/techniques/{attack_id}")
def technique(
    attack_id: str,
    workspace_id: str | None = None,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> TechniqueOut:
    """One technique with its sub-techniques. With `workspace_id`, the team's live TTP reports
    on it or its sub-techniques, and the boards they come from."""
    t = db.get(Technique, attack_id.upper())
    if not t:
        raise not_found("The technique was not found")
    own, own_ttps = _team_use(db, p, t, workspace_id) if workspace_id else ([], [])
    subs = db.scalars(select(Technique).where(Technique.parent_id == t.attack_id).order_by(Technique.attack_id)).all()
    return {
        "attack_id": t.attack_id,
        "name": t.name,
        "tactics": t.tactics,
        "description": t.description,
        "detection": t.detection,
        "gloss": t.gloss,
        "url": t.url,
        "is_subtechnique": t.is_subtechnique,
        "parent_id": t.parent_id,
        "subtechniques": [{"attack_id": s.attack_id, "name": s.name} for s in subs],
        "own_investigations": own,
        "own_ttp_reports": own_ttps,
    }


def _team_use(
    db: Session, p: Principal, t: Technique, workspace_id: str
) -> tuple[list[InvestigationBrief], list[dict[str, Any]]]:
    """The team's boards and live TTP reports on the technique or its sub-techniques (a service
    account needs `reports:read`)."""
    ws = get_workspace(db, p, workspace_id, AccessMode.READ, scope=ApiScope.REPORTS_READ)
    rows = db.scalars(
        select(TTPReport)
        .where(
            TTPReport.workspace_id == ws.id,
            TTPReport.status != TTPStatus.WITHDRAWN,
            or_(TTPReport.attack_id == t.attack_id, TTPReport.attack_id.like(f"{t.attack_id}.%")),
        )
        .order_by(TTPReport.number)
    ).all()
    own_ttps = [ttp_ref(db, r) for r in rows]
    inv_ids = list(dict.fromkeys(r.investigation_id for r in rows))
    if not inv_ids:
        return [], own_ttps
    boards = db.scalars(select(Investigation).where(Investigation.id.in_(inv_ids)).order_by(Investigation.number)).all()
    return [{"id": i.id, "number": i.number, "title": i.title, "status": i.status} for i in boards], own_ttps


# ---- hypotheses ---------------------------------------------------------------------------


class HypothesisIn(BaseModel):
    """A hypothesis, optionally tied to a tactic or technique."""

    text: str
    tactic: str | None = None
    attack_id: str | None = None


class HypothesisListed(TypedDict):
    """A hypothesis on a board, with its author's name."""

    id: str
    text: str
    tactic: str | None
    attack_id: str | None
    author: str | None
    created_at: str


@router.get("/investigations/{inv_id}/hypotheses")
def list_hypotheses(
    inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[HypothesisListed]:
    """The board's hypotheses, oldest first."""
    inv = get_investigation(db, p, inv_id)
    rows = db.scalars(
        select(Hypothesis).where(Hypothesis.investigation_id == inv.id).order_by(Hypothesis.created_at, Hypothesis.id)
    ).all()
    names = names_for(db, [h.author_id for h in rows])
    return [
        {
            "id": h.id,
            "text": h.text,
            "tactic": h.tactic,
            "attack_id": h.attack_id,
            "author": names.get(h.author_id or ""),
            "created_at": iso(h.created_at),
        }
        for h in rows
    ]


@router.post("/investigations/{inv_id}/hypotheses", status_code=201)
def add_hypothesis(
    inv_id: str, body: HypothesisIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> HypothesisOut:
    """Add a hypothesis to the board (the team), with a hypothesis card on its stream."""
    inv = get_investigation(db, p, inv_id, AccessMode.TEAM)
    if not body.text.strip():
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Write the hypothesis")
    h = service.add_hypothesis(db, p, inv, body.text, tactic=body.tactic, attack_id=body.attack_id)
    db.commit()
    return hypothesis_out(h)
