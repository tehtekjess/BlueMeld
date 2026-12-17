"""Carrying out approved action requests: the executor group records the outcome. A success puts
a containment event on the board. Only an action the catalog says cuts its target off contains a
system (SPEC 2.9): the target, or every system known in the range, on the map of every workspace that
shares it."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..boards.models import Confidence, EventKind, Investigation, Precision
from ..boards.service import create_event
from ..cop.propagation import propagate_containment
from ..core.audit import audit
from ..core.locks import lock_and_reload
from ..core.principal import Principal
from ..core.wording import plural
from ..db import utcnow
from ..environment import systems as sys_service
from ..environment.containment import systems_in_range
from ..environment.matching import names_a_range
from ..observables.constants import PRINCIPAL_TYPES
from ..observables.models import Observable
from ..realtime import publish
from ..serialize import iso
from . import trail
from .models import ActionRequest, ActionStatus, ActionType


def mark_executed(db: Session, p: Principal, ar: ActionRequest, outcome: str) -> None:
    """The executor group carried out an approved request: a containment event goes on the board.

    Raises:
        HTTPException: 409 unless the request is approved; 403 when it is routed to a group `p`
            is not in.
    """
    _record_outcome(db, p, ar, outcome=outcome, success=True)


def mark_failed(db: Session, p: Principal, ar: ActionRequest, outcome: str) -> None:
    """The executor group tried an approved request and it failed; `outcome` says what happened.

    Raises:
        HTTPException: 409 unless the request is approved; 403 when it is routed to a group `p`
            is not in.
    """
    _record_outcome(db, p, ar, outcome=outcome, success=False)


def _record_outcome(db: Session, p: Principal, ar: ActionRequest, *, outcome: str, success: bool) -> None:
    lock_and_reload(db, ar)  # two outcomes recorded at once: the second finds the first
    trail.require_status(ar, ActionStatus.APPROVED)
    if not p.is_client and ar.executor_group not in p.executor_groups:
        raise HTTPException(403, f"This task is routed to {ar.executor_group}")
    inv, at = trail.load(db, ar)
    ar.status = ActionStatus.EXECUTED if success else ActionStatus.FAILED
    ar.executed_by = p.id
    ar.executed_at = executed_at = utcnow()
    ar.outcome = outcome
    trail.record(ar, p, ar.status, outcome)
    if success:
        _contain(db, p, inv, ar, at=at, executed_at=executed_at)
    done = "executed" if success else "FAILED"
    note = f"\n\n{outcome}" if outcome else ""
    trail.status_card(
        db, p, ar, inv=inv, text=f"{trail.label(at)} on {ar.target}: {done} by {ar.executor_group}.{note}"
    )
    trail.announce(db, "action_request.executed", ar, inv=inv, at=at, success=success)
    audit(
        db,
        p,
        "action_request.executed" if success else "action_request.failed",
        target_type="action_request",
        target_id=ar.id,
    )
    publish(db, f"ws:{inv.workspace_id}", "map", investigation_id=inv.id)
    trail.notify(db, ar, inv)


def _contain(
    db: Session, p: Principal, inv: Investigation, ar: ActionRequest, *, at: ActionType | None, executed_at: datetime
) -> None:
    """Put the containment event on the board (its principal when the target is an account or a
    program), with the systems the action cut off, and carry those to the same systems in other
    workspaces."""
    o = db.get(Observable, ar.target_observable_id) if ar.target_observable_id else None
    sys_id = _target_system(db, inv, ar, at=at, observable=o)
    cut_off, in_words = _cut_off(db, inv, ar, at=at, system_id=sys_id, observable=o)
    data: dict[str, Any] = {
        "occurred_at": iso(executed_at),
        "precision": Precision.SECOND,
        "kind": EventKind.CONTAINMENT,
        "target": {"system_id": sys_id} if sys_id else None,
        "description_analyst": " ".join(
            part
            for part in (f"{trail.label(at)} executed on {ar.target} by {ar.executor_group}.", in_words, ar.outcome)
            if part
        ),
        "description_management": f"{trail.label(at, 'Containment')} carried out on {ar.target}.",
        "evidence_ids": [],
        "confidence": Confidence.HIGH,
    }
    if o and o.type in PRINCIPAL_TYPES:
        data["principal"] = {"observable_id": o.id}
    ev = create_event(db, p, inv, data, created_via="containment", allow_locked=True)
    ev.action_request_id = ar.id
    ev.contained_system_ids = cut_off
    ar.containment_event_id = ev.id
    if cut_off:
        # In a shared-network organization, containment reaches every workspace whose system is
        # the same COP machine. Separate enclaves never propagate.
        propagate_containment(db, p, inv, ar, system_ids=cut_off)


def _target_system(
    db: Session, inv: Investigation, ar: ActionRequest, *, at: ActionType | None, observable: Observable | None
) -> str | None:
    """The system the action was carried out on: the request's, or, for an action that contains its
    target, the one on the map that the observable it names goes by."""
    if ar.target_system_id or observable is None or at is None or not at.contains_target:
        return sys_service.canonical_id(db, ar.target_system_id)
    named = sys_service.find_system(db, inv.workspace_id, observable.type, observable.value)
    return named.id if named else None


def _cut_off(
    db: Session,
    inv: Investigation,
    ar: ActionRequest,
    *,
    at: ActionType | None,
    system_id: str | None,
    observable: Observable | None,
) -> tuple[list[str], str]:
    """The systems the action cut off the network, by id, and, when its target is not one system, what
    that came to in words. None for an action that cuts nothing off: a blocked address or a locked
    account."""
    if at is None or not at.contains_target:
        return [], ""
    if system_id:
        return [system_id], ""
    if observable is None or not names_a_range(observable.type, observable.value):
        return [], f"No system on the map goes by {ar.target}, so it shows none contained."
    held = [s.id for s in systems_in_range(db, inv.workspace_id, observable.value)]
    if not held:
        return [], "No known system is in it, so the map shows none contained."
    return held, f"{plural(len(held), 'known system')} in it: contained."
