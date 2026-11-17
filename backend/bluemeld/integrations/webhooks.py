"""Webhook fan-out from the outbox: signed (HMAC-SHA256), retried with backoff. Chat
subscribers (Slack, Teams) get a message template; urgent action requests page them. An admin's
test event goes to the one webhook tested, and never through the outbox."""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Final

import httpx
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..config import get_settings
from ..core.models import Organization
from ..core.security import hmac_sha256
from ..db import utcnow
from ..serialize import iso
from .chat import CHAT_ESCAPES, Labels, chat_text
from .egress import PublicTransport
from .models import DeliveryStatus, Outbox, Webhook, WebhookDelivery, WebhookKind

log = logging.getLogger("bluemeld.webhooks")
MAX_ATTEMPTS = 8
# A failed delivery waits BASE * 2**attempts seconds, at most MAX, before the next try.
BACKOFF_BASE_SECONDS: Final = 5
BACKOFF_MAX_SECONDS: Final = 3600
DELIVERY_TIMEOUT_SECONDS: Final = 10
FAN_OUT_BATCH: Final = 500
DELIVERY_BATCH: Final = 100
# A delivery round starts no new send once it has run this long, and leaves the rest for the
# worker's next round: with a dead endpoint each send can wait DELIVERY_TIMEOUT_SECONDS, so a round
# of DELIVERY_BATCH sends could otherwise hold the worker (and every job behind it) for minutes. A
# round lasts at most this plus one send.
DELIVERY_BUDGET_SECONDS: Final = 5.0
MAX_ERROR_CHARS: Final = 500
# How long a delivery a worker has taken stays its own: longer than one send can take, so no
# other worker sends it meanwhile; a worker that dies mid-send leaves it due again after this.
DELIVERY_LEASE: Final = timedelta(seconds=DELIVERY_TIMEOUT_SECONDS * 6)
# Subscribers that get one chat sentence instead of BlueMeld's JSON.
CHAT_KINDS: Final = frozenset({WebhookKind.SLACK, WebhookKind.TEAMS})
# A test delivery has no outbox event; it names this one instead (outbox ids start at 1).
TEST_OUTBOX_ID: Final = 0
# The event a test sends for a webhook that subscribes to every event.
DEFAULT_TEST_EVENT: Final = "investigation.created"
TEST_HEADER: Final = "X-BlueMeld-Test"
# What a test event carries besides `event` and `occurred_at`: an investigation that doesn't exist.
TEST_PAYLOAD: Final = {
    "test": True,
    "investigation": {"id": "inv_test", "number": 0, "title": "Webhook test", "workspace_id": None, "status": "open"},
}


@dataclass(frozen=True)
class HookTestEvent:
    """A webhook's test event: sent to that webhook alone and built when it is sent, so it is never
    in the outbox or the event feed. It has the fields of an outbox event that a delivery sends."""

    event_type: str
    payload: Mapping[str, Any]
    created_at: datetime = field(default_factory=utcnow)
    id: None = None
    urgent: bool = False


# What a delivery sends: an event from the outbox, or a webhook's test event.
SentEvent = Outbox | HookTestEvent


def hook_test_event_type(hook: Webhook) -> str:
    """The event a test of `hook` sends: the first it subscribes to, or a new investigation."""
    return hook.event_types[0] if hook.event_types else DEFAULT_TEST_EVENT


def queue_test(db: Session, hook: Webhook) -> str:
    """Queue a test delivery to `hook` alone, whatever its event and urgency filters; returns the
    event type it will send. The caller commits; the worker sends it like any delivery."""
    db.add(WebhookDelivery(webhook_id=hook.id, outbox_id=TEST_OUTBOX_ID))
    return hook_test_event_type(hook)


def _test_event(hook: Webhook) -> HookTestEvent:
    event_type = hook_test_event_type(hook)
    return HookTestEvent(event_type, {"event": event_type, "occurred_at": iso(utcnow()), **TEST_PAYLOAD})


