"""Row-level scoping: the repository layer every route goes through.

Investigators see their own workspaces; Intel sees the organization; Management sees TTP report
versions (filtered by TLP clearance), action requests, and read-only the live investigations a
visible version references (every board, when the organization lets it read boards live); Gold
sees boards with an open ticket or task, and on them only the evidence its tasks cite, never TTP
reports or versions (an executor-group member without the Gold role sees only the boards behind
their approved tasks); integrators see what their scopes and workspace list allow. Bulletins and
COP releases reach a reader within their TLP clearance (`core/markings.py`). Anything not visible
is a 404, so existence never leaks across workspaces or organizations. `tests/test_tenancy.py`
enforces this.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import ColumnElement, Select, and_, exists, false, or_, select, true
from sqlalchemy.orm import Session

from ..actions.models import (
    TASK_STATUSES,
    ActionRequest,
    ActionStatus,
    AssistanceRequest,
    AssistanceStatus,
    cited_for_management,
)
from ..boards.models import Card, Event, Evidence, Investigation
from ..environment.models import System
from ..observables.models import Observable
from ..reports.models import RefType, Version, VersionRef, VersionState
from ..ttp.models import TTPReport
from .models import TLP, AccessMode, ApiScope, Organization, Workspace
from .principal import DEFAULT_EXECUTOR_GROUP, TLP_ORDER, Principal

GOLD_OPEN_ASSIST = (AssistanceStatus.OPEN, AssistanceStatus.ANSWERED)

# A role check a mode adds on top of visibility: (whether `p` passes for the workspace, the refusal).
Gate = tuple[Callable[[Principal, str], bool], str]

_LEAD_GATE: Final[Gate] = (lambda p, ws: p.is_lead(ws), "Only a lead can do this")
_INTEL_GATE: Final[Gate] = (lambda p, _ws: p.is_intel, "Only the Intel cell can do this")
_INTEL_LEAD_GATE: Final[Gate] = (lambda p, _ws: p.is_intel_lead, "Only the Intel lead can do this")

INVESTIGATION_GATES: Final[Mapping[str, Gate]] = {
    AccessMode.TEAM: (lambda p, ws: p.in_workspace(ws), "Only the workspace's investigators can do this"),
    AccessMode.LEAD: _LEAD_GATE,
    AccessMode.INTEL: _INTEL_GATE,
    AccessMode.INTEL_LEAD: _INTEL_LEAD_GATE,
}
TTP_REPORT_GATES: Final[Mapping[str, Gate]] = {
    AccessMode.TEAM: (lambda p, ws: p.in_workspace(ws), "Only the workspace's hunters can do this"),
    AccessMode.LEAD: _LEAD_GATE,
    AccessMode.INTEL: _INTEL_GATE,
    AccessMode.INTEL_LEAD: _INTEL_LEAD_GATE,
}


def not_found(what: str = "The item you asked for was not found") -> HTTPException:
    """A 404 to raise; also what a caller gets for a row it may not see."""
    return HTTPException(HTTPStatus.NOT_FOUND, what)


def forbidden(msg: str = "You are not allowed to do this") -> HTTPException:
    """A 403 to raise: the caller sees the row but may not do this."""
    return HTTPException(HTTPStatus.FORBIDDEN, msg)


def require(cond: bool, msg: str = "You are not allowed to do this") -> None:
    """Raise a 403 with `msg` unless `cond` holds."""
    if not cond:
        raise forbidden(msg)


def require_scope(p: Principal, scope: str) -> None:
    """A service account must hold `scope`; people pass (their roles are checked elsewhere)."""
    if p.is_client and scope not in p.scopes:
        raise forbidden(f"The token lacks the {scope} scope; give the API client that scope")


def _gate(gates: Mapping[str, Gate], mode: str, p: Principal, ws_id: str) -> None:
    gate = gates.get(mode)
    if gate is not None:
        allowed, refusal = gate
        require(allowed(p, ws_id), refusal)


# ---- workspaces ---------------------------------------------------------------------------


def _client_workspace(p: Principal, ws: Workspace, mode: str, scope: str | None) -> Workspace:
    if not p.client_sees_workspace(ws.id):
        raise not_found("The workspace was not found")
    if scope:
        require_scope(p, scope)
    if mode in {AccessMode.MEMBER, AccessMode.LEAD} and scope is None:
        raise forbidden("Service accounts cannot act as workspace members")
    return ws


def _person_workspace(p: Principal, ws: Workspace, mode: str) -> Workspace:
    """The workspace for a person: its members, and Intel (which reads every workspace) for `read`.
    Intel asking to act as a member or lead sees the workspace, so it gets 403, not 404."""
    if mode == AccessMode.LEAD:
        if p.is_lead(ws.id):
            return ws
        if p.in_workspace(ws.id) or p.is_intel:
            raise forbidden("Only a lead can do this")
        raise not_found("The workspace was not found")
    if p.in_workspace(ws.id) or (mode == AccessMode.READ and p.is_intel):
        return ws
    if p.is_intel:
        raise forbidden("Only the workspace's members can do this")
    raise not_found("The workspace was not found")


def get_workspace(
    db: Session, p: Principal, ws_id: str, mode: str = AccessMode.MEMBER, *, scope: str | None = None
) -> Workspace:
    """A workspace the caller may use in `mode`: member (investigator or lead), lead, or read
    (member, Intel, or a client holding `scope`)."""
    ws = db.get(Workspace, ws_id)
    if not ws or ws.org_id != p.org_id:
        raise not_found("The workspace was not found")
    if p.is_client:
        return _client_workspace(p, ws, mode, scope)
    return _person_workspace(p, ws, mode)


def visible_workspaces(db: Session, p: Principal) -> list[Workspace]:
    """The organization's workspaces the caller may see, by name."""
    q = select(Workspace).where(Workspace.org_id == p.org_id).order_by(Workspace.name, Workspace.slug)
    rows = db.scalars(q).all()
    if p.is_client:
        return [w for w in rows if p.client_sees_workspace(w.id)]
    if p.is_intel:
        return list(rows)
    mine = p.workspace_ids()
    return [w for w in rows if w.id in mine]


