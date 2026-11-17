"""Raising and resubmitting action requests (the fast lane), and reading their targets.

raise → Intel endorse / return / decline (`decisions.py`) → Management approve (maybe narrower)
/ deny → executor group executes or fails (`execution.py`) → containment event on the board and
the map. The board is never blocked by any of this. Gold assistance requests are `assistance.py`.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.extractor import extract_observables
from ..boards.models import Evidence, Investigation, InvestigationStatus, Remediation
from ..boards.service import require_postable
from ..core.audit import audit
from ..core.locks import lock_and_reload
from ..core.principal import Principal
from ..environment import systems as sys_service
from ..environment.matching import names_a_range
from ..environment.models import System
from ..observables import service as obs_service
from ..observables import taxonomy as tx
from ..observables.constants import BuiltinType
from ..observables.models import Observable
from ..ttp.models import TTPReport
from . import trail
from .models import URGENCIES, ActionRequest, ActionStatus, ActionType, Urgency

MAX_TARGET_CHARS: Final = 500  # ActionRequest.target
MAX_SCOPE_CHARS: Final = 5000
MAX_JUSTIFICATION_CHARS: Final = 10000
HISTORY_NOTE_CHARS: Final = 500  # the justification as the "raised" step's note
# An action request is raised from a live board: not a private draft, nor a closed or merged one.
NOT_RAISABLE: Final = frozenset({InvestigationStatus.MERGED, InvestigationStatus.CLOSED, InvestigationStatus.DRAFT})
# The requests a renamed executor group takes with it: those not yet carried out, failed or turned down.
REROUTED_STATUSES: Final = (ActionStatus.RAISED, ActionStatus.ENDORSED, ActionStatus.RETURNED, ActionStatus.APPROVED)
REROUTED: Final = "rerouted"  # the history step a rename records


def resolve_target(
    db: Session, p: Principal, inv: Investigation, *, at: ActionType, data: Mapping[str, Any]
) -> tuple[str, str | None, str | None]:
    """(display text, system id, observable id). A system or observable can be named directly;
    otherwise the target text is read like a card: the first observable in it, and the system
    it names when it names one."""
    sys_id, obs_id = _named_target(db, inv, data)
    text = (data.get("target") or "").strip() or _target_label(db, sys_id, obs_id)
    if not text:
        raise HTTPException(422, "A target is required")
    if not (sys_id or obs_id):
        sys_id, obs_id = _target_in_text(db, p, inv, target_kind=at.target_kind, text=text)
    return text[:MAX_TARGET_CHARS], sys_id, obs_id


def _named_target(db: Session, inv: Investigation, data: Mapping[str, Any]) -> tuple[str | None, str | None]:
    """The system (its surviving id after merges) and the observable the request names, if any."""
    sys_id: str | None = None
    obs_id: str | None = None
    if data.get("target_system_id"):
        s = sys_service.get_in_workspace(db, inv.workspace_id, data["target_system_id"])
        sys_id = sys_service.canonical(db, s).id
    if data.get("target_observable_id"):
        obs_id = obs_service.get_in_workspace(db, inv.workspace_id, data["target_observable_id"]).id
    return sys_id, obs_id


def _target_label(db: Session, sys_id: str | None, obs_id: str | None) -> str:
    """The display text for a target named only by id: the system's label or the observable's value."""
    if sys_id:
        system = db.get(System, sys_id)
        assert system is not None  # nosec B101  # resolved by _named_target
        return system.label
    if obs_id:
        observable = db.get(Observable, obs_id)
        assert observable is not None  # nosec B101  # resolved by _named_target
        return observable.value
    return ""


def _target_in_text(
    db: Session, p: Principal, inv: Investigation, *, target_kind: str, text: str
) -> tuple[str | None, str | None]:
    """The (system id, observable id) a free-text target names: its first observable, or the text
    itself as the catalog entry's target kind. Text that is no valid observable names neither."""
    f_type, f_value = _read_target(text, target_kind, inv.org_id)
    if not f_type or not tx.storable(f_type):
        return None, None
    try:
        obs_id = obs_service.get_or_create(db, inv.workspace_id, f_type, f_value).id
    except HTTPException:
        return None, None  # not a valid observable of the type (an IP that is no address, say)
    sys_id = None
    # a range (isolate a subnet) is an observable only: it names no system
    if (tx.identifies_system(f_type) or f_type == BuiltinType.URL) and not names_a_range(f_type, f_value):
        sys_id = sys_service.resolve_system(db, inv.workspace_id, f_type, f_value, p=p).id
    return sys_id, obs_id