def body_for(hook: Webhook, ob: SentEvent, base_url: str, labels: Labels | None = None) -> bytes:
    """The request body for `hook`: a chat message for Slack and Teams, BlueMeld's JSON otherwise
    (marked `"test": true` for a test event)."""
    if hook.kind in CHAT_KINDS:
        payload = {**ob.payload, "urgent": ob.urgent}
        text = chat_text(ob.event_type, payload, base_url, labels, escape=CHAT_ESCAPES[hook.kind])
        return json.dumps({"text": text}).encode()
    body: dict[str, Any] = {
        "id": ob.id,
        "type": ob.event_type,
        "urgent": ob.urgent,
        "created_at": iso(ob.created_at),
        "data": ob.payload,
    }
    if isinstance(ob, HookTestEvent):
        body["test"] = True
    return json.dumps(body, default=str).encode()


def claim_outbox(db: Session, outbox_id: int) -> bool:
    """Mark an outbox entry dispatched, as one statement that only an undispatched entry passes;
    returns whether this worker did. Two workers fanning out at the same instant find the same
    entries, and only one may make their deliveries."""
    claimed = db.execute(
        update(Outbox).where(Outbox.id == outbox_id, Outbox.dispatched.is_(False)).values(dispatched=True)
    )
    return bool(claimed.rowcount)  # type: ignore[attr-defined]  # an UPDATE's result is a CursorResult


def fan_out(db: Session) -> int:
    """Create delivery rows for undispatched outbox entries (each entry's once, see `claim_outbox`)."""
    rows = db.scalars(select(Outbox).where(Outbox.dispatched.is_(False)).order_by(Outbox.id).limit(FAN_OUT_BATCH)).all()
    for ob in rows:
        if not claim_outbox(db, ob.id):
            continue
        hooks = db.scalars(
            select(Webhook)
            .where(Webhook.org_id == ob.org_id, Webhook.active.is_(True))
            .order_by(Webhook.created_at, Webhook.id)
        ).all()
        for h in hooks:
            if h.event_types and ob.event_type not in h.event_types:
                continue
            if h.urgent_only and not ob.urgent:
                continue
            db.add(WebhookDelivery(webhook_id=h.id, outbox_id=ob.id))
    db.commit()
    return len(rows)


def _signed_headers(hook: Webhook, ob: SentEvent, delivery_id: int, body: bytes) -> dict[str, str]:
    """Headers for one delivery; the signature covers `<timestamp>.<body>` under the hook's secret.
    A test event also says so (`X-BlueMeld-Test: true`)."""
    ts = str(int(time.time()))
    sig = hmac_sha256(hook.secret, ts.encode() + b"." + body)
    headers = {
        "Content-Type": "application/json",
        "X-BlueMeld-Event": ob.event_type,
        "X-BlueMeld-Delivery": str(delivery_id),
        "X-BlueMeld-Timestamp": ts,
        "X-BlueMeld-Signature": f"sha256={sig}",
    }
    if isinstance(ob, HookTestEvent):
        headers[TEST_HEADER] = "true"
    return headers


def _backoff(attempts: int) -> timedelta:
    return timedelta(seconds=min(BACKOFF_MAX_SECONDS, BACKOFF_BASE_SECONDS * 2**attempts))


def _attempt(client: httpx.Client, d: WebhookDelivery, url: str, *, body: bytes, headers: Mapping[str, str]) -> None:
    """Send one delivery and record the outcome: delivered, due again later, or failed for good.

    A URL httpx can't read (`InvalidURL`, which is not an `HTTPError`; a webhook saved before URLs
    were checked) counts as a failed attempt like a network error, so it never stops the round.
    """
    d.attempts += 1
    try:
        r = client.post(url, content=body, headers=headers)
        d.response_status = r.status_code
        if not r.is_success:
            raise httpx.HTTPStatusError(f"HTTP {r.status_code}", request=r.request, response=r)
    except (httpx.HTTPError, httpx.InvalidURL) as e:
        _not_delivered(d, e)
        return
    _delivered(d)


def _delivered(d: WebhookDelivery) -> None:
    d.status = DeliveryStatus.DELIVERED
    d.delivered_at = utcnow()
    d.last_error = None


