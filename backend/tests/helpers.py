"""API-level helpers shared by the suites."""

from __future__ import annotations

import copy
import socket
import threading
import time
from collections.abc import Callable, Iterator, Sequence
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass, field
from http import HTTPStatus
from typing import TYPE_CHECKING, Any, NotRequired, TypedDict

import pytest
import uvicorn
from fastapi import FastAPI
from fastapi.testclient import TestClient as RawClient
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from bluemeld.boards.models import Investigation
from bluemeld.db import engine
from bluemeld.integrations.models import Outbox

from conftest import run_jobs

if TYPE_CHECKING:
    from starlette.testclient import TestClient

    from conftest import UserClient


# The fields of an event suggestion that the board copies into the event it creates.
SUGGESTED_EVENT_FIELDS = (
    "occurred_at",
    "precision",
    "kind",
    "source",
    "target",
    "principal",
    "description_analyst",
)


# The urgent request a team raises in many tests: block a C2 address at the firewall.
URGENT_BLOCK_REQUEST: dict[str, object] = {
    "action_key": "block_ip_firewall",
    "target": "198.51.100.99",
    "scope": "all egress",
    "justification": "Active C2",
    "urgency": "urgent",
}


class RivalFirst:
    """Stands in for a function a route calls, and runs a rival's whole request first, once: the rival
    lands between this request's reads and its writes, as when two people press the same button at the
    same instant. Every call, the rival's own included, then runs the real function.

    Patch it where the route looks the function up: `monkeypatch.setattr(board_service,
    "create_investigation", RivalFirst(board_service.create_investigation, lambda: ...))`.
    """

    def __init__(self, real: Callable[..., Any], rival: Callable[[], Any]) -> None:
        self.real = real
        self.rival = rival
        self.started = False
        self.rival_response: Any = None

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        if not self.started:
            self.started = True  # the rival's own call goes straight to the real function
            self.rival_response = self.rival()
        return self.real(*args, **kwargs)


class Board(TypedDict):
    """What new_board made: the board's id and the parsed JSON of each thing it posted."""

    id: str
    card: Any
    evidence: Any
    event: NotRequired[Any]
    ttp: NotRequired[Any]


def new_board(
    c: UserClient,
    ws_id: str,
    title: str = "Beacon from WKS-OPS-11",
    host: str = "WKS-OPS-11",
    ip: str = "198.51.100.99",
    complete: bool = True,
) -> Board:
    """Create a board through the API; with `complete` it has an event with observables and
    evidence behind it, and a T1071.001 TTP report drafted from that event that passes the
    template's required items."""
    board = c.ok("post", f"/v1/workspaces/{ws_id}/investigations", json={"title": title})
    inv = board["investigation"]["id"]
    card = c.ok(
        "post",
        f"/v1/investigations/{inv}/cards",
        json={"body": f"2026-09-20T10:00:00Z proxy src={host} dst={ip} method=POST uri=/beacon", "kind": "excerpt"},
    )
    ev = c.ok("post", f"/v1/cards/{card['id']}/promote-evidence", json={"caption": "proxy log"})
    out: Board = {"id": inv, "card": card, "evidence": ev}
    if not complete:
        return out
    c.ok(
        "post",
        f"/v1/investigations/{inv}/observables",
        json={"type": "host", "value": host, "evidence_ids": [ev["id"]]},
    )
    c.ok("post", f"/v1/investigations/{inv}/observables", json={"type": "ip", "value": ip, "evidence_ids": [ev["id"]]})
    event = c.ok(
        "post",
        f"/v1/investigations/{inv}/events",
        json={
            "occurred_at": "2026-09-20T10:00:00Z",
            "kind": "connection",
            "source": {"type": "host", "value": host},
            "target": {"type": "ip", "value": ip},
            "description_analyst": f"{host} beacons to {ip}",
            "evidence_ids": [ev["id"]],
        },
    )
    out["event"] = event
    c.ok(
        "patch",
        f"/v1/investigations/{inv}",
        json={
            "summary": f"{host} beacons to {ip} every minute over HTTPS.",
            "assessment": "Likely C2.",
            "assessment_confidence": "medium",
        },
    )
    ttp = c.ok(
        "post",
        f"/v1/investigations/{inv}/ttp-reports",
        json={"attack_id": "T1071.001", "event_ids": [event["id"]], "card_ids": [card["id"]], "confidence": "high"},
    )
    out["ttp"] = ttp
    return out


