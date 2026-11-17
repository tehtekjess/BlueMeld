"""A burst of requests waits its turn instead of deadlocking the server (admission.py).

The load test found it (DEV.md, "Load test"): with fifty people on the server, every request
stalled for 30 s and then failed. Each request does its database work on the thread pool in
several steps (resolving the caller, the route, closing its session) and keeps its pooled
connection between them. Once more requests were in flight than the pool has connections, every
thread could be waiting for a connection while every connection waited for a thread to finish the
request holding it, until the pool's timeout failed them all."""

from __future__ import annotations

import asyncio
from collections import Counter
from typing import Final

import httpx
import pytest

from bluemeld import admission, db

from conftest import TmpEnv
from helpers import served

pytestmark = pytest.mark.regression

# A pool of two connections that gives up after 2 s, and many more requests than threads (40).
POOL_SIZE: Final = 2
POOL_TIMEOUT_SECONDS: Final = 2
BURST: Final = 80
BURST_TIMEOUT_SECONDS: Final = 60


async def _burst(base: str, cookie: dict[str, str]) -> Counter[int | str]:
    limits = httpx.Limits(max_connections=BURST)
    async with httpx.AsyncClient(base_url=base, cookies=cookie, timeout=BURST_TIMEOUT_SECONDS, limits=limits) as c:

        async def one() -> int | str:
            try:
                return (await c.get("/v1/me")).status_code
            except httpx.HTTPError as e:
                return type(e).__name__

        return Counter(await asyncio.gather(*(one() for _ in range(BURST))))


def test_a_burst_of_requests_larger_than_the_pool_all_succeed(app, demo, tmp_env: TmpEnv, monkeypatch):
    """Regression: more requests at once than the database pool has connections deadlocked the
    thread pool against the connection pool; each failed with a 500 when the pool gave up."""
    monkeypatch.setattr(db, "POOL_SIZE", POOL_SIZE)
    monkeypatch.setattr(db, "POOL_OVERFLOW", 0)
    monkeypatch.setattr(db, "POOL_TIMEOUT_SECONDS", POOL_TIMEOUT_SECONDS)
    db.configure(tmp_env["db_url"])
    with served(app) as base:
        signed_in = httpx.post(f"{base}/v1/auth/login", json={"email": "lee@demo.test", "password": "bluemeld"})
        assert signed_in.status_code == 200

        statuses = asyncio.run(_burst(base, dict(signed_in.cookies)))

    assert statuses == Counter({200: BURST})


def test_requests_leave_two_connections_for_the_streams_and_the_worker(monkeypatch):
    monkeypatch.setattr(db, "POOL_SIZE", 5)
    monkeypatch.setattr(db, "POOL_OVERFLOW", 10)
    assert admission.request_limit() == 13
    monkeypatch.setattr(db, "POOL_SIZE", 1)
    monkeypatch.setattr(db, "POOL_OVERFLOW", 0)
    assert admission.request_limit() == 1
