"""Live updates, the pull feed and webhooks (SPEC 2.18, 4.18, 4.19), as wave 2 of the bug hunt
found them: a feed that stalled, a webhook URL that stopped the worker, a stream that outlived its
access, a subscriber that fell behind in silence, a rollback that let a message through, and an
urgent request whose execution paged without "URGENT: "."""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from typing import Any, Final

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from bluemeld import realtime, worker
from bluemeld.bulletins.models import Bulletin, BulletinStatus
from bluemeld.db import utcnow
from bluemeld.integrations import webhooks
from bluemeld.integrations.chat import chat_text
from bluemeld.integrations.models import Outbox, Webhook, WebhookDelivery
from bluemeld.integrations.routes import live
from bluemeld.realtime import QUEUE_LIMIT_MESSAGES, Bus, publish

from conftest import UserClient
from helpers import URGENT_BLOCK_REQUEST, client_token, new_board, served

# How often the test server's streams check their caller again (the real stream: every 15 s).
FAST_KEEPALIVE_SECONDS: Final = 0.2
# How long a test waits for a stream to end before it fails.
STREAM_END_TIMEOUT_SECONDS: Final = 5


# ---- the pull feed --------------------------------------------------------------------------


def test_a_workspace_limited_client_reads_past_other_teams_events(app, demo, client_for):
    """Regression: the feed filtered a page to the client's workspaces after its limit, so a page
    of other teams' events came back empty with `next == since`, and the client read it forever."""
    admin, lee, bob = client_for("admin"), client_for("lee"), client_for("bob")
    blue1, blue2 = demo["ws"]["blue-1"].id, demo["ws"]["blue-2"].id
    created = admin.ok(
        "post", "/v1/admin/api-clients", json={"name": "siem", "scopes": ["feed:read"], "workspace_ids": [blue2]}
    )
    anon = TestClient(app)
    bearer = {"Authorization": f"Bearer {client_token(anon, created)}"}
    since = anon.get("/v1/events?limit=1000", headers=bearer).json()["next"]
    for n in range(3):
        lee.ok("post", f"/v1/workspaces/{blue1}/investigations", json={"title": f"Blue 1 board {n}"})
    theirs = bob.ok("post", f"/v1/workspaces/{blue2}/investigations", json={"title": "Blue 2 board"})

    page = anon.get(f"/v1/events?since={since}&limit=2", headers=bearer).json()

    assert [e["payload"]["investigation"]["id"] for e in page["events"]] == [theirs["investigation"]["id"]]
    assert page["next"] == page["events"][0]["cursor"]


# ---- webhooks and the worker ----------------------------------------------------------------


@pytest.mark.parametrize("url", ["https://[::1/hook", "http://", "ftp://files.example/hook", "hooks.example/x"])
def test_a_webhook_url_that_cannot_be_sent_to_is_refused(demo, client_for, url):
    """Regression: a URL httpx can't read (an unclosed IPv6 bracket) passed the scheme check, and
    every delivery to it raised past the worker's error handling."""
    admin = client_for("admin")
    good = admin.ok("post", "/v1/admin/webhooks", json={"name": "siem", "url": "https://siem.example/hook"})

    created = admin.post("/v1/admin/webhooks", json={"name": "bad", "url": url})
    edited = admin.patch(f"/v1/admin/webhooks/{good['id']}", json={"url": url})

    assert (created.status_code, edited.status_code) == (422, 422)
    assert created.json()["detail"] == "Name and an http(s) URL are required"
    assert admin.ok("get", "/v1/admin/webhooks")[0]["url"] == "https://siem.example/hook"


def _deliveries(db: Session, hook_id: str) -> list[WebhookDelivery]:
    db.expire_all()
    return list(db.scalars(select(WebhookDelivery).where(WebhookDelivery.webhook_id == hook_id)).all())


def test_a_delivery_to_a_url_httpx_cannot_read_is_a_failed_attempt(demo, db, client_for):
    """Regression: `httpx.InvalidURL` is no `HTTPError`, so a webhook stored with such a URL (before
    URLs were checked) raised out of the delivery round: the attempt was never counted, and every
    later delivery in the round, to any webhook, waited behind it."""
    for o in db.scalars(select(Outbox)).all():
        o.dispatched = True
    db.commit()
    admin = client_for("admin")
    bad = admin.ok("post", "/v1/admin/webhooks", json={"name": "bad", "url": "https://bad.example/hook"})
    good = admin.ok("post", "/v1/admin/webhooks", json={"name": "good", "url": "https://good.example/hook"})
    db.execute(update(Webhook).where(Webhook.id == bad["id"]).values(url="https://[::1/hook"))
    db.commit()
    new_board(client_for("lee"), demo["ws"]["blue-1"].id, complete=False)
    received: list[str] = []

    def receive(request: httpx.Request) -> httpx.Response:
        received.append(str(request.url))
        return httpx.Response(200)

    sink = httpx.Client(transport=httpx.MockTransport(receive))

    webhooks.fan_out(db)
    webhooks.deliver_due(db, "https://bluemeld.example", sink)

    [failed] = _deliveries(db, bad["id"])
    assert (failed.status, failed.attempts) == ("pending", 1) and "Invalid port" in (failed.last_error or "")
    assert [d.status for d in _deliveries(db, good["id"])] == ["delivered"]
    assert received == ["https://good.example/hook"]


