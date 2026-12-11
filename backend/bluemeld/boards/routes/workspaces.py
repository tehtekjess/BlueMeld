"""Board routes at the workspace level: the workspaces and teams a caller sees, a workspace's
board list and its filters, deconfliction before opening a board, opening one, and the
workspace's people."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import ColumnElement, Select, func, or_, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and FastAPI turns a route's
# return annotation into its response model.
from typing_extensions import TypedDict

from ...agents.coach import request_coach
from ...core import teams as team_codes
from ...core.markings import get_delivered_bulletin
from ...core.models import AccessMode, ApiScope, Membership, User, Workspace
from ...core.principal import Principal, current_principal
from ...core.scoping import (
    get_investigation,
    get_workspace,
    investigation_clause,
    visible_workspaces,
)
from ...core.teams import TeamOut
from ...db import get_db
from ...observables.models import InvestigationObservable, Observable
from ...plan import row_work as plan_work
from ...serialize import WorkspaceOut, ser_investigation, ser_workspace
from ...ttp.models import UNDER_REVIEW, TTPReport, TTPStatus
from .. import deconfliction, service
from ..extractor import extract_observables
from ..models import READ_ONLY_STATUSES, Investigation, LinkRelation
from ..views import BoardHeader, board_header, list_rows

router = APIRouter()

BOARD_LIST_LIMIT: Final = 1000
# The board list's `status` filter also takes these TTP report stages.
UNDER_REVIEW_FILTER: Final = "under_review"
TTP_STAGE_FILTERS: Final = frozenset({UNDER_REVIEW_FILTER, TTPStatus.RETURNED})


# ---- workspaces and teams -----------------------------------------------------------------


@router.get("/workspaces")
def list_workspaces(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[WorkspaceOut]:
    """The workspaces the caller may see, by name."""
    return [ser_workspace(w) for w in visible_workspaces(db, p)]


@router.get("/teams")
def list_teams(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[TeamOut]:
    """Each team's name, report code, and colour, for the team badges next to report keys.
    Management, the Intel cell, Gold, and admins see every team; team members see their own."""
    rows = db.scalars(
        select(Workspace).where(Workspace.org_id == p.org_id).order_by(Workspace.created_at, Workspace.id)
    ).all()
    colors = {w.id: i for i, w in enumerate(rows)}
    if not (p.is_management or p.is_intel or p.is_gold or p.is_admin):
        mine = {w.id for w in visible_workspaces(db, p)}
        rows = [w for w in rows if w.id in mine]
    return [team_codes.ser_team(w, colors[w.id]) for w in rows]


# ---- the board list -----------------------------------------------------------------------


@dataclass
class InvestigationFilters:
    """The board list's filters, all optional. `status` is a comma-separated list of board
    statuses and the TTP report stages `under_review` and `returned`; `host` matches part of an
    observable's value; `q` part of the title or summary; `from` and `to` bound the opening time."""

    status: str | None = None
    technique: str | None = None
    host: str | None = None
    q: str | None = None
    date_from: datetime | None = Query(None, alias="from")
    date_to: datetime | None = Query(None, alias="to")
    include_closed: bool = True


_Narrowing = Callable[[Select[tuple[Investigation]], InvestigationFilters], Select[tuple[Investigation]]]


def _boards_with_reports(*where: ColumnElement[bool]) -> Select[tuple[str]]:
    return select(TTPReport.investigation_id).where(*where)


def _by_status(stmt: Select[tuple[Investigation]], f: InvestigationFilters) -> Select[tuple[Investigation]]:
    if not f.status:
        return stmt
    codes = set(f.status.split(","))
    conds: list[ColumnElement[bool]] = []
    plain = codes - TTP_STAGE_FILTERS
    if plain:
        conds.append(Investigation.status.in_(plain))
    if UNDER_REVIEW_FILTER in codes:
        conds.append(Investigation.id.in_(_boards_with_reports(TTPReport.status.in_(UNDER_REVIEW))))
    if TTPStatus.RETURNED in codes:
        conds.append(Investigation.id.in_(_boards_with_reports(TTPReport.status == TTPStatus.RETURNED)))
    return stmt.where(or_(*conds))


def _by_closed(stmt: Select[tuple[Investigation]], f: InvestigationFilters) -> Select[tuple[Investigation]]:
    return stmt if f.include_closed else stmt.where(Investigation.status.notin_(READ_ONLY_STATUSES))


def _by_technique(stmt: Select[tuple[Investigation]], f: InvestigationFilters) -> Select[tuple[Investigation]]:
    """Boards with a live TTP report on the technique or one of its sub-techniques."""
    if not f.technique:
        return stmt
    attack_id = f.technique.upper()
    reports = _boards_with_reports(
        or_(TTPReport.attack_id == attack_id, TTPReport.attack_id.startswith(f"{attack_id}.", autoescape=True)),
        TTPReport.status != TTPStatus.WITHDRAWN,
    )
    return stmt.where(Investigation.id.in_(reports))


def _by_host(stmt: Select[tuple[Investigation]], f: InvestigationFilters) -> Select[tuple[Investigation]]:
    if not f.host:
        return stmt
    boards = (
        select(InvestigationObservable.investigation_id)
        .join(Observable, Observable.id == InvestigationObservable.observable_id)
        .where(func.lower(Observable.value).contains(f.host.lower(), autoescape=True))
    )
    return stmt.where(Investigation.id.in_(boards))


def _by_text(stmt: Select[tuple[Investigation]], f: InvestigationFilters) -> Select[tuple[Investigation]]:
    if not f.q:
        return stmt
    q = f.q.lower()
    return stmt.where(
        or_(
            func.lower(Investigation.title).contains(q, autoescape=True),
            func.lower(Investigation.summary).contains(q, autoescape=True),
        )
    )