def prepare_version(ian: UserClient, ttp_id: str, tlp: str = "AMBER", note: str = "Initial report.") -> Any:
    """The Intel lead's version check: management text, TLP, change note, event descriptions."""
    draft = ian.ok("get", f"/v1/intel/ttp-reports/{ttp_id}/version-draft")
    events = [
        {
            "id": e["id"],
            "description_management": e["description_management"] or "A workstation contacted an outside server.",
        }
        for e in draft["events"]
    ]
    return ian.ok(
        "put",
        f"/v1/intel/ttp-reports/{ttp_id}/version-draft",
        json={
            "tlp": tlp,
            "change_note": note,
            "management_text": draft["management_text"]
            or "A workstation was talking to an outside server; it is contained.",
            "events": events,
        },
    )


def to_management(
    c_team: UserClient, ian: UserClient, ttp_id: str, tlp: str = "AMBER", note: str = "Initial report."
) -> dict[str, Any]:
    """Submit the team's TTP report and have Intel forward it; returns the new version (JSON)."""
    c_team.ok("post", f"/v1/ttp-reports/{ttp_id}/submit")
    prepare_version(ian, ttp_id, tlp, note)
    version = ian.ok("post", f"/v1/intel/ttp-reports/{ttp_id}/forward")["version"]
    assert isinstance(version, dict), version
    return version


def outbox(db: Session, event_type: str | None = None) -> list[Outbox]:
    """Every outbox event so far (of `event_type` when given), oldest first, freshly read."""
    db.expire_all()
    stmt = select(Outbox).order_by(Outbox.id)
    if event_type:
        stmt = stmt.where(Outbox.event_type == event_type)
    return list(db.scalars(stmt).all())


def stage_review_id(db: Session, ttp_id: str, stage: str) -> str:
    """The review a TTP report's latest move into pipeline `stage` opened, from the outbox."""
    moves = [
        o.payload["review_id"]
        for o in outbox(db, "ttp_report.stage_changed")
        if o.payload["ttp_report"]["id"] == ttp_id and o.payload["stage"]["key"] == stage
    ]
    return str(moves[-1])


def add_connection(c: UserClient, inv_id: str, host: str, ip: str) -> Any:
    """Post a connection event on the board: `host` reached `ip` at 10:00 on 24 September 2026."""
    return c.ok(
        "post",
        f"/v1/investigations/{inv_id}/events",
        json={
            "occurred_at": "2026-09-24T10:00:00Z",
            "kind": "connection",
            "source": {"type": "host", "value": host},
            "target": {"type": "ip", "value": ip},
            "description_analyst": "x",
        },
    )


def fill_beacon_report(c: UserClient, ttp_id: str) -> None:
    """Fill a TTP report the template can't complete: a beacon seen in NetFlow only, from one host."""
    c.ok(
        "patch",
        f"/v1/ttp-reports/{ttp_id}",
        json={
            "attack_id": "T1071.001",
            "behavior": "Beacon seen in NetFlow only",
            "confidence": "low",
            "first_seen": "2026-09-24T09:00:00Z",
        },
    )
    c.ok(
        "put",
        f"/v1/ttp-reports/{ttp_id}/systems",
        json={"systems": [{"type": "host", "value": "WKS-OPS-11", "role": "source"}]},
    )


def client_token(anon: TestClient, client: Any) -> str:
    """A client-credentials access token for an API client (the created client's JSON, secret included)."""
    r = anon.post(
        "/v1/oauth/token",
        data={
            "grant_type": "client_credentials",
            "client_id": client["client_id"],
            "client_secret": client["client_secret"],
        },
    )
    assert r.status_code == 200, r.text
    return str(r.json()["access_token"])


# How long a call held by `held_together` waits for the others before the test gives up.
HELD_TOGETHER_TIMEOUT_SECONDS = 10