def test_a_failing_part_of_a_worker_round_leaves_the_others_running(demo, db, client_for, monkeypatch):
    """Regression: the round ran its parts in a row, so an error in sending webhooks also stopped
    the scheduled bulletins and the hourly clean-ups, round after round."""
    ian = client_for("ian")
    b = ian.ok("post", "/v1/intel/bulletins", json={"title": "Scheduled", "all_workspaces": True})
    ian.ok("post", f"/v1/intel/bulletins/{b['id']}/publish", json={"scheduled_for": "2099-01-01T00:00:00Z"})
    db.execute(update(Bulletin).where(Bulletin.id == b["id"]).values(scheduled_for=utcnow()))
    db.commit()

    def broken() -> None:
        raise httpx.InvalidURL("Invalid port: ':1'")

    monkeypatch.setattr(worker, "send_webhooks", broken)

    worker.tick({})

    db.expire_all()
    assert db.get_one(Bulletin, b["id"]).status == BulletinStatus.PUBLISHED


def test_an_urgent_requests_execution_pages_as_urgent(demo, db, client_for):
    """Regression: the chat message for an executed (or failed) urgent request had no "URGENT: ",
    though every other step of an urgent request starts with it (SPEC 4.18)."""
    lee, ivy, mara, gus = client_for("lee"), client_for("ivy"), client_for("mara"), client_for("gus")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    ar = lee.ok("post", f"/v1/investigations/{b['id']}/action-requests", json=URGENT_BLOCK_REQUEST)
    ivy.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={})
    mara.ok("post", f"/v1/action-requests/{ar['id']}/approve", json={})
    gus.ok("post", f"/v1/gold/tasks/{ar['id']}/executed", json={"outcome": "Blocked"})
    [sent] = [
        o
        for o in db.scalars(select(Outbox).where(Outbox.event_type == "action_request.executed")).all()
        if o.payload["action_request"]["id"] == ar["id"]
    ]

    text = chat_text(sent.event_type, {**sent.payload, "urgent": sent.urgent}, "https://bluemeld.example")

    assert text.startswith("URGENT: Executed: ")


# ---- the live-update bus ------------------------------------------------------------------------


def test_a_rollback_drops_what_was_published_since_the_last_commit(app, db, monkeypatch):
    """Regression: a message published after a commit, with no database work since, survived a
    rollback (no database transaction to roll back, so `after_rollback` never fired) and went out
    with the next commit."""
    sent: list[object] = []
    monkeypatch.setattr(realtime.bus, "broadcast", lambda _topic, payload: sent.append(payload["type"]))
    publish(db, "intel", "kept")
    db.commit()

    publish(db, "intel", "dropped")
    db.rollback()
    db.commit()

    assert sent == ["kept"]


class _Connected:
    """A request whose client never goes away."""

    @staticmethod
    async def is_disconnected() -> bool:
        return False


def test_a_subscriber_that_falls_behind_has_its_stream_ended():
    """Regression: a subscriber whose queue was full lost messages in silence and kept its stream,
    so the page never refetched what it missed; now the stream ends and the client reconnects."""

    async def overflow() -> tuple[bool, list[str]]:
        bus = Bus()
        sub = bus.subscribe({"intel"})
        for n in range(QUEUE_LIMIT_MESSAGES + 1):
            bus.broadcast("intel", {"type": "queue", "n": n})
        await asyncio.sleep(0)  # the loop runs the queued deliveries
        request: Any = _Connected()
        return sub.overflowed, [chunk async for chunk in live.stream_events(request, sub)]

    overflowed, chunks = asyncio.run(overflow())

    assert overflowed and chunks == []


# ---- an open stream rechecks who is listening ----------------------------------------------


def _signed_in(base: str, email: str) -> tuple[httpx.Client, str]:
    c = httpx.Client(base_url=base, timeout=STREAM_END_TIMEOUT_SECONDS)
    r = c.post("/v1/auth/login", json={"email": email, "password": "bluemeld"})
    assert r.status_code == 200
    return c, str(r.json()["csrf_token"])


def _lines_until_the_stream_ends(lines: Iterator[str]) -> list[str]:
    """Every line the stream still sends; raises `httpx.ReadTimeout` if it is still open after the timeout."""
    return [line for line in lines if line]


@pytest.mark.parametrize("change", ["sign-out", "removed from the team"])
def test_an_open_stream_ends_once_its_caller_may_no_longer_follow_it(app, demo, client_for, monkeypatch, change):
    """Regression: a stream checked its caller only when it connected, so someone signed out, or
    taken off the team, kept receiving the team's updates until they closed the tab."""
    monkeypatch.setattr(live, "KEEPALIVE_SECONDS", FAST_KEEPALIVE_SECONDS)
    ws = demo["ws"]["blue-1"].id
    lee_id = demo["users"]["lee"].id
    admin: UserClient = client_for("admin")
    with served(app) as base:
        lee, csrf = _signed_in(base, "lee@demo.test")
        with lee.stream("GET", f"/v1/stream?topics=ws:{ws}") as stream:
            lines = stream.iter_lines()
            assert next(lines).startswith("event: hello")
            assert ": keepalive" in [next(lines) for _ in range(3)]  # still allowed: the stream stays open
            if change == "sign-out":
                assert lee.post("/v1/auth/logout", headers={"x-csrf-token": csrf}).status_code == 200
            else:
                admin.ok("patch", f"/v1/admin/users/{lee_id}", json={"roles": []})

            rest = _lines_until_the_stream_ends(lines)

        assert all(line.startswith(":") for line in rest)  # nothing for the team after the change
        lee.close()
