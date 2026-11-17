"""The database engine's options (bluemeld/db.py): a pooled connection the server dropped is
replaced, and opening a PostgreSQL connection gives up after a timeout instead of hanging.

No test here opens a network connection: the PostgreSQL ones stop the engine at the moment it
would call the driver, and read the parameters it would have passed."""

from __future__ import annotations

import re
from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any

import pytest
from sqlalchemy import event
from sqlalchemy.engine import Engine

from bluemeld import db as database
from bluemeld.config import Settings, get_settings
from bluemeld.db import (  # pylint: disable=import-private-name  # the unit under test
    _make_engine,
    engine_options,
    new_id,
)

PG_URL = "postgresql+psycopg://bluemeld:secret@127.0.0.1:1/bluemeld"
TIMEOUT_VAR = "BLUEMELD_DATABASE_CONNECT_TIMEOUT_SECONDS"


class _DriverCalled(Exception):
    """Raised instead of connecting, once the engine has shown its driver parameters."""


def _driver_params(eng: Engine) -> dict[str, Any]:
    """The keyword arguments `eng` would pass to the driver's connect()."""
    seen: dict[str, Any] = {}

    def capture(_dialect: object, _record: object, _cargs: object, cparams: dict[str, Any]) -> None:
        seen.update(cparams)
        raise _DriverCalled

    event.listen(eng, "do_connect", capture)
    with pytest.raises(_DriverCalled):
        eng.connect()
    return seen


@pytest.fixture
def fresh_settings(monkeypatch: pytest.MonkeyPatch) -> Iterator[pytest.MonkeyPatch]:
    """Settings re-read from the environment this test sets, and restored after it."""
    pytest.importorskip("psycopg")
    get_settings.cache_clear()
    yield monkeypatch
    monkeypatch.undo()
    get_settings.cache_clear()


@pytest.mark.unit
def test_connect_timeout_defaults_to_ten_seconds(monkeypatch):
    monkeypatch.delenv(TIMEOUT_VAR, raising=False)

    assert Settings(_env_file=None).database_connect_timeout_seconds == 10


@pytest.mark.regression
def test_postgres_connections_give_up_after_the_configured_timeout(fresh_settings):
    """Regression: the engine set no connect timeout, so a request could wait without end for an
    unreachable PostgreSQL server (psycopg on Windows waits on a refused port)."""
    fresh_settings.setenv(TIMEOUT_VAR, "7")

    params = _driver_params(_make_engine(PG_URL))

    assert params["connect_timeout"] == 7


@pytest.mark.unit
def test_a_connect_timeout_in_the_url_wins(fresh_settings):
    fresh_settings.setenv(TIMEOUT_VAR, "7")

    params = _driver_params(_make_engine(f"{PG_URL}?connect_timeout=3"))

    assert params["connect_timeout"] == "3"


@pytest.mark.unit
def test_sqlite_gets_no_connect_timeout():
    assert "connect_timeout" not in engine_options("sqlite:///./bluemeld.db")["connect_args"]  # type: ignore[operator]


@pytest.mark.unit
@pytest.mark.parametrize("url", [PG_URL, "sqlite:///./bluemeld.db", "sqlite://"], ids=["postgres", "sqlite", "memory"])
def test_every_engine_tests_pooled_connections_before_use(url):
    assert engine_options(url)["pool_pre_ping"] is True


@pytest.mark.functional
def test_a_pooled_connection_that_was_dropped_is_replaced(tmp_path):
    eng = _make_engine(f"sqlite:///{(tmp_path / 'pre-ping.db').as_posix()}")
    with eng.connect() as conn:
        pooled = conn.connection.dbapi_connection
    assert pooled is not None
    pooled.close()  # the connection dies while it waits in the pool, as when a server restarts

    with eng.connect() as conn:
        answer = conn.exec_driver_sql("SELECT 1").scalar()

    eng.dispose()
    assert answer == 1


@pytest.mark.unit
def test_new_ids_are_prefixed_time_ordered_ulids(monkeypatch):
    clock = iter([1_790_000_000.000, 1_790_000_000.001])
    monkeypatch.setattr(database, "time", SimpleNamespace(time=lambda: next(clock)))

    first, second = new_id("inv"), new_id("inv")

    assert re.fullmatch(r"inv_[0-9A-HJKMNP-TV-Z]{26}", first)
    assert first < second
