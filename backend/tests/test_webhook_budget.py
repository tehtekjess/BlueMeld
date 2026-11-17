"""Webhook delivery has a time budget per worker round, and runs after jobs and scheduled bulletins,
so a slow or dead endpoint never holds the worker up (DEV.md, quirk 8).

A round used to send up to 100 deliveries one after another, each waiting up to 10 s for a dead
endpoint, before it ran the scheduled bulletins; the next round's jobs waited for it too."""

from __future__ import annotations

import time
from typing import Any, Final

import httpx
import pytest
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from bluemeld import worker
from bluemeld.bulletins.models import Bulletin, BulletinStatus
from bluemeld.db import utcnow
from bluemeld.integrations import webhooks
from bluemeld.integrations.models import DeliveryStatus, Job, JobStatus, Outbox, WebhookDelivery
from bluemeld.integrations.outbox import enqueue

from helpers import new_board

pytestmark = pytest.mark.regression

# The fake endpoint takes this long to answer; the round's budget is a few of its answers.
SLOW_SEND_SECONDS: Final = 0.3
BUDGET_SECONDS: Final = 0.7
DELIVERIES: Final = 12
# Room for the test's own bookkeeping on a busy machine.
SLACK_SECONDS: Final = 0.5


class SlowEndpoint:
    """A webhook receiver that takes `SLOW_SEND_SECONDS` to answer, recording what happened when
    (`order`, shared with the test's other markers)."""

    def __init__(self, order: list[str]) -> None:
        self.order = order

    def client(self) -> httpx.Client:
        def answer(_request: httpx.Request) -> httpx.Response:
            self.order.append("webhook")
            time.sleep(SLOW_SEND_SECONDS)
            return httpx.Response(200)

        return httpx.Client(transport=httpx.MockTransport(answer))


def _due_deliveries(demo: Any, db: Session, client_for: Any) -> None:
    """`DELIVERIES` deliveries due now, to one webhook, and nothing else waiting in the outbox."""
    db.execute(update(Outbox).values(dispatched=True))
    db.commit()
    admin, lee = client_for("admin"), client_for("lee")
    admin.ok(
        "post",
        "/v1/admin/webhooks",
        json={"name": "slow", "url": "https://slow.example/hook", "event_types": ["investigation.created"]},
    )
    ws = demo["ws"]["blue-1"].id
    for n in range(DELIVERIES):
        lee.ok("post", f"/v1/workspaces/{ws}/investigations", json={"title": f"Board {n}"})
    assert webhooks.fan_out(db) == DELIVERIES


def _pending(db: Session) -> int:
    db.expire_all()
    rows = db.scalars(select(WebhookDelivery).where(WebhookDelivery.status == DeliveryStatus.PENDING)).all()
    return len(rows)


def test_a_delivery_round_stops_starting_sends_once_its_budget_is_spent(demo, db, client_for, monkeypatch):
    """Regression: a round sent every due delivery (up to 100, each up to 10 s) before it returned."""
    monkeypatch.setattr(webhooks, "DELIVERY_BUDGET_SECONDS", BUDGET_SECONDS)
    _due_deliveries(demo, db, client_for)
    order: list[str] = []

    with SlowEndpoint(order).client() as c:
        began = time.monotonic()
        sent = webhooks.deliver_due(db, "https://bluemeld.example", c)
        took = time.monotonic() - began
        rest = webhooks.deliver_due(db, "https://bluemeld.example", c)

    assert 0 < sent < DELIVERIES and took < BUDGET_SECONDS + SLOW_SEND_SECONDS + SLACK_SECONDS, (sent, took)
    assert rest > 0 and _pending(db) == DELIVERIES - sent - rest  # the next round carries on


def test_a_worker_round_runs_jobs_and_bulletins_before_slow_webhooks(demo, db, client_for, monkeypatch):
    """Regression: the round sent webhooks before the scheduled bulletins, and the next round's jobs
    waited behind them, for as long as every send took."""
    monkeypatch.setattr(webhooks, "DELIVERY_BUDGET_SECONDS", BUDGET_SECONDS)
    order: list[str] = []
    endpoint = SlowEndpoint(order)
    monkeypatch.setattr(webhooks, "_delivery_client", endpoint.client)
    monkeypatch.setitem(worker.JOB_HANDLERS, "probe", lambda _db, _payload: order.append("job"))
    real_bulletins = worker.publish_scheduled_bulletins

    def bulletins() -> int:
        order.append("bulletins")
        return real_bulletins()

    monkeypatch.setattr(worker, "publish_scheduled_bulletins", bulletins)
    ian = client_for("ian")
    b = ian.ok("post", "/v1/intel/bulletins", json={"title": "Scheduled", "all_workspaces": True})
    ian.ok("post", f"/v1/intel/bulletins/{b['id']}/publish", json={"scheduled_for": "2099-01-01T00:00:00Z"})
    db.execute(update(Bulletin).where(Bulletin.id == b["id"]).values(scheduled_for=utcnow()))
    _due_deliveries(demo, db, client_for)
    new_board(client_for("lee"), demo["ws"]["blue-1"].id, complete=False)  # more for the next round
    db.execute(update(Job).values(status=JobStatus.DONE))  # the boards' coach jobs: not this test's
    job = enqueue(db, "probe", {}, org_id=None)
    db.commit()

    began = time.monotonic()
    worker.tick({})
    took = time.monotonic() - began

    db.expire_all()
    assert order[:2] == ["job", "bulletins"] and set(order[2:]) == {"webhook"}, order
    assert db.get_one(Job, job.id).status == JobStatus.DONE
    assert db.get_one(Bulletin, b["id"]).status == BulletinStatus.PUBLISHED
    assert took < BUDGET_SECONDS + SLOW_SEND_SECONDS + 2 * SLACK_SECONDS, f"the round took {took:.2f} s"