def _not_delivered(d: WebhookDelivery, error: httpx.HTTPError | httpx.InvalidURL) -> None:
    """Keep the error; try again after a backoff, or give up after MAX_ATTEMPTS."""
    d.last_error = str(error)[:MAX_ERROR_CHARS]
    if d.attempts >= MAX_ATTEMPTS:
        d.status = DeliveryStatus.FAILED
    else:
        d.next_attempt_at = utcnow() + _backoff(d.attempts)


class _Labels:
    """Each organization's display labels, read once per delivery run."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.by_org: dict[str, dict[str, str]] = {}

    def of(self, org_id: str) -> dict[str, str]:
        """The organization's labels; none for an organization that no longer exists."""
        if org_id not in self.by_org:
            org = self.db.get(Organization, org_id)
            self.by_org[org_id] = org.labels() if org else {}
        return self.by_org[org_id]


def _deliver(db: Session, client: httpx.Client, d: WebhookDelivery, *, base_url: str, labels: _Labels) -> None:
    hook = db.get(Webhook, d.webhook_id)
    ob: SentEvent | None = None
    if hook is not None:
        ob = _test_event(hook) if d.outbox_id == TEST_OUTBOX_ID else db.get(Outbox, d.outbox_id)
    if not hook or not ob or not hook.active:
        d.status = DeliveryStatus.FAILED
        return
    body = body_for(hook, ob, base_url, labels.of(hook.org_id))
    _attempt(client, d, hook.url, body=body, headers=_signed_headers(hook, ob, d.id, body))


def _delivery_client() -> httpx.Client:
    """The client deliveries go out on: public addresses only, unless the operator allows private
    ones, and redirects are never followed (a 3xx answer is a failed delivery)."""
    transport = None if get_settings().webhook_allow_private else PublicTransport()
    return httpx.Client(timeout=DELIVERY_TIMEOUT_SECONDS, transport=transport, follow_redirects=False)


def claim_delivery(db: Session, delivery_id: int) -> bool:
    """Take a due delivery for this worker and commit: it is not due again for `DELIVERY_LEASE`,
    so another worker delivering at the same instant (which found it due too) leaves it alone.
    Returns whether this worker took it."""
    now = utcnow()
    claimed = db.execute(
        update(WebhookDelivery)
        .where(
            WebhookDelivery.id == delivery_id,
            WebhookDelivery.status == DeliveryStatus.PENDING,
            WebhookDelivery.next_attempt_at <= now,
        )
        .values(next_attempt_at=now + DELIVERY_LEASE)
        .execution_options(synchronize_session=False)
    )
    db.commit()
    return bool(claimed.rowcount)  # type: ignore[attr-defined]  # an UPDATE's result is a CursorResult


def deliver_due(db: Session, base_url: str, client: httpx.Client | None = None) -> int:
    """Send the deliveries that are due and this worker takes (`claim_delivery`), sign each, and
    commit each outcome; once `DELIVERY_BUDGET_SECONDS` have passed, leave the rest for the next
    round.

    Args:
        db: A session of the worker's own; this commits.
        base_url: BlueMeld's address, for the links in chat messages.
        client: The HTTP client to send with (tests pass a fake); one is made and closed otherwise.

    Returns:
        How many deliveries this worker sent (or gave up on).
    """
    due = db.scalars(
        select(WebhookDelivery.id)
        .where(WebhookDelivery.status == DeliveryStatus.PENDING, WebhookDelivery.next_attempt_at <= utcnow())
        .order_by(WebhookDelivery.id)
        .limit(DELIVERY_BATCH)
    ).all()
    own = client is None
    client = client or _delivery_client()
    labels = _Labels(db)
    sent = 0
    stop_at = time.monotonic() + DELIVERY_BUDGET_SECONDS
    try:
        for delivery_id in due:
            if time.monotonic() >= stop_at:
                break  # still due: the next round sends it
            if not claim_delivery(db, delivery_id):
                continue
            d = db.get_one(WebhookDelivery, delivery_id, populate_existing=True)
            _deliver(db, client, d, base_url=base_url, labels=labels)
            db.commit()
            sent += 1
    finally:
        if own:
            client.close()
    return sent
