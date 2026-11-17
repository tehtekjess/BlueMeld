"""Action requests across the four roles: the team raises and resubmits, the Intel cell endorses,
returns or declines, Management (or an external stage holding actions:approve) approves or
denies, and the executor groups record the outcome of their tasks."""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from ...core.models import ApiScope
from ...core.principal import Principal, current_principal
from ...core.scoping import get_investigation, reads_whole_board, require, require_scope
from ...db import get_db
from .. import access, decisions, execution, service
from ..authority import AuthorityIn
from ..models import MANAGEMENT_STATUSES, TASK_STATUSES, ActionRequest, ActionStatus, Urgency
from ..views import ALL_STATUSES, ActionRequestOut, ser_ar, ser_requests

router = APIRouter()


class RaiseIn(BaseModel):
    """A new action request: a catalog entry (by id or key), the target, and the case for it."""

    action_type_id: str | None = None
    action_key: str | None = None
    target: str = ""
    target_system_id: str | None = None
    target_observable_id: str | None = None
    ttp_report_id: str | None = None
    scope: str = ""
    justification: str = ""
    evidence_ids: list[str] = []
    urgency: str = "routine"
    remediation_id: str | None = None


class ResubmitIn(BaseModel):
    """What the team changes before resubmitting a returned request; omitted fields stay."""

    target: str | None = None
    target_system_id: str | None = None
    target_observable_id: str | None = None
    scope: str | None = None
    justification: str | None = None
    evidence_ids: list[str] | None = None
    urgency: str | None = None
    note: str | None = None


class NoteIn(BaseModel):
    """A decision's note."""

    note: str = ""


class ApproveIn(BaseModel):
    """An approval, with a narrower scope when it differs from the request's, and whose authority it
    rests on (Management's own when left out, unless the action needs the customer's)."""

    approved_scope: str | None = None
    note: str = ""
    authority: AuthorityIn | None = None


class OutcomeIn(BaseModel):
    """What the executor group did, or what went wrong."""

    outcome: str = ""


def _shows_evidence(p: Principal, ar: ActionRequest) -> bool:
    """Whether a person gets the request's evidence with it: its team and the Intel cell always,
    Management once the request is in its queues (endorsed to it, or decided since), and an urgent
    one from the moment it is raised (`models.cited_for_management`)."""
    if p.is_intel or p.in_workspace(ar.workspace_id):
        return True
    waiting = ar.status == ActionStatus.RAISED and ar.urgency == Urgency.URGENT
    return p.is_management and (ar.status in MANAGEMENT_STATUSES or waiting)


def _with_status(stmt: Select[tuple[ActionRequest]], status: str) -> Select[tuple[ActionRequest]]:
    """Filter a queue by its comma-separated `status`, unless it asks for all of them."""
    if status == ALL_STATUSES:
        return stmt
    return stmt.where(ActionRequest.status.in_(status.split(",")))


# ---- team ---------------------------------------------------------------------------------


