"""The routes that read an uploaded file or a raw body do their database and CPU work off the event
loop, so a long import never holds up other people's requests or their live-update streams.

They were `async def` handlers (they await the upload), and everything after the read (parsing,
hashing passwords, the database) ran on the event loop: while one ran, every request and every
stream on the server waited (DEV.md, quirk 6). Each test slows one step of a route down on a real
server and checks the server still answers in the meantime."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from typing import Any, Final

import httpx
import pytest

from bluemeld.admin.routes import catalog as admin_catalog
from bluemeld.admin.routes import kit as admin_kit
from bluemeld.admin.routes import users as admin_users
from bluemeld.admin.routes import workspaces as admin_workspaces
from bluemeld.boards import service as board_service
from bluemeld.cop import router as cop_router
from bluemeld.core import router_auth
from bluemeld.environment.routes import uploads as env_uploads
from bluemeld.integrations.routes import inbound, live
from bluemeld.observables.routes import workspace as observable_routes

from helpers import served

pytestmark = pytest.mark.regression

# How long the slowed step takes, and how long the health check may take meanwhile: a server that
# waits for the step answers only after it, so the limit is half the step. That leaves a busy machine
# (the pipeline runs coverage on several workers) plenty of time without hiding a blocked loop.
SLOW_SECONDS: Final = 4.0
HEALTH_WITHIN_SECONDS: Final = SLOW_SECONDS / 2
# The test server's keepalive interval (the real one is 15 s), and the longest silence allowed.
FAST_KEEPALIVE_SECONDS: Final = 0.2
SILENCE_WITHIN_SECONDS: Final = SLOW_SECONDS / 2
STEP_START_TIMEOUT_SECONDS: Final = 10
CSV: Final = ("data.csv", b"type,value\nip,198.51.100.7\n", "text/csv")


@dataclass(frozen=True)
class SlowRoute:
    """A route, the step inside it that the test slows down (patched where the route looks it up),
    who calls it, and how."""

    module: Any
    name: str
    who: str | None
    method: str
    path: str
    files: dict[str, tuple[str, bytes, str]] | None = None
    data: dict[str, str] | None = None


ROUTES: Final = {
    "client credentials": SlowRoute(
        router_auth,
        "verify_password",
        None,
        "post",
        "/v1/oauth/token",
        data={"grant_type": "client_credentials", "client_id": "nobody", "client_secret": "x"},
    ),
    "evidence upload": SlowRoute(
        board_service,
        "upload_evidence",
        "lee",
        "post",
        "/v1/investigations/{inv}/evidence",
        files={"file": ("log.txt", b"proxy log", "text/plain")},
    ),
    "IOC import": SlowRoute(observable_routes, "audit", "lee", "post", "/v1/workspaces/{ws}/observables/import"),
    "asset list import": SlowRoute(
        env_uploads, "audit", "lee", "post", "/v1/workspaces/{ws}/environment/systems/import"
    ),
    "environment upload": SlowRoute(env_uploads, "audit", "lee", "post", "/v1/workspaces/{ws}/environment/uploads"),
    "organization map import": SlowRoute(
        env_uploads, "audit", "lee", "post", "/v1/workspaces/{ws}/environment/import-organization-map"
    ),
    "bulletin import": SlowRoute(inbound, "audit", "ian", "post", "/v1/bulletins/import"),
    "COP build": SlowRoute(cop_router, "_builder", "ian", "post", "/v1/cop/build"),
    "users import": SlowRoute(
        admin_users,
        "audit",
        "admin",
        "post",
        "/v1/admin/import/users",
        files={"file": ("users.csv", b"email\nslow@demo.test\n", "text/csv")},
    ),
    "workspaces import": SlowRoute(
        admin_workspaces,
        "audit",
        "admin",
        "post",
        "/v1/admin/import/workspaces",
        files={"file": ("teams.csv", b"name\nSlow team\n", "text/csv")},
    ),
    "kit import": SlowRoute(
        admin_kit,
        "read_kit",
        "admin",
        "post",
        "/v1/admin/kit",
        files={"file": ("kit.json", b'{"kit_version": 1}', "application/json")},
    ),
    "ATT&CK import": SlowRoute(
        admin_catalog,
        "import_stix_bundle",
        "admin",
        "post",
        "/v1/admin/attack/import",
        files={"file": ("enterprise-attack.json", b'{"objects": []}', "application/json")},
    ),
}


def _signed_in(base: str, who: str | None) -> httpx.Client:
    c = httpx.Client(base_url=base, timeout=SLOW_SECONDS * 5)
    if who is not None:
        r = c.post("/v1/auth/login", json={"email": f"{who}@demo.test", "password": "bluemeld"})
        assert r.status_code == 200, r.text
        c.headers["x-csrf-token"] = r.json()["csrf_token"]
    return c


def _slowed(monkeypatch: pytest.MonkeyPatch, route: SlowRoute, started: threading.Event) -> None:
    """Make the route's step take `SLOW_SECONDS` (the ATT&CK import's step also stands in for the
    import itself, which needs a real bundle); `started` is set when it begins."""
    real: Callable[..., Any] = getattr(route.module, route.name)

    def slow(*args: Any, **kwargs: Any) -> Any:
        started.set()
        time.sleep(SLOW_SECONDS)
        if route.name == "import_stix_bundle":
            return 1, "test"
        return real(*args, **kwargs)

    monkeypatch.setattr(route.module, route.name, slow)


def _send(base: str, route: SlowRoute, ws: str, inv: str) -> int:
    with closing(_signed_in(base, route.who)) as c:
        path = route.path.format(ws=ws, inv=inv)
        files = route.files if route.files is not None else ({"file": CSV} if route.data is None else None)
        return c.request(route.method, path, files=files, data=route.data).status_code


def _board(base: str, ws: str) -> str:
    with closing(_signed_in(base, "lee")) as lee:
        r = lee.post(f"/v1/workspaces/{ws}/investigations", json={"title": "Upload target"})
        assert r.status_code == 201, r.text
        return str(r.json()["investigation"]["id"])


@pytest.mark.parametrize("name", list(ROUTES))
def test_a_slow_route_does_not_hold_up_the_health_check(app, demo, monkeypatch, name):
    """Regression: the route ran its work on the event loop, so the server answered nothing else,
    not even `GET /v1/health`, until it finished."""
    route = ROUTES[name]
    ws = demo["ws"]["blue-1"].id
    started = threading.Event()
    with served(app) as base, httpx.Client(base_url=base, timeout=SLOW_SECONDS * 5) as probe:
        inv = _board(base, ws)
        assert probe.get("/v1/health").status_code == 200  # connected and warm before the clock starts
        _slowed(monkeypatch, route, started)
        statuses: list[int] = []
        sender = threading.Thread(target=lambda: statuses.append(_send(base, route, ws, inv)))
        sender.start()
        assert started.wait(STEP_START_TIMEOUT_SECONDS), "the slowed step never ran"
        began = time.monotonic()
        health = probe.get("/v1/health")
        waited = time.monotonic() - began
        sender.join(SLOW_SECONDS * 5)

    assert health.status_code == 200 and waited < HEALTH_WITHIN_SECONDS, f"health waited {waited:.2f} s"
    assert statuses and statuses[0] < 500, statuses


def test_a_slow_import_does_not_hold_up_a_live_update_stream(app, demo, monkeypatch):
    """Regression: while the ATT&CK import ran on the event loop, open live-update streams sent
    nothing, keepalives included, for as long as it took (up to a minute for MITRE's bundle)."""
    monkeypatch.setattr(live, "KEEPALIVE_SECONDS", FAST_KEEPALIVE_SECONDS)
    route = ROUTES["ATT&CK import"]
    ws = demo["ws"]["blue-1"].id
    started = threading.Event()
    with served(app) as base, closing(_signed_in(base, "lee")) as lee:
        _slowed(monkeypatch, route, started)
        with lee.stream("GET", f"/v1/stream?topics=ws:{ws}") as stream:
            lines = stream.iter_lines()
            assert next(lines).startswith("event: hello")
            sender = threading.Thread(target=_send, args=(base, route, ws, ""))
            sender.start()
            assert started.wait(STEP_START_TIMEOUT_SECONDS), "the import never ran"
            gaps: list[float] = []
            last = time.monotonic()
            while sender.is_alive():
                next(lines)
                now = time.monotonic()
                gaps.append(now - last)
                last = now
            sender.join()

    assert gaps and max(gaps) < SILENCE_WITHIN_SECONDS, f"the stream was silent for {max(gaps):.2f} s"
