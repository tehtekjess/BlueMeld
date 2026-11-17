"""Live updates: an open server-sent-events stream must not hold a database connection.

Found by the browser end-to-end suite: each open tab's /v1/stream kept a pooled connection for
the life of the stream (FastAPI closes a dependency's session only when a streaming response
ends), so about 15 open tabs exhausted the pool and every request failed with a 500."""

from __future__ import annotations

from contextlib import ExitStack

import httpx
import pytest
from sqlalchemy.pool import QueuePool

from bluemeld.db import engine

from helpers import served

pytestmark = pytest.mark.regression

POOL_LIMIT = 15  # SQLAlchemy's default QueuePool: 5 + 10 overflow


def test_many_open_streams_leave_the_database_pool_free(app, demo):
    with served(app) as base, httpx.Client(base_url=base, timeout=5) as c:
        assert c.post("/v1/auth/login", json={"email": "lee@demo.test", "password": "bluemeld"}).status_code == 200
        ws = demo["ws"]["blue-1"].id
        with ExitStack() as streams:
            for _ in range(POOL_LIMIT + 1):
                r = streams.enter_context(c.stream("GET", f"/v1/stream?topics=ws:{ws}"))
                assert r.status_code == 200
                assert next(r.iter_lines()).startswith("event: hello")
            pool = engine().pool
            assert isinstance(pool, QueuePool)  # SQLite on a file gets SQLAlchemy's default pool
            assert pool.checkedout() <= 1
            assert c.get("/v1/me").status_code == 200