# ---- investigations -----------------------------------------------------------------------


def _reads_as_executor(p: Principal) -> bool:
    """Gold, or a person in an executor group (with or without the Gold role)."""
    return p.is_user and (p.is_gold or bool(p.executor_groups))


def _executor_groups(p: Principal) -> list[str]:
    """The executor groups the caller works for (`gold` for a Gold member without groups)."""
    return list(p.executor_groups) or [DEFAULT_EXECUTOR_GROUP]


def _gold_clause(p: Principal) -> ColumnElement[bool]:
    """Boards with an approved task routed to one of the caller's executor groups; with the Gold
    role, also boards with an open or answered Ask-Gold question."""
    groups = _executor_groups(p)
    task = exists().where(
        and_(
            ActionRequest.investigation_id == Investigation.id,
            ActionRequest.status == ActionStatus.APPROVED,
            ActionRequest.executor_group.in_(groups),
        )
    )
    if not p.is_gold:
        return task
    assist = exists().where(
        and_(AssistanceRequest.investigation_id == Investigation.id, AssistanceRequest.status.in_(GOLD_OPEN_ASSIST))
    )
    return or_(assist, task)


def investigation_clause(p: Principal, scope: str = ApiScope.REPORTS_READ) -> ColumnElement[bool]:
    """WHERE clause restricting Investigation rows to what `p` may read."""
    base = Investigation.org_id == p.org_id
    if p.is_client:
        if scope not in p.scopes:
            return false()
        if p.client_workspaces is None:
            return base
        return and_(base, Investigation.workspace_id.in_(list(p.client_workspaces)))
    if p.is_intel:
        return base
    parts: list[ColumnElement[bool]] = []
    mine = p.workspace_ids()
    if mine:
        parts.append(Investigation.workspace_id.in_(list(mine)))
    if _reads_as_executor(p):
        parts.append(_gold_clause(p))
    if not parts:
        return false()
    return and_(base, or_(*parts))


