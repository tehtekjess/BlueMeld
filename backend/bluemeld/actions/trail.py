"""What every step of an action request leaves behind: a history entry, a system card on its
board, an outbox event for integrations, and live updates for the queues that list it."""

from __future__ import annotations

from typing import Final

from fastapi import HTTPException
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ..boards.models import Investigation
from ..boards.service import post_system_record, touch
from ..core.models import DEFAULT_LABELS, Organization
from ..core.principal import Principal
from ..db import utcnow
from ..integrations.outbox import emit, inv_ref
from ..realtime import publish
from ..serialize import iso
from .models import ActionRequest, ActionType, Urgency

DEFAULT_ACTION_LABEL: Final = "Action"  # a request whose catalog entry is gone


class ActionRequestRef(TypedDict):
    """An action request as event payloads name it."""

    id: str
    action: str | None
    label: str | None
    target: str
    target_system_id: str | None
    target_observable_id: str | None
    urgency: str
    status: str
    executor_group: str


def ar_ref(ar: ActionRequest, at: ActionType | None) -> ActionRequestRef:
    """The request as an outbox payload names it."""
    return {
        "id": ar.id,
        "action": at.key if at else None,
        "label": at.label if at else None,
        "target": ar.target,
        "target_system_id": ar.target_system_id,
        "target_observable_id": ar.target_observable_id,
        "urgency": ar.urgency,
        "status": ar.status,
        "executor_group": ar.executor_group,
    }


def label(at: ActionType | None, default: str = DEFAULT_ACTION_LABEL) -> str:
    """The catalog entry's label for cards and messages."""
    return at.label if at else default


def require_status(ar: ActionRequest, *allowed: str) -> None:
    """Raise 409 ("This action request is ...") unless the request is in one of the `allowed` states."""
    if ar.status not in allowed:
        raise HTTPException(409, f"This action request is {ar.status}, so that step is not open to it")


def load(db: Session, ar: ActionRequest) -> tuple[Investigation, ActionType | None]:
    """The request's investigation and catalog entry."""
    inv = db.get(Investigation, ar.investigation_id)
    assert inv is not None  # nosec B101  # action requests are deleted with their investigation
    return inv, db.get(ActionType, ar.action_type_id)


def intel_label(db: Session, ar: ActionRequest) -> str:
    """The organization's name for the Intel cell ("Intel cell", "Fusion cell", ...)."""
    org = db.get(Organization, ar.org_id)
    return org.labels()["intel_cell"] if org else DEFAULT_LABELS["intel_cell"]


def record(ar: ActionRequest, p: Principal, action: str, note: str | None = None) -> None:
    """Append a step to the request's history (a new list: JSON columns are not change-tracked)."""
    ar.history = [
        *(ar.history or []),
        {"at": iso(utcnow()), "by": p.id, "by_name": p.name, "by_kind": p.kind, "action": action, "note": note},
    ]
    ar.updated_at = utcnow()


def status_card(db: Session, p: Principal, ar: ActionRequest, *, inv: Investigation, text: str) -> None:
    """Post a system card about the request's new status on its board. A request raised before its
    board closed carries on, and its steps are recorded on the closed board (SPEC 2.9)."""
    meta = {"type": "action_request", "action_request_id": ar.id, "status": ar.status}
    post_system_record(db, p, inv, body=text, meta=meta)


def announce(
    db: Session, event_type: str, ar: ActionRequest, *, inv: Investigation, at: ActionType | None, **extra: object
) -> None:
    """Emit an outbox event naming the investigation and the request, urgent when the request is;
    `extra` keys follow those two in the payload."""
    emit(
        db,
        ar.org_id,
        event_type,
        {"investigation": inv_ref(inv), "action_request": ar_ref(ar, at), **extra},
        workspace_id=ar.workspace_id,
        urgent=ar.urgency == Urgency.URGENT,
    )


def notify(db: Session, ar: ActionRequest, inv: Investigation) -> None:
    """Tell the Intel, Management and Gold queues, and the board, that the request changed."""
    publish(db, "intel", "actions", action_request_id=ar.id)
    publish(db, "mgmt", "actions", action_request_id=ar.id)
    publish(db, "gold", "tasks", action_request_id=ar.id)
    touch(db, inv, "actions", action_request_id=ar.id)


def notify_queues(db: Session) -> None:
    """Tell the Intel, Management and Gold queues that some requests changed (a catalog change)."""
    publish(db, "intel", "actions")
    publish(db, "mgmt", "actions")
    publish(db, "gold", "tasks")
