"""Live updates (SPEC 4.19, and the refreshes Part 2 names): what an open stream is sent, when a
published message goes out, what a slow subscriber loses, and which topics each change refreshes."""

from __future__ import annotations

import asyncio
import json
import socket
import threading
import time
from collections.abc import Iterator
from typing import Any

import httpx
import pytest
import uvicorn
from sqlalchemy.orm import Session

from bluemeld import realtime
from bluemeld.integrations.routes import live
from bluemeld.realtime import QUEUE_LIMIT_MESSAGES, Bus, Subscriber, publish

from helpers import URGENT_BLOCK_REQUEST, client_token, new_board, prepare_version

KEEPALIVE_SECONDS = 0.2
SERVER_START_SECONDS = 10


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, dict[str, Any]]]:
    """Every message the bus broadcasts during the test: (topic, payload)."""
    out: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(realtime.bus, "broadcast", lambda topic, payload: out.append((topic, dict(payload))))
    return out


@pytest.fixture
def live_server(app, monkeypatch: pytest.MonkeyPatch) -> Iterator[str]:
    """The app served over real HTTP on a free loopback port, keeping quiet streams alive every
    0.2 s; yields its base URL. Request `demo` before this fixture so the server sees the demo."""
    monkeypatch.setattr(live, "KEEPALIVE_SECONDS", KEEPALIVE_SECONDS)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    deadline = time.time() + SERVER_START_SECONDS
    while not server.started and time.time() < deadline:
        time.sleep(0.05)
    yield f"http://127.0.0.1:{port}"
    server.should_exit = True
    thread.join(SERVER_START_SECONDS)