def can_read_investigation(db: Session, p: Principal, inv: Investigation, scope: str = ApiScope.REPORTS_READ) -> bool:
    """Whether the caller may read the board (Management's read-only live view is separate)."""
    if inv.org_id != p.org_id:
        return False
    if p.is_client:
        return scope in p.scopes and p.client_sees_workspace(inv.workspace_id)
    if p.is_intel or p.in_workspace(inv.workspace_id):
        return True
    if _reads_as_executor(p):
        q = select(Investigation.id).where(and_(Investigation.id == inv.id, _gold_clause(p)))
        return db.scalar(q) is not None
    return False


def get_investigation(
    db: Session, p: Principal, inv_id: str, mode: str = AccessMode.READ, *, scope: str = ApiScope.REPORTS_READ
) -> Investigation:
    """A board the caller may read and use in `mode`: read, team (workspace member), lead, intel,
    or intel_lead. Not visible is 404; visible but not allowed is 403."""
    inv = db.get(Investigation, inv_id)
    if not inv or not can_read_investigation(db, p, inv, scope):
        raise not_found("The investigation was not found")
    if mode == AccessMode.READ:
        return inv
    if mode not in INVESTIGATION_GATES:  # pragma: no cover
        raise ValueError(mode)
    _gate(INVESTIGATION_GATES, mode, p, inv.workspace_id)
    return inv


def reads_whole_board(p: Principal, inv: Investigation) -> bool:
    """Whether a caller who may read the board reads all of it: its team, Intel, a service account.
    Gold and executors read a board only for a question or a task (see `readable_evidence`)."""
    return p.is_client or p.is_intel or p.in_workspace(inv.workspace_id)


def _cited_by(db: Session, inv: Investigation, *conditions: ColumnElement[bool]) -> set[str]:
    """The evidence that the board's action requests matching `conditions` cite."""
    rows = db.scalars(select(ActionRequest.evidence_ids).where(ActionRequest.investigation_id == inv.id, *conditions))
    return {i for ids in rows.all() for i in ids or []}


def readable_evidence(db: Session, p: Principal, inv: Investigation) -> set[str] | None:
    """The ids of the evidence on a board the caller reads that it may see; None for all of it.
    Gold and executors see only the evidence their tasks cite (approved, executed or failed
    requests routed to their groups)."""
    if reads_whole_board(p, inv):
        return None
    return _cited_by(
        db, inv, ActionRequest.status.in_(TASK_STATUSES), ActionRequest.executor_group.in_(_executor_groups(p))
    )


def team_evidence(db: Session, ws_id: str, ids: Sequence[str]) -> set[str]:
    """The ones of `ids` that are live (not tombstoned) evidence on the workspace's boards."""
    if not ids:
        return set()
    rows = db.scalars(
        select(Evidence.id)
        .join(Investigation, Investigation.id == Evidence.investigation_id)
        .where(Evidence.id.in_(list(ids)), Evidence.tombstoned_at.is_(None), Investigation.workspace_id == ws_id)
    ).all()
    return set(rows)


def get_card(db: Session, p: Principal, card_id: str, mode: str = AccessMode.READ) -> tuple[Card, Investigation]:
    """A live card and its board, which the caller may use in `mode` (see `get_investigation`)."""
    card = db.get(Card, card_id)
    if not card or card.deleted_at is not None:
        raise not_found("The card was not found")
    inv = get_investigation(db, p, card.investigation_id, mode)
    return card, inv


def get_event(db: Session, p: Principal, event_id: str, mode: str = AccessMode.READ) -> tuple[Event, Investigation]:
    """An event and its board, which the caller may use in `mode`; clients need `events:read`."""
    ev = db.get(Event, event_id)
    if not ev:
        raise not_found("The event was not found")
    inv = get_investigation(db, p, ev.investigation_id, mode, scope=ApiScope.EVENTS_READ)
    return ev, inv


def _management_reads_evidence(db: Session, p: Principal, ev: Evidence, inv: Investigation, *, content: bool) -> bool:
    if ev.management_visible and _ref_visible(db, p, "evidence", ev.id):
        return True
    if ev.id in _cited_by(db, inv, cited_for_management()):
        return True
    return not content and management_investigation_visible(db, p, inv)