def _by_dates(stmt: Select[tuple[Investigation]], f: InvestigationFilters) -> Select[tuple[Investigation]]:
    if f.date_from:
        stmt = stmt.where(Investigation.opened_at >= f.date_from)
    if f.date_to:
        stmt = stmt.where(Investigation.opened_at <= f.date_to)
    return stmt


_NARROWINGS: Final[tuple[_Narrowing, ...]] = (_by_status, _by_closed, _by_technique, _by_host, _by_text, _by_dates)


@router.get("/workspaces/{ws_id}/investigations")
def list_investigations(
    ws_id: str,
    filters: InvestigationFilters = Depends(),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    """A workspace's boards the caller may read, most recently active first (at most 1,000), each
    with its counts, members, open action requests and TTP report counts."""
    ws = get_workspace(db, p, ws_id, AccessMode.READ, scope=ApiScope.REPORTS_READ)
    stmt = select(Investigation).where(Investigation.workspace_id == ws.id, investigation_clause(p))
    for narrow in _NARROWINGS:
        stmt = narrow(stmt, filters)
    invs = db.scalars(
        stmt.order_by(Investigation.last_activity_at.desc(), Investigation.id.desc()).limit(BOARD_LIST_LIMIT)
    ).all()
    return list_rows(db, list(invs))


# ---- opening a board ----------------------------------------------------------------------


class DeconflictIn(BaseModel):
    """The board about to be opened: its title, summary and any pasted text."""

    title: str = ""
    summary: str = ""
    text: str = ""


class DeconflictMatch(TypedDict):
    """A board the new one may duplicate, and why (`observables`, `text`, or both)."""

    investigation: dict[str, Any]
    shared_observables: list[str]
    similarity: float
    reason: str


@router.post("/workspaces/{ws_id}/investigations/deconflict")
def deconflict(
    ws_id: str, body: DeconflictIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[DeconflictMatch]:
    """Boards in the workspace that a new board may duplicate, best first: those sharing an
    observable found in the text, and those with a similar title or narrative."""
    ws = get_workspace(db, p, ws_id, AccessMode.MEMBER)
    names = service.known_names(db, ws.id)
    found = extract_observables(
        f"{body.title}\n{body.summary}\n{body.text}", names.hosts, internal_domains=names.internal_domains
    )
    matches = deconfliction.find_matches(
        db, ws.id, title=body.title, narrative=body.summary, observables=[(f.type, f.value) for f in found]
    )
    return [
        {
            "investigation": ser_investigation(m["investigation"]),
            "shared_observables": m["shared_observables"],
            "similarity": m["similarity"],
            "reason": m["reason"],
        }
        for m in matches
    ]


class CreateInvestigationIn(BaseModel):
    """A new board. Only the title is required; `link_to` links it to another board at once,
    `plan_question_id` to the question on the team's plan that it works, and `plan_row_id` to the
    technical question it works, and that one's question."""

    title: str
    origin: str = "observation"
    origin_detail: str | None = None
    summary: str = ""
    hypothesis: str | None = None
    first_note: str | None = None
    bulletin_id: str | None = None
    link_to: str | None = None
    link_relation: str = "related"
    plan_question_id: str | None = None
    plan_row_id: str | None = None


@router.post("/workspaces/{ws_id}/investigations", status_code=201)
def create_investigation(
    ws_id: str, body: CreateInvestigationIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> BoardHeader:
    """Open a board in the workspace. The coach is told about it, and it is linked to `link_to`
    when given, and to the question on the team's plan that `plan_question_id` names, or the
    technical question that `plan_row_id` does (404 when it is not on it). Returns the new board's
    header. A `bulletin_id` must name a bulletin the team received (404 otherwise) that has no board
    here yet (409; `POST /bulletins/{id}/start-investigation` opens that board)."""
    ws = get_workspace(db, p, ws_id, AccessMode.MEMBER)
    if body.bulletin_id:
        get_delivered_bulletin(db, p, body.bulletin_id, ws.id)
        service.require_no_board_from(db, ws, body.bulletin_id)
    inv = service.create_investigation(
        db,
        p,
        ws,
        body.title,
        origin=body.origin,
        summary=body.summary,
        origin_detail=body.origin_detail,
        bulletin_id=body.bulletin_id,
        hypothesis=body.hypothesis,
        first_note=body.first_note,
    )
    request_coach(db, p, inv, "open")
    if body.link_to:
        other = get_investigation(db, p, body.link_to, AccessMode.TEAM)
        service.add_link(db, p, inv, other, relation=body.link_relation or LinkRelation.RELATED)
    plan_work.start_from(db, p, ws, inv, question_id=body.plan_question_id, row_id=body.plan_row_id)
    db.commit()
    return board_header(db, p, inv)


# ---- people -------------------------------------------------------------------------------


class Person(TypedDict):
    """Someone in the workspace, with their roles there."""

    user_id: str
    name: str
    roles: list[str]


@router.get("/workspaces/{ws_id}/people")
def workspace_people(
    ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[Person]:
    """The workspace's active people and their roles there, by name. Service accounts need
    reports:read."""
    ws = get_workspace(db, p, ws_id, AccessMode.READ, scope=ApiScope.REPORTS_READ)
    rows = db.execute(
        select(Membership, User)
        .join(User, User.id == Membership.user_id)
        .where(Membership.workspace_id == ws.id, User.active.is_(True))
    ).all()
    people: dict[str, Person] = {}
    for m, u in rows:
        person = people.setdefault(u.id, {"user_id": u.id, "name": u.display_name, "roles": []})
        person["roles"].append(m.role)
    for person in people.values():
        person["roles"].sort()
    return sorted(people.values(), key=lambda d: (d["name"].lower(), d["user_id"]))