def _read_target(text: str, target_kind: str, org_id: str) -> tuple[str | None, str]:
    """(type, value) of the first observable in the text; else the whole text, typed as the
    catalog entry's target kind when that is a type the organization knows. A range on its own
    (`10.4.3.0/24`, the target of isolating a subnet) is that range, not its first address."""
    if names_a_range(BuiltinType.IP, text):
        return BuiltinType.IP, text.strip()
    found = extract_observables(text)
    if found:
        return found[0].type, found[0].value
    return (target_kind if target_kind in tx.types(org_id) else None), text


def _catalog_entry(db: Session, inv: Investigation, data: Mapping[str, Any]) -> ActionType:
    """The enabled catalog entry the request picks, by id or by key (422 otherwise)."""
    at = None
    if data.get("action_type_id"):
        at = db.get(ActionType, data["action_type_id"])
    elif data.get("action_key"):
        at = db.scalar(select(ActionType).where(ActionType.org_id == inv.org_id, ActionType.key == data["action_key"]))
    if not at or at.org_id != inv.org_id or not at.enabled:
        raise HTTPException(422, "Pick an action from the catalog")
    return at


def evidence_ids(db: Session, inv: Investigation, ids: Sequence[str]) -> list[str]:
    """The ids, each checked to be evidence on this investigation (422 for one that is not)."""
    out = []
    for i in ids:
        e = db.get(Evidence, i)
        if not e or e.investigation_id != inv.id:
            raise HTTPException(422, f"Evidence {i} is not on this board")
        out.append(e.id)
    return out


def _remediation_id(db: Session, inv: Investigation, rem_id: str | None) -> str | None:
    if rem_id:
        r = db.get(Remediation, rem_id)
        if not r or r.investigation_id != inv.id:
            raise HTTPException(422, "That remediation is not on this board")
    return rem_id


def _ttp_id(db: Session, inv: Investigation, ttp_id: str | None) -> str | None:
    if not ttp_id:
        return None
    t = db.get(TTPReport, ttp_id)
    if not t or t.workspace_id != inv.workspace_id:
        raise HTTPException(422, "That TTP report is not in this workspace")
    return t.id


def _urgency(data: Mapping[str, Any]) -> str:
    urgency: str = data.get("urgency") or Urgency.ROUTINE
    if urgency not in URGENCIES:
        raise HTTPException(422, "The urgency must be routine or urgent")
    return urgency


def _text(data: Mapping[str, Any], key: str) -> str:
    text: str = data.get(key) or ""
    return text


def raise_request(db: Session, p: Principal, inv: Investigation, data: Mapping[str, Any]) -> ActionRequest:
    """Raise an action request from an open investigation: it goes to the Intel cell to endorse.

    Args:
        db: The request's session; the caller commits.
        p: The team member raising it.
        inv: An open investigation.
        data: `RaiseIn` fields: the catalog entry, target, scope, justification, evidence,
            urgency, and optionally the remediation and TTP report it serves.

    Raises:
        HTTPException: 409 for a board that is not open; 422 for a bad catalog entry, target,
            urgency, evidence, remediation or TTP report.
    """
    if inv.status in NOT_RAISABLE:
        raise HTTPException(409, "Action requests are raised from an open investigation")
    at = _catalog_entry(db, inv, data)
    target, target_system_id, target_observable_id = resolve_target(db, p, inv, at=at, data=data)
    urgency = _urgency(data)
    ar = ActionRequest(
        org_id=inv.org_id,
        workspace_id=inv.workspace_id,
        investigation_id=inv.id,
        evidence_ids=evidence_ids(db, inv, data.get("evidence_ids") or []),
        remediation_id=_remediation_id(db, inv, data.get("remediation_id")),
        action_type_id=at.id,
        target=target,
        target_system_id=target_system_id,
        target_observable_id=target_observable_id,
        ttp_report_id=_ttp_id(db, inv, data.get("ttp_report_id")),
        scope=_text(data, "scope")[:MAX_SCOPE_CHARS],
        justification=_text(data, "justification")[:MAX_JUSTIFICATION_CHARS],
        urgency=urgency,
        status=ActionStatus.RAISED,
        executor_group=at.executor_group,
        raised_by=p.id,
    )
    db.add(ar)
    db.flush()
    trail.record(ar, p, ActionStatus.RAISED, ar.justification[:HISTORY_NOTE_CHARS] or None)
    urgent = " (urgent)" if urgency == Urgency.URGENT else ""
    trail.status_card(db, p, ar, inv=inv, text=f"Action request raised: {at.label} on {ar.target}{urgent}.")
    trail.announce(db, "action_request.raised", ar, inv=inv, at=at)
    audit(
        db,
        p,
        "action_request.raised",
        target_type="action_request",
        target_id=ar.id,
        investigation_id=inv.id,
        urgency=urgency,
    )
    trail.notify(db, ar, inv)
    return ar