def _reads_on_board(db: Session, p: Principal, ev: Evidence, inv: Investigation) -> bool:
    if not can_read_investigation(db, p, inv):
        return False
    allowed = readable_evidence(db, p, inv)
    return allowed is None or ev.id in allowed


def get_evidence(db: Session, p: Principal, ev_id: str, content: bool = False) -> tuple[Evidence, Investigation]:
    """Evidence readable on its board (for Gold and executors, only what their tasks cite), or
    cited by an action request in Management's queues (endorsed to it, or decided since). Management
    also reads it when the Intel lead marked it management-visible and a visible version references
    it, and sees the metadata (not the content, `content=True`) on a live investigation a visible
    version references."""
    ev = db.get(Evidence, ev_id)
    if not ev:
        raise not_found("The evidence was not found")
    inv = db.get(Investigation, ev.investigation_id)
    if not inv or inv.org_id != p.org_id:
        raise not_found("The evidence was not found")
    if _reads_on_board(db, p, ev, inv):
        return ev, inv
    if p.is_management and _management_reads_evidence(db, p, ev, inv, content=content):
        return ev, inv
    raise not_found("The evidence was not found")


# ---- systems and observables --------------------------------------------------------------


def _in_visible_workspace(db: Session, p: Principal, ws_id: str, *, mode: str, scope: str, missing: str) -> None:
    """Check the row's workspace like `get_workspace`, reporting a hidden one as `missing` (404)."""
    try:
        get_workspace(db, p, ws_id, mode, scope=scope if mode == AccessMode.READ else None)
    except HTTPException as e:
        if e.status_code == HTTPStatus.NOT_FOUND:
            raise not_found(missing) from None
        raise


def get_system(
    db: Session, p: Principal, system_id: str, mode: str = AccessMode.READ, *, scope: str = ApiScope.SYSTEMS_READ
) -> System:
    """A system the caller may use in `mode`: read (member, Intel, scoped client), member, or lead."""
    s = db.get(System, system_id)
    if not s:
        raise not_found("The system was not found")
    _in_visible_workspace(db, p, s.workspace_id, mode=mode, scope=scope, missing="The system was not found")
    return s


def get_observable(
    db: Session, p: Principal, obs_id: str, mode: str = AccessMode.READ, *, scope: str = ApiScope.OBSERVABLES_READ
) -> Observable:
    """An observable the caller may use in `mode`: read (member, Intel, scoped client), member, or lead."""
    o = db.get(Observable, obs_id)
    if not o:
        raise not_found("The observable was not found")
    _in_visible_workspace(db, p, o.workspace_id, mode=mode, scope=scope, missing="The observable was not found")
    return o


# ---- TTP reports --------------------------------------------------------------------------


def tlp_allowed(p: Principal) -> list[str]:
    """Every TLP marking at or below the caller's clearance (for filtering in SQL)."""
    mine = TLP_ORDER.get(p.tlp_clearance or TLP.CLEAR, 0)
    return [t for t, rank in TLP_ORDER.items() if rank <= mine]


def ttp_report_clause(p: Principal, scope: str = ApiScope.REPORTS_READ) -> ColumnElement[bool]:
    """Live TTP reports: the team's own workspace, all for Intel, scoped integrators. Management
    reads versions only; Gold never sees TTP reports."""
    base = TTPReport.org_id == p.org_id
    if p.is_client:
        if scope not in p.scopes:
            return false()
        if p.client_workspaces is None:
            return base
        return and_(base, TTPReport.workspace_id.in_(list(p.client_workspaces)))
    if p.is_intel:
        return base
    mine = p.workspace_ids()
    if mine:
        return and_(base, TTPReport.workspace_id.in_(list(mine)))
    return false()


def _sees_ttp_report(p: Principal, t: TTPReport) -> bool:
    if p.is_client:
        return ApiScope.REPORTS_READ in p.scopes and p.client_sees_workspace(t.workspace_id)
    return p.is_intel or p.in_workspace(t.workspace_id)


