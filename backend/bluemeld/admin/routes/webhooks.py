"""Admin: outbound webhooks, their recent deliveries, and test events."""

from __future__ import annotations

import secrets
from collections.abc import Sequence
from typing import Final

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ...core.audit import audit
from ...core.principal import Principal, writable_when_archived
from ...core.scoping import not_found
from ...db import get_db
from ...integrations.models import WEBHOOK_EVENTS, Webhook, WebhookDelivery, WebhookKind
from ...integrations.webhooks import queue_test
from ..access import admin

router = APIRouter(prefix="/v1/admin", tags=["admin"])

SECRET_BYTES: Final = 32
RECENT_DELIVERIES: Final = 10
URL_SCHEMES: Final = ("http", "https")
URL_REFUSED: Final = "Name and an http(s) URL are required"
WEBHOOK_KINDS: Final = tuple(WebhookKind)
# What an admin may change on a webhook (the secret is fixed).
EDITABLE: Final = ("name", "url", "kind", "event_types", "urgent_only", "active")
PAUSED_TEST: Final = "This webhook is paused; resume it to send a test event"


class WebhookIn(BaseModel):
    """A new webhook, or what to change about one; a missing field is left as it is."""

    name: str | None = None
    url: str | None = None
    kind: str | None = None
    event_types: list[str] | None = None
    urgent_only: bool | None = None
    active: bool | None = None


class WebhookDeliveryOut(TypedDict):
    """One recent delivery attempt to a webhook."""

    id: int
    status: str
    attempts: int
    response_status: int | None
    error: str | None


class HookOut(TypedDict):
    """A webhook with its ten most recent deliveries; no `event_types` means every event."""

    id: str
    name: str
    url: str
    kind: str
    event_types: list[str]
    urgent_only: bool
    active: bool
    recent: list[WebhookDeliveryOut]


class HookCreatedOut(HookOut):
    """A new webhook with its signing secret, shown this once."""

    secret: str


def _recent_deliveries(db: Session, hook_ids: Sequence[str]) -> dict[str, list[WebhookDelivery]]:
    """Each hook's ten most recent deliveries, newest first, in one query."""
    if not hook_ids:
        return {}
    rank = (
        func.row_number()
        .over(partition_by=WebhookDelivery.webhook_id, order_by=WebhookDelivery.id.desc())
        .label("rank")
    )
    ranked = select(WebhookDelivery.id, rank).where(WebhookDelivery.webhook_id.in_(hook_ids)).subquery()
    rows = db.scalars(
        select(WebhookDelivery)
        .join(ranked, ranked.c.id == WebhookDelivery.id)
        .where(ranked.c.rank <= RECENT_DELIVERIES)
        .order_by(WebhookDelivery.webhook_id, WebhookDelivery.id.desc())
    ).all()
    out: dict[str, list[WebhookDelivery]] = {}
    for d in rows:
        out.setdefault(d.webhook_id, []).append(d)
    return out


def _hook_out(db: Session, h: Webhook, recent: Sequence[WebhookDelivery] | None = None) -> HookOut:
    if recent is None:
        recent = _recent_deliveries(db, [h.id]).get(h.id, [])
    return {
        "id": h.id,
        "name": h.name,
        "url": h.url,
        "kind": h.kind,
        "event_types": h.event_types,
        "urgent_only": h.urgent_only,
        "active": h.active,
        "recent": [
            {
                "id": d.id,
                "status": d.status,
                "attempts": d.attempts,
                "response_status": d.response_status,
                "error": d.last_error,
            }
            for d in recent
        ],
    }


def _own_hook(db: Session, p: Principal, hook_id: str) -> Webhook:
    h = db.get(Webhook, hook_id)
    if not h or h.org_id != p.org_id:
        raise not_found("The webhook was not found")
    return h


@router.get("/webhooks")
def webhooks(p: Principal = Depends(admin), db: Session = Depends(get_db)) -> list[HookOut]:
    """The organization's webhooks, oldest first, with their recent deliveries."""
    hooks = db.scalars(select(Webhook).where(Webhook.org_id == p.org_id).order_by(Webhook.created_at, Webhook.id)).all()
    recent = _recent_deliveries(db, [h.id for h in hooks])
    return [_hook_out(db, h, recent.get(h.id, [])) for h in hooks]


