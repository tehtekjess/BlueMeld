"""TTP report authoring routes: a board's and a team's reports, Report as TTP, reading and editing
a report, its links (systems, observables, evidence, events), and technique hints for a board."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated, Any, Final

from fastapi import APIRouter, Body, Depends
from pydantic import BaseModel
from sqlalchemy import ColumnElement, or_, select
from sqlalchemy.orm import Session

from ...agents.coach import coach_mode
from ...core.models import AccessMode, ApiScope
from ...core.principal import Principal, current_principal
from ...core.scoping import get_investigation, get_ttp_report, get_workspace, require, ttp_report_clause
from ...db import get_db
from .. import links, service
from ..assemble import report_for
from ..hints import technique_hints as hints_for
from ..models import TTPReport, TTPStatus
from ..rows import report_rows

router = APIRouter(prefix="/v1", tags=["ttp"])

# The most reports a team's list returns.
WORKSPACE_LIST_LIMIT: Final = 1000


@router.get("/investigations/{inv_id}/ttp-reports")
def board_ttp_reports(
    inv_id: str,
    include_withdrawn: bool = False,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    """The board's TTP reports in number order, for its team, the Intel cell, and API clients.
    Withdrawn reports are left out unless `include_withdrawn` is set."""
    inv = get_investigation(db, p, inv_id)
    require(p.in_workspace(inv.workspace_id) or p.is_intel or p.is_client, "TTP reports are for the team and Intel")
    stmt = select(TTPReport).where(TTPReport.investigation_id == inv.id)
    if not include_withdrawn:
        stmt = stmt.where(TTPReport.status != TTPStatus.WITHDRAWN)
    return report_rows(db, list(db.scalars(stmt.order_by(TTPReport.number)).all()))


class CreateIn(BaseModel):
    """Report as TTP: the technique and what the report is made from."""

    attack_id: str | None = None
    tactic: str | None = None
    title: str | None = None
    behavior: str | None = None
    confidence: str | None = None
    threat_actor_id: str | None = None
    event_ids: list[str] = []
    card_ids: list[str] = []


@router.post("/investigations/{inv_id}/ttp-reports", status_code=201)
def create_ttp(
    inv_id: str, body: CreateIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Report as TTP: from the selected events and cards, autofilled against the technique's
    template."""
    inv = get_investigation(db, p, inv_id, AccessMode.TEAM)
    t = service.create(db, p, inv, body.model_dump())
    db.commit()
    return report_for(db, p, t)


@dataclass(frozen=True)
class WorkspaceReportFilter:
    """Which of a team's reports to list."""

    status: str | None = None  # comma-separated statuses
    actor_id: str | None = None
    attack_id: str | None = None
    include_withdrawn: bool = True


def _filter_clauses(f: WorkspaceReportFilter) -> list[ColumnElement[bool]]:
    clauses: list[ColumnElement[bool]] = []
    if not f.include_withdrawn:
        clauses.append(TTPReport.status != TTPStatus.WITHDRAWN)
    if f.status:
        clauses.append(TTPReport.status.in_(f.status.split(",")))
    if f.actor_id:
        clauses.append(TTPReport.threat_actor_id == f.actor_id)
    if f.attack_id:
        aid = f.attack_id.upper()
        clauses.append(or_(TTPReport.attack_id == aid, TTPReport.attack_id.startswith(f"{aid}.", autoescape=True)))
    return clauses


@router.get("/workspaces/{ws_id}/ttp-reports")
def workspace_ttp_reports(
    ws_id: str,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
    filters: Annotated[WorkspaceReportFilter, Depends()],
) -> list[dict[str, Any]]:
    """The team's TTP reports, newest first. `attack_id` also matches its sub-techniques; the
    technique page passes `include_withdrawn=false` so it counts what the ATT&CK matrix counts."""
    ws = get_workspace(db, p, ws_id, AccessMode.READ, scope=ApiScope.REPORTS_READ)
    stmt = select(TTPReport).where(TTPReport.workspace_id == ws.id, ttp_report_clause(p), *_filter_clauses(filters))
    return report_rows(db, list(db.scalars(stmt.order_by(TTPReport.number.desc()).limit(WORKSPACE_LIST_LIMIT)).all()))