@pytest.fixture
def clearances(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """The clearance of every stream opened during the test."""
    seen: list[str] = []
    subscribe = realtime.bus.subscribe

    def recording(topics: set[str], clearance: str = "RED") -> Subscriber:
        seen.append(clearance)
        return subscribe(topics, clearance)

    monkeypatch.setattr(realtime.bus, "subscribe", recording)
    return seen


def _first_lines(
    base: str, path: str, count: int, login: dict[str, str] | None = None, headers: dict[str, str] | None = None
) -> list[str]:
    """Sign in (with `login`: email and password) or send `headers`, open the stream at `path`, and
    read its first `count` lines."""
    with httpx.Client(base_url=base, timeout=5, headers=headers) as c:
        if login:
            assert c.post("/v1/auth/login", json=login).status_code == 200
        with c.stream("GET", path) as r:
            lines = r.iter_lines()
            return [next(lines) for _ in range(count)]


# ---- the stream ---------------------------------------------------------------------------


def test_the_stream_says_hello_with_only_the_topics_allowed_and_keeps_alive(demo, live_server):
    ws1, ws2 = demo["ws"]["blue-1"].id, demo["ws"]["blue-2"].id

    lines = _first_lines(
        live_server,
        f"/v1/stream?topics=ws:{ws1},ws:{ws2},intel",
        4,
        login={"email": "bob@demo.test", "password": "bluemeld"},
    )

    assert lines[0] == "event: hello"
    assert json.loads(lines[1].removeprefix("data: ")) == {"topics": [f"ws:{ws2}"]}
    assert ": keepalive" in lines[2:]


def test_an_intel_stream_hears_every_marking_whatever_the_analysts_clearance(demo, live_server, clearances, client_for):
    client_for("admin").ok(
        "post",
        "/v1/admin/users",
        json={
            "display_name": "Amber Analyst",
            "email": "amber@demo.test",
            "password": "pw-amber-analyst",
            "roles": [{"role": "intel"}],
            "tlp_clearance": "AMBER",
        },
    )

    _first_lines(
        live_server, "/v1/stream?topics=intel", 1, login={"email": "amber@demo.test", "password": "pw-amber-analyst"}
    )

    assert clearances == ["RED"]


def test_a_service_accounts_stream_hears_every_marking(app, demo, live_server, clearances, client_for):
    created = client_for("admin").ok("post", "/v1/admin/api-clients", json={"name": "siem", "scopes": ["reports:read"]})
    token = client_token(client_for("admin").http, created)

    _first_lines(live_server, "/v1/stream?topics=mgmt", 1, headers={"Authorization": f"Bearer {token}"})

    assert clearances == ["RED"]


def test_a_management_stream_hears_messages_up_to_its_clearance(demo, live_server, clearances):
    _first_lines(live_server, "/v1/stream?topics=mgmt", 1, login={"email": "mara@demo.test", "password": "bluemeld"})

    assert clearances == ["AMBER"]


# ---- publishing -----------------------------------------------------------------------------


def test_a_message_waits_for_its_transaction_to_commit(db: Session, sent):
    publish(db, "intel", "queue", ttp_report_id="ttp_1")

    assert not sent


def test_a_message_is_sent_once_its_transaction_commits(db: Session, sent):
    publish(db, "intel", "queue", ttp_report_id="ttp_1")
    publish(db, "intel", "queue", ttp_report_id="ttp_1")

    db.commit()

    assert sent == [("intel", {"type": "queue", "ttp_report_id": "ttp_1"})]


async def _flood(count: int) -> Subscriber:
    """A subscriber to `intel` that has read nothing while `count` messages were broadcast."""
    bus = Bus()
    sub = bus.subscribe({"intel"})
    for n in range(count):
        bus.broadcast("intel", {"type": "queue", "n": n})
    await asyncio.sleep(0)  # the loop runs the queued deliveries
    return sub


@pytest.mark.unit
def test_a_slow_subscribers_queue_holds_a_thousand_messages_then_drops():
    sub = asyncio.run(_flood(QUEUE_LIMIT_MESSAGES + 5))

    assert (sub.queue.qsize(), sub.overflowed) == (QUEUE_LIMIT_MESSAGES, True)
    assert json.loads(sub.queue.get_nowait())["n"] == 0


# ---- what each change refreshes -------------------------------------------------------------


def test_a_new_event_refreshes_the_workspaces_map(demo, client_for, sent):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    board = new_board(lee, ws, complete=False)

    lee.ok("post", f"/v1/investigations/{board['id']}/events", json={"kind": "other", "description_analyst": "x"})

    assert (f"ws:{ws}", {"type": "map", "investigation_id": board["id"]}) in sent


def test_each_step_of_an_action_request_refreshes_the_three_queues(demo, client_for, sent):
    lee, ivy = client_for("lee"), client_for("ivy")
    board = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    request = lee.ok("post", f"/v1/investigations/{board['id']}/action-requests", json=URGENT_BLOCK_REQUEST)
    sent.clear()

    ivy.ok("post", f"/v1/action-requests/{request['id']}/endorse", json={})

    assert {"intel", "mgmt", "gold"} <= {t for t, p in sent if p.get("action_request_id") == request["id"]}


def test_entering_management_tells_management_with_the_versions_tlp(demo, client_for, sent):
    lee, ian = client_for("lee"), client_for("ian")
    ttp = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    lee.ok("post", f"/v1/ttp-reports/{ttp}/submit")
    prepare_version(ian, ttp, tlp="RED")

    version = ian.ok("post", f"/v1/intel/ttp-reports/{ttp}/forward")["version"]

    assert ("mgmt", {"type": "versions", "version_id": version["id"], "tlp": "RED"}) in sent


def test_a_cop_release_tells_each_workspace_management_and_intel(demo, client_for, sent):
    ws = demo["ws"]["blue-1"].id

    release = client_for("ian").ok("post", "/v1/intel/cop/releases", json={"workspace_ids": [ws], "tlp": "GREEN"})

    assert (f"ws:{ws}", {"type": "cop", "release_id": release["id"]}) in sent
    assert ("mgmt", {"type": "cop", "release_id": release["id"], "tlp": "GREEN"}) in sent
    assert ("intel", {"type": "cop", "release_id": release["id"]}) in sent


def test_a_brief_version_tells_management_with_its_tlp(demo, client_for, sent):
    ian = client_for("ian")
    actor = next(a for a in ian.ok("get", "/v1/threat-actors") if a["name"] == "INVOICE SPIDER")

    ian.ok("post", f"/v1/intel/threat-actors/{actor['id']}/brief/publish", json={"change_note": "Adds T5."})

    assert [p["tlp"] for t, p in sent if t == "mgmt" and p["type"] == "briefs"] == ["AMBER"]