def resubmit(db: Session, p: Principal, ar: ActionRequest, data: Mapping[str, Any]) -> None:
    """The team resubmits a returned request, with the changes the Intel cell asked for.

    Raises:
        HTTPException: 409 unless the request was returned, or when its board is closed (the team's
            work on it is read-only; the Intel cell can still decline it); 422 for a bad target or
            evidence.
    """
    lock_and_reload(db, ar)  # see decisions.py: steps on one request happen one at a time
    if ar.status != ActionStatus.RETURNED:
        raise HTTPException(409, "Only a returned request can be resubmitted")
    inv, at = trail.load(db, ar)
    require_postable(inv)
    if _changes_target(data):
        assert at is not None  # nosec B101  # action types are disabled, never deleted (admin/router.py)
        ar.target, ar.target_system_id, ar.target_observable_id = resolve_target(db, p, inv, at=at, data=data)
    _apply_changes(db, inv, ar, data)
    ar.status = ActionStatus.RAISED
    trail.record(ar, p, "resubmitted", data.get("note"))
    trail.status_card(db, p, ar, inv=inv, text=f"{trail.label(at)} on {ar.target}: resubmitted with more evidence.")
    trail.announce(db, "action_request.raised", ar, inv=inv, at=at, resubmitted=True)
    trail.notify(db, ar, inv)


def reroute_open_requests(db: Session, p: Principal, at: ActionType, *, old_group: str) -> int:
    """Move the action's requests still on their way to being carried out from `old_group` to the
    group the catalog now names (`at.executor_group`), when an admin renames the group: approved
    tasks not yet executed or failed, and requests not yet decided (raised, endorsed or returned),
    which would otherwise be routed to the old name once approved. Each moved request records the
    step; the queues are told. Returns how many moved.

    Args:
        db: The request's session; the caller commits.
        p: The admin who saved the catalog.
        at: The catalog entry, already changed to its new group.
        old_group: The group it was routed to before.
    """
    moving = db.scalars(
        select(ActionRequest).where(
            ActionRequest.action_type_id == at.id,
            ActionRequest.executor_group == old_group,
            ActionRequest.status.in_(REROUTED_STATUSES),
        )
    ).all()
    for ar in moving:
        ar.executor_group = at.executor_group
        trail.record(ar, p, REROUTED, f"Moved from {old_group} to {at.executor_group} in the action catalog")
    if moving:
        trail.notify_queues(db)
    return len(moving)


def _changes_target(data: Mapping[str, Any]) -> bool:
    return data.get("target") is not None or bool(data.get("target_system_id") or data.get("target_observable_id"))


def _apply_changes(db: Session, inv: Investigation, ar: ActionRequest, data: Mapping[str, Any]) -> None:
    """A resubmission's new scope, justification, evidence and urgency (what it gives), kept to the
    same limits and checks as when the request was raised.

    Raises:
        HTTPException: 422 for an unknown urgency or evidence that is not on the board.
    """
    if data.get("scope") is not None:
        ar.scope = _text(data, "scope")[:MAX_SCOPE_CHARS]
    if data.get("justification") is not None:
        ar.justification = _text(data, "justification")[:MAX_JUSTIFICATION_CHARS]
    if data.get("evidence_ids") is not None:
        ar.evidence_ids = evidence_ids(db, inv, data["evidence_ids"])
    if data.get("urgency") is not None:
        ar.urgency = _urgency(data)
