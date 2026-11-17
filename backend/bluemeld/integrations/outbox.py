"""Transactional outbox: domain events written in the same transaction as the change.

The worker fans them out to webhooks; integrators can also pull them from `GET /v1/events`.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ..db import utcnow
from ..serialize import iso
from .models import Job, Outbox

if TYPE_CHECKING:
    from ..boards.models import Investigation


def emit(
    db: Session,
    org_id: str,
    event_type: str,
    payload: Mapping[str, object],
    *,
    workspace_id: str | None = None,
    urgent: bool = False,
) -> None:
    """Write a domain event to the outbox in the caller's transaction; the worker delivers it.

    Args:
        db: The request's session; the event is sent only if the caller commits.
        org_id: The organization whose webhooks and feed get the event.
        event_type: One of `WEBHOOK_EVENTS`.
        payload: The event's data; `event` and `occurred_at` are added.
        workspace_id: The team it concerns, so workspace-scoped integrators see only their own.
        urgent: Page the subscribers that want only urgent events.
    """
    db.add(
        Outbox(
            org_id=org_id,
            workspace_id=workspace_id,
            event_type=event_type,
            urgent=urgent,
            payload={"event": event_type, "occurred_at": iso(utcnow()), **payload},
        )
    )


def enqueue(
    db: Session, kind: str, payload: Mapping[str, object], *, org_id: str | None, run_after: datetime | None = None
) -> Job:
    """Queue a background job of `kind` (see `worker.JOB_HANDLERS`) for the organization `org_id`
    (None for no organization), due at `run_after` or now. The worker leaves an archived
    organization's jobs queued (SPEC 2.20)."""
    job = Job(kind=kind, org_id=org_id, payload=payload, run_after=run_after or utcnow())
    db.add(job)
    return job


class InvRef(TypedDict):
    """An investigation as event payloads name it."""

    id: str
    number: int
    title: str
    workspace_id: str
    status: str


def inv_ref(inv: Investigation) -> InvRef:
    """How an event payload names the investigation."""
    return {
        "id": inv.id,
        "number": inv.number,
        "title": inv.title,
        "workspace_id": inv.workspace_id,
        "status": inv.status,
    }
