"""A database that can't be reached (restarting, say): requests fail at once with 503 and a JSON
error body, and the app recovers by itself once the database is back (the deployment drill,
backend/scripts/deploy_drill.py, shows the recovery on a real restart)."""

from __future__ import annotations

import sqlite3
from typing import Final

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from bluemeld.db import configure, database_unavailable

# A host name that can never resolve (RFC 2606), so the driver fails at once, as it does while
# Compose's `db` service is down.
UNREACHABLE_URL: Final = "postgresql+psycopg://bluemeld:bluemeld@db.invalid:5432/bluemeld"
UNAVAILABLE: Final = "The database is not answering; try again in a moment"


class _DriverError(Exception):
    """An error with the shape of psycopg's: `sqlstate` is None when no server answered."""

    def __init__(self, sqlstate: str | None) -> None:
        super().__init__(f"sqlstate {sqlstate}")
        self.sqlstate = sqlstate


def _wrapped(orig: Exception, invalidated: bool = False) -> OperationalError:
    return OperationalError("SELECT 1", {}, orig, connection_invalidated=invalidated)


@pytest.mark.regression
def test_a_request_while_the_database_is_unreachable_fails_at_once_with_503(app):
    """Regression: while the database restarted, requests answered 500 with the plain text
    "Internal Server Error", not BlueMeld's JSON error body (deployment drill, phase 5)."""
    pytest.importorskip("psycopg")
    configure(UNREACHABLE_URL)
    anon = TestClient(app, raise_server_exceptions=False)

    r = anon.post("/v1/auth/login", json={"email": "lee@demo.test", "password": "bluemeld"})

    assert r.status_code == 503
    assert r.json() == {"detail": UNAVAILABLE}
    assert r.headers["retry-after"] == "5"


@pytest.mark.unit
@pytest.mark.parametrize(
    "orig",
    [
        _DriverError(None),  # no server answered: refused, unresolvable, or the connection was lost
        _DriverError("08006"),  # connection failure
        _DriverError("57P01"),  # terminating connection due to administrator command (a restart)
        _DriverError("57P03"),  # the database system is starting up
        _DriverError("53300"),  # too many connections
    ],
)
def test_an_unreachable_or_restarting_database_counts_as_unavailable(orig):
    assert database_unavailable(_wrapped(orig)) is True


@pytest.mark.unit
def test_a_connection_sqlalchemy_found_dropped_counts_as_unavailable():
    assert database_unavailable(_wrapped(_DriverError("XX000"), invalidated=True)) is True


@pytest.mark.unit
@pytest.mark.parametrize(
    "orig",
    [
        _DriverError("40P01"),  # a deadlock: a conflict, answered with 409
        _DriverError("57014"),  # a statement cancelled (a timeout): the statement's own failure
        sqlite3.OperationalError("database is locked"),  # SQLite has no server to lose
    ],
)
def test_a_statement_the_database_refused_does_not_count_as_unavailable(orig):
    assert database_unavailable(_wrapped(orig)) is False