def get_ttp_report(db: Session, p: Principal, ttp_id: str, mode: str = AccessMode.READ) -> TTPReport:
    """A live TTP report the caller may use in `mode`: read, team (workspace member), lead, intel,
    or intel_lead."""
    t = db.get(TTPReport, ttp_id)
    if not t or t.org_id != p.org_id or not _sees_ttp_report(p, t):
        raise not_found("The TTP report was not found")
    _gate(TTP_REPORT_GATES, mode, p, t.workspace_id)
    return t


def management_refs(p: Principal, ref_type: str) -> Select[tuple[str]]:
    """The ids of the `ref_type` objects a version Management may see references (current, within clearance)."""
    return (
        select(VersionRef.ref_id)
        .join(Version, Version.id == VersionRef.version_id)
        .where(
            VersionRef.ref_type == ref_type,
            Version.org_id == p.org_id,
            Version.state != VersionState.SUPERSEDED,
            Version.tlp.in_(tlp_allowed(p)),
        )
    )


def _ref_visible(db: Session, p: Principal, ref_type: str, ref_id: str) -> bool:
    return bool(db.scalar(select(management_refs(p, ref_type).where(VersionRef.ref_id == ref_id).exists())))


def management_investigation_visible(db: Session, p: Principal, inv: Investigation) -> bool:
    """Management reads a board live (read-only): one a version it may see references, or any (SPEC 3.12)."""
    org = db.get(Organization, p.org_id) if p.is_management and inv.org_id == p.org_id else None
    return org is not None and (org.management_reads_live() or _ref_visible(db, p, RefType.INVESTIGATION, inv.id))


def get_management_investigation(db: Session, p: Principal, inv_id: str) -> Investigation:
    """A live investigation through Management's read-only view (see above)."""
    inv = db.get(Investigation, inv_id)
    if not inv or not management_investigation_visible(db, p, inv):
        raise not_found("The investigation was not found")
    return inv


# ---- versions -----------------------------------------------------------------------------


def version_clause(p: Principal) -> ColumnElement[bool]:
    """WHERE clause restricting Version rows to what `p` may read."""
    base = Version.org_id == p.org_id
    if p.is_client:
        if ApiScope.REPORTS_READ not in p.scopes:
            return false()
        if p.client_workspaces is None:
            return base
        return and_(base, Version.workspace_id.in_(list(p.client_workspaces)))
    if p.is_intel:
        return base
    parts: list[ColumnElement[bool]] = []
    mine = p.workspace_ids()
    if mine:
        parts.append(Version.workspace_id.in_(list(mine)))
    if p.is_management:
        parts.append(and_(Version.state != VersionState.SUPERSEDED, Version.tlp.in_(tlp_allowed(p))))
    if not parts:
        return false()
    return and_(base, or_(*parts))


def _sees_version(p: Principal, ver: Version) -> bool:
    if p.is_client:
        return ApiScope.REPORTS_READ in p.scopes and p.client_sees_workspace(ver.workspace_id)
    if p.is_intel or p.in_workspace(ver.workspace_id):
        return True
    return p.is_management and management_version_visible(p, ver)


def get_version(db: Session, p: Principal, version_id: str) -> Version:
    """A version the caller may read: its team, Intel, a scoped client, or Management (cleared, current)."""
    ver = db.get(Version, version_id)
    if not ver or ver.org_id != p.org_id or not _sees_version(p, ver):
        raise not_found("The version was not found")
    return ver


def management_version_visible(p: Principal, ver: Version) -> bool:
    """Whether Management may see the version: current, and within the caller's clearance."""
    return ver.state != VersionState.SUPERSEDED and p.cleared_for(ver.tlp)


__all__ = [
    "true",
    "not_found",
    "forbidden",
    "require",
    "require_scope",
    "get_workspace",
    "visible_workspaces",
    "investigation_clause",
    "can_read_investigation",
    "get_investigation",
    "get_card",
    "get_event",
    "get_evidence",
    "reads_whole_board",
    "readable_evidence",
    "get_system",
    "get_observable",
    "tlp_allowed",
    "ttp_report_clause",
    "get_ttp_report",
    "management_refs",
    "management_investigation_visible",
    "get_management_investigation",
    "version_clause",
    "get_version",
    "management_version_visible",
]