@contextmanager
def held_together(monkeypatch: pytest.MonkeyPatch, targets: Sequence[tuple[Any, str]], parties: int) -> Iterator[None]:
    """Hold each call to the functions in `targets` (pairs of module and name, patched where the
    route looks them up) until `parties` calls have reached one of them, then run them all: requests
    that act at the same instant, each past its own checks. Unlike `RivalFirst`, the requests then
    really run at once, each in its own thread (see `at_once`), so a lock makes one of them wait.
    The functions are themselves again after the block.

    Raises:
        RuntimeError: when the calls never met (they ran one after the other), so the test would
            not be testing an overlap.
    """
    barrier = threading.Barrier(parties, timeout=HELD_TOGETHER_TIMEOUT_SECONDS)
    with monkeypatch.context() as patch:
        for module, name in targets:
            original: Callable[..., Any] = getattr(module, name)

            def together(*args: Any, _original: Callable[..., Any] = original, **kwargs: Any) -> Any:
                barrier.wait()
                return _original(*args, **kwargs)

            patch.setattr(module, name, together)
        yield
    if barrier.broken:
        raise RuntimeError(f"The calls to {[name for _, name in targets]} did not overlap")


def at_once(requests: Sequence[Callable[[], Any]]) -> list[Any]:
    """Send the requests from threads of their own, all at once; their responses, in order."""
    with ThreadPoolExecutor(max_workers=len(requests)) as pool:
        return list(pool.map(lambda send: send(), requests))


def tab(app: FastAPI, c: UserClient) -> UserClient:
    """Another tab of `c`'s session, which answers a server error with a 500 instead of raising it,
    so a request that fails in a race is a response the test reads."""
    other = copy.copy(c)
    other.http = RawClient(app, raise_server_exceptions=False, cookies=c.http.cookies)
    return other


def outcomes(responses: Sequence[Any]) -> list[tuple[int, Any]]:
    """Each response's status, and its refusal's `detail` (None for a success), in request order."""
    return [(r.status_code, None if r.status_code < HTTPStatus.BAD_REQUEST else r.json()["detail"]) for r in responses]


def winner(responses: Sequence[Any], names: Sequence[str]) -> str:
    """The name of the one request that succeeded (`names` in request order); fails unless exactly
    one did."""
    (won,) = [n for n, r in zip(names, responses) if r.status_code < HTTPStatus.BAD_REQUEST]
    return won


def report_with_intel(lee: UserClient, ian: UserClient, ws_id: str) -> str:
    """A complete report the team (`lee`) submitted and the Intel lead (`ian`) prepared a version
    of: the Intel cell has it, ready to forward. Returns its id."""
    tid: str = new_board(lee, ws_id)["ttp"]["id"]
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    prepare_version(ian, tid)
    return tid


def close_new_board(lead: UserClient, ws_id: str, db: Session) -> Investigation:
    """A new board (evidence, no TTP report), closed by `lead` as a false positive, read fresh."""
    b = new_board(lead, ws_id, complete=False)
    run_jobs()
    lead.ok("post", f"/v1/investigations/{b['id']}/close", json={"reason": "False positive"})
    db.expire_all()
    inv = db.get(Investigation, b["id"])
    assert inv is not None and inv.closed_at is not None
    return inv


@dataclass
class QueryCount:
    """The SQL statements run inside a `count_queries` block, in order."""

    statements: list[str] = field(default_factory=list)

    @property
    def n(self) -> int:
        """How many statements ran."""
        return len(self.statements)


@contextmanager
def count_queries() -> Iterator[QueryCount]:
    """Count every SQL statement the app's engine runs inside the block, on any thread (a request
    through the test client included), with a `before_cursor_execute` listener.

    A list endpoint without N+1 queries runs as many statements for 20 rows as for 2; compare the
    two counts (`test_query_counts.py`). The load test uses it too.
    """
    seen = QueryCount()

    def note(_conn: object, _cursor: object, statement: str, *_rest: object) -> None:
        seen.statements.append(statement)

    eng = engine()
    event.listen(eng, "before_cursor_execute", note)
    try:
        yield seen
    finally:
        event.remove(eng, "before_cursor_execute", note)


# ---- a real server ----------------------------------------------------------------------------

SERVER_START_SECONDS = 10


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port: int = s.getsockname()[1]
        return port


@contextmanager
def served(app: FastAPI) -> Iterator[str]:
    """`app` on a real uvicorn server, at the returned base URL, for the length of the block. A
    stream (SSE) needs one: the TestClient waits for a response to end."""
    port = _free_port()
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    try:
        deadline = time.monotonic() + SERVER_START_SECONDS
        while not server.started and time.monotonic() < deadline:
            time.sleep(0.05)
        yield f"http://127.0.0.1:{port}"
    finally:
        server.should_exit = True
        thread.join(SERVER_START_SECONDS)
