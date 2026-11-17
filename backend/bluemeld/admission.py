"""How many API requests run at once: no more than the database pool can serve, so a burst of
requests waits its turn at the door rather than deadlocking inside.

A request's database work runs on the thread pool in several steps (resolving the caller, the
route, closing its session), and the request keeps its pooled connection between them. With more
requests in flight than the pool has connections, every thread could be waiting for a connection
while every connection waited for a thread to finish the request that holds it: nothing moved
until the pool's timeout (30 s) failed them all. The load test found it with fifty people (DEV.md,
"Load test"). Admitting fewer requests than there are connections keeps one free for every
request that runs, so a burst only queues.

The live-update stream is not counted: it holds no connection while it waits, only during its
short checks, as the worker does during its rounds. Two connections are kept for them.
"""

from __future__ import annotations

import asyncio
from typing import Final
from weakref import WeakKeyDictionary

from starlette.types import ASGIApp, Receive, Scope, Send

from . import db

RESERVED_CONNECTIONS: Final = 2
API_PREFIX: Final = "/v1/"
# Routes that hold no pooled connection while they wait: the stream, and the health check.
UNCOUNTED: Final = frozenset({"/v1/stream", "/v1/health"})
HTTP_SCOPE: Final = "http"


def request_limit() -> int:
    """How many API requests may run at once: the pool's connections (`db.POOL_SIZE` and
    `db.POOL_OVERFLOW`), less the ones kept for the streams and the worker; at least one."""
    return max(1, db.POOL_SIZE + db.POOL_OVERFLOW - RESERVED_CONNECTIONS)


class AdmissionLimit:
    """ASGI middleware: at most `request_limit()` API requests inside the app at once; the others
    wait, in order, on the event loop (holding neither a thread nor a connection)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        # One per event loop: a semaphore belongs to the loop it first waits on (tests run several).
        self._turns: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore] = WeakKeyDictionary()

    def _turn(self) -> asyncio.Semaphore:
        loop = asyncio.get_running_loop()
        if loop not in self._turns:
            self._turns[loop] = asyncio.Semaphore(request_limit())
        return self._turns[loop]

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        path = str(scope.get("path", ""))
        if scope["type"] != HTTP_SCOPE or not path.startswith(API_PREFIX) or path in UNCOUNTED:
            await self.app(scope, receive, send)
            return
        async with self._turn():
            await self.app(scope, receive, send)