@router.get("/ttp-reports/{ttp_id}")
def get_ttp(ttp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    """A TTP report in full, shaped for its team, the Intel cell, or an API client."""
    return report_for(db, p, get_ttp_report(db, p, ttp_id))


@router.patch("/ttp-reports/{ttp_id}")
def patch_ttp(
    ttp_id: str,
    body: dict[str, Any] = Body(...),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Edit a report's fields within the caller's ownership zone: the team while it is a draft or
    returned, the Intel cell (attribution, assessment, TLP) during review."""
    t = get_ttp_report(db, p, ttp_id)
    service.update(db, p, t, body)
    db.commit()
    return report_for(db, p, t)


class SystemsIn(BaseModel):
    """The report's systems, replacing the current ones."""

    systems: list[dict[str, Any]]  # [{system_id | type+value, role}]


@router.put("/ttp-reports/{ttp_id}/systems")
def put_systems(
    ttp_id: str, body: SystemsIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Replace the systems the report names, each by id or by identifier, in a role."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.TEAM)
    links.set_systems(db, p, t, body.systems)
    db.commit()
    return report_for(db, p, t)


class ObservableIn(BaseModel):
    """An observable to file on the report: an existing one by id, or a type and value to confirm."""

    observable_id: str | None = None
    type: str | None = None
    subtype: str | None = None
    value: str | None = None
    field_key: str = ""
    ioc: bool = False


@router.post("/ttp-reports/{ttp_id}/observables")
def add_observable(
    ttp_id: str, body: ObservableIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """File an observable under a template field (`field_key`), or as general support."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.TEAM)
    links.add_observable(db, p, t, body.model_dump())
    db.commit()
    return report_for(db, p, t)


@router.delete("/ttp-reports/{ttp_id}/observables/{obs_id}")
def remove_observable(
    ttp_id: str,
    obs_id: str,
    *,
    field_key: str | None = None,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Unfile an observable: from one field (`field_key`) or from the whole report."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.TEAM)
    links.remove_observable(db, p, t, obs_id, field_key=field_key)
    db.commit()
    return report_for(db, p, t)


class IdIn(BaseModel):
    """The id of an item to link."""

    id: str


@router.post("/ttp-reports/{ttp_id}/evidence")
def add_evidence(
    ttp_id: str, body: IdIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Link an evidence item from any board in the workspace."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.TEAM)
    links.add_evidence(db, p, t, body.id)
    db.commit()
    return report_for(db, p, t)


@router.delete("/ttp-reports/{ttp_id}/evidence/{ev_id}")
def remove_evidence(
    ttp_id: str, ev_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Unlink an evidence item."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.TEAM)
    links.remove_evidence(db, p, t, ev_id)
    db.commit()
    return report_for(db, p, t)


@router.post("/ttp-reports/{ttp_id}/events")
def add_event(
    ttp_id: str, body: IdIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Cite an event from any board in the workspace, with its evidence, systems, and time."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.TEAM)
    links.add_event(db, p, t, body.id)
    db.commit()
    return report_for(db, p, t)


@router.delete("/ttp-reports/{ttp_id}/events/{event_id}")
def remove_event(
    ttp_id: str, event_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Stop citing an event."""
    t = get_ttp_report(db, p, ttp_id, AccessMode.TEAM)
    links.remove_event(db, p, t, event_id)
    db.commit()
    return report_for(db, p, t)


def _ids(csv: str | None) -> list[str] | None:
    """Comma-separated ids from a query parameter; None for none."""
    return [i for i in (csv or "").split(",") if i] or None


@router.get("/investigations/{inv_id}/technique-hints")
def technique_hints(
    inv_id: str,
    *,
    event_ids: str | None = None,
    card_ids: str | None = None,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    """Template-seeded rules over the selected events and cards (comma-separated ids), or the
    whole board; none in training mode."""
    inv = get_investigation(db, p, inv_id, AccessMode.TEAM)
    return hints_for(db, inv, coach_mode(db, inv), event_ids=_ids(event_ids), card_ids=_ids(card_ids))