def _checked_url(url: str | None) -> str:
    """An http(s) URL with a host that httpx can send to; 422 otherwise (an unreadable URL would fail
    every delivery attempt)."""
    try:
        parsed = httpx.URL(url or "")
    except httpx.InvalidURL as exc:
        raise HTTPException(422, URL_REFUSED) from exc
    if parsed.scheme not in URL_SCHEMES or not parsed.host:
        raise HTTPException(422, URL_REFUSED)
    return str(url)


def _checked_events(event_types: list[str] | None) -> list[str]:
    """The event types a webhook subscribes to (none: every event); 422 naming any BlueMeld doesn't send."""
    bad = set(event_types or []) - set(WEBHOOK_EVENTS)
    if bad:
        raise HTTPException(422, f"These are not events BlueMeld sends: {', '.join(sorted(bad))}")
    return event_types or []


@router.post("/webhooks", status_code=201)
@writable_when_archived
def create_webhook(body: WebhookIn, p: Principal = Depends(admin), db: Session = Depends(get_db)) -> HookCreatedOut:
    """Add a webhook. The response carries its signing secret, which is never shown again."""
    if not body.name:
        raise HTTPException(422, URL_REFUSED)
    url = _checked_url(body.url)
    event_types = _checked_events(body.event_types)
    secret = secrets.token_urlsafe(SECRET_BYTES)
    h = Webhook(
        org_id=p.org_id,
        name=body.name,
        url=url,
        secret=secret,
        kind=body.kind if body.kind in WEBHOOK_KINDS else WebhookKind.GENERIC,
        event_types=event_types,
        urgent_only=bool(body.urgent_only),
    )
    db.add(h)
    db.flush()  # assigns h.id, which the audit row names
    audit(db, p, "admin.webhook.created", target_type="webhook", target_id=h.id)
    db.commit()
    return {**_hook_out(db, h), "secret": secret}


@router.patch("/webhooks/{hook_id}")
@writable_when_archived
def update_webhook(
    hook_id: str, body: WebhookIn, p: Principal = Depends(admin), db: Session = Depends(get_db)
) -> HookOut:
    """Change a webhook's name, URL, kind, events, urgency filter, or whether it is active. A new
    URL and new events are checked as on create; nothing is saved when one is refused."""
    h = _own_hook(db, p, hook_id)
    if body.url is not None:
        _checked_url(body.url)
    if body.event_types is not None:
        _checked_events(body.event_types)
    for k in EDITABLE:
        v = getattr(body, k)
        if v is not None:
            setattr(h, k, v)
    audit(db, p, "admin.webhook.updated", target_type="webhook", target_id=h.id)
    db.commit()
    return _hook_out(db, h)


@router.delete("/webhooks/{hook_id}")
@writable_when_archived
def delete_webhook(hook_id: str, p: Principal = Depends(admin), db: Session = Depends(get_db)) -> dict[str, bool]:
    """Remove a webhook and its delivery history."""
    h = _own_hook(db, p, hook_id)
    db.delete(h)
    audit(db, p, "admin.webhook.deleted", target_type="webhook", target_id=hook_id)
    db.commit()
    return {"ok": True}


@router.post("/webhooks/{hook_id}/test")
@writable_when_archived
def test_webhook(hook_id: str, p: Principal = Depends(admin), db: Session = Depends(get_db)) -> dict[str, bool]:
    """Queue a test event for this webhook alone, whatever its event and urgency filters: the first
    type it subscribes to, marked `"test": true` and sent with `X-BlueMeld-Test: true`. It never
    enters the outbox, so no other webhook and not the event feed gets it. 409 while it is paused."""
    h = _own_hook(db, p, hook_id)
    if not h.active:
        raise HTTPException(409, PAUSED_TEST)
    event_type = queue_test(db, h)
    audit(db, p, "admin.webhook.tested", target_type="webhook", target_id=h.id, event=event_type)
    db.commit()
    return {"queued": True}