@router.post("/investigations/{inv_id}/action-requests", status_code=201)
def raise_request(
    inv_id: str, body: RaiseIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> ActionRequestOut:
    """Raise an action request from the board (the team). It goes to the Intel cell to endorse."""
    inv = get_investigation(db, p, inv_id, "team")
    ar = service.raise_request(db, p, inv, body.model_dump())
    db.commit()
    return ser_ar(db, ar, include_evidence=True)


@router.get("/investigations/{inv_id}/action-requests")
def board_requests(
    inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[ActionRequestOut]:
    """The board's action requests, newest first. Gold and executors, who read a board only for a
    question or a task, list only their tasks: approved, executed or failed, in their groups."""
    inv = get_investigation(db, p, inv_id)
    stmt = select(ActionRequest).where(ActionRequest.investigation_id == inv.id)
    if not reads_whole_board(p, inv):
        stmt = stmt.where(
            ActionRequest.status.in_(TASK_STATUSES), ActionRequest.executor_group.in_(list(p.executor_groups))
        )
    rows = db.scalars(stmt.order_by(ActionRequest.raised_at.desc(), ActionRequest.id.desc())).all()
    return ser_requests(db, rows, p.org_id)


@router.get("/action-requests/{ar_id}")
def get_request(
    ar_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> ActionRequestOut:
    """One action request; the team and the Intel cell also get its evidence, and Management once
    the request is in its queues."""
    ar = access.get_request(db, p, ar_id)
    return ser_ar(db, ar, include_evidence=_shows_evidence(p, ar))


@router.patch("/action-requests/{ar_id}")
def resubmit(
    ar_id: str, body: ResubmitIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> ActionRequestOut:
    """Resubmit a returned request with what the Intel cell asked for (the team)."""
    ar = access.get_request(db, p, ar_id)
    require(p.in_workspace(ar.workspace_id), "Only the team can resubmit")
    service.resubmit(db, p, ar, body.model_dump(exclude_unset=True))
    db.commit()
    return ser_ar(db, ar, include_evidence=True)


# ---- Intel --------------------------------------------------------------------------------


@router.get("/intel/action-requests")
def intel_requests(
    status: str = "raised", p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[ActionRequestOut]:
    """The Intel cell's queue: requests in the given states (comma-separated, or `all`), urgent first."""
    require(p.is_intel, "Only the Intel cell can do this")
    stmt = _with_status(select(ActionRequest).where(ActionRequest.org_id == p.org_id), status)
    rows = db.scalars(stmt.order_by(ActionRequest.urgency.desc(), ActionRequest.raised_at, ActionRequest.id)).all()
    return ser_requests(db, rows, p.org_id, include_evidence=True)


@router.post("/action-requests/{ar_id}/endorse")
def endorse(
    ar_id: str,
    body: NoteIn = Body(default=NoteIn()),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> ActionRequestOut:
    """Endorse a raised request (the Intel cell); it goes to Management."""
    ar = access.get_request(db, p, ar_id)
    require(p.is_intel, "Only the Intel cell can do this")
    decisions.endorse(db, p, ar, body.note)
    db.commit()
    return ser_ar(db, ar)


@router.post("/action-requests/{ar_id}/return")
def intel_return(
    ar_id: str, body: NoteIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> ActionRequestOut:
    """Return a raised request to the team for more evidence (the Intel cell); the note says what."""
    ar = access.get_request(db, p, ar_id)
    require(p.is_intel, "Only the Intel cell can do this")
    decisions.intel_return(db, p, ar, body.note)
    db.commit()
    return ser_ar(db, ar)


@router.post("/action-requests/{ar_id}/decline")
def decline(
    ar_id: str,
    body: NoteIn = Body(default=NoteIn()),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> ActionRequestOut:
    """Decline a raised or returned request (the Intel cell)."""
    ar = access.get_request(db, p, ar_id)
    require(p.is_intel, "Only the Intel cell can do this")
    decisions.decline(db, p, ar, body.note)
    db.commit()
    return ser_ar(db, ar)


# ---- Management (or an external stage holding actions:approve) ----------------------------


@router.get("/management/action-requests")
def mgmt_requests(
    status: str = "endorsed", p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[ActionRequestOut]:
    """Management's queue: requests in the given states (comma-separated, or `all`), urgent and
    newest first, with their evidence once the Intel cell endorsed them. A service account sees its
    own workspaces only, each request with its evidence."""
    require(access.may_approve(db, p), "Only Management can do this")
    stmt = select(ActionRequest).where(ActionRequest.org_id == p.org_id)
    if p.is_client and p.client_workspaces is not None:
        stmt = stmt.where(ActionRequest.workspace_id.in_(list(p.client_workspaces)))
    stmt = _with_status(stmt, status)
    rows = db.scalars(
        stmt.order_by(ActionRequest.urgency.desc(), ActionRequest.raised_at.desc(), ActionRequest.id.desc())
    ).all()
    out = ser_requests(db, rows, p.org_id, include_evidence=True)
    for d, ar in zip(out, rows, strict=True):
        if not (p.is_client or _shows_evidence(p, ar)):
            d.pop("evidence", None)
    return out


@router.post("/action-requests/{ar_id}/approve")
def approve(
    ar_id: str,
    body: ApproveIn = Body(default=ApproveIn()),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> ActionRequestOut:
    """Approve an endorsed request (Management, or an approving service account), or as the Intel
    lead an urgent one not yet endorsed, maybe with a narrower scope, on the authority it names; it
    goes to its executor group."""
    ar = access.get_request(db, p, ar_id)
    fast_lane = access.approves_in_fast_lane(db, p, ar)
    require(fast_lane or access.may_approve(db, p), access.why_not_approve(db, p, ar))
    approval = decisions.Approval(body.approved_scope, body.note, body.authority, fast_lane)
    decisions.approve(db, p, ar, approval)
    db.commit()
    return ser_ar(db, ar)


@router.post("/action-requests/{ar_id}/deny")
def deny(
    ar_id: str,
    body: NoteIn = Body(default=NoteIn()),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> ActionRequestOut:
    """Deny an endorsed request."""
    ar = access.get_request(db, p, ar_id)
    require(access.may_approve(db, p), "Management decides action requests")
    decisions.deny(db, p, ar, body.note)
    db.commit()
    return ser_ar(db, ar)


# ---- executor groups ----------------------------------------------------------------------


@router.get("/gold/tasks")
def gold_tasks(
    status: str = "approved", p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[ActionRequestOut]:
    """The tasks routed to the caller's executor groups, urgent first; `all` lists approved,
    executed and failed ones. A task is only ever one of those: other states in `status` (a request
    not yet approved) list nothing."""
    require(p.is_gold or bool(p.executor_groups), "Only the Gold team can do this")
    wanted = TASK_STATUSES if status == ALL_STATUSES else [s for s in status.split(",") if s in TASK_STATUSES]
    stmt = select(ActionRequest).where(
        ActionRequest.org_id == p.org_id,
        ActionRequest.executor_group.in_(list(p.executor_groups)),
        ActionRequest.status.in_(wanted),
    )
    rows = db.scalars(stmt.order_by(ActionRequest.urgency.desc(), ActionRequest.decided_at, ActionRequest.id)).all()
    return ser_requests(db, rows, p.org_id)


@router.post("/gold/tasks/{ar_id}/executed")
def task_executed(
    ar_id: str, body: OutcomeIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> ActionRequestOut:
    """Record that an approved task was carried out: a containment event goes on the board. A
    service account needs actions:execute."""
    ar = access.get_request(db, p, ar_id)
    require_scope(p, ApiScope.ACTIONS_EXECUTE)
    execution.mark_executed(db, p, ar, body.outcome)
    db.commit()
    return ser_ar(db, ar)


@router.post("/gold/tasks/{ar_id}/failed")
def task_failed(
    ar_id: str, body: OutcomeIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> ActionRequestOut:
    """Record that an approved task failed; the outcome must say what happened. A service account
    needs actions:execute."""
    ar = access.get_request(db, p, ar_id)
    require_scope(p, ApiScope.ACTIONS_EXECUTE)
    if not body.outcome.strip():
        raise HTTPException(422, "Record what happened")
    execution.mark_failed(db, p, ar, body.outcome)
    db.commit()
    return ser_ar(db, ar)
