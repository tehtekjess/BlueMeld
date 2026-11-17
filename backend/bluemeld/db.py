"""Database engine, session, base class, and portable column types.

PostgreSQL 16 is the production target (pg_trgm for deconfliction); SQLite is supported for
development and the test suite. Everything that differs between the two lives here or in
`boards/deconfliction.py`.
"""

from __future__ import annotations

import os
import secrets
import time
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Annotated, Final

from pydantic import AfterValidator
from sqlalchemy import JSON, DateTime, MetaData, TypeDecorator, create_engine, event
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.engine import URL, Dialect, Engine, make_url
from sqlalchemy.engine.interfaces import DBAPIConnection
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import ConnectionPoolEntry, StaticPool

from .config import get_settings

NAMING = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}

SQLITE: Final = "sqlite"
POSTGRESQL: Final = "postgresql"
# The largest value an Integer column holds on PostgreSQL. A whole number the API takes for such a
# column (a row number, a cursor, a count of days) is checked against it, or it fails in the database.
MAX_INTEGER: Final = 2**31 - 1
# An SQLite URL without a file: every connection must share the one in-memory database.
IN_MEMORY_SQLITE_URL: Final = "sqlite://"
IN_MEMORY_SQLITE_PATH: Final = ":memory:"
# How long an SQLite connection waits for another writer's lock before failing.
SQLITE_BUSY_TIMEOUT_SECONDS: Final = 30
# Each engine's pool (but an in-memory SQLite database's single connection): this many connections
# kept open, this many more opened under load, and how long a request waits for one before it
# fails. The API admits only as many requests at once as the pool can serve (admission.py).
POOL_SIZE: Final = 5
POOL_OVERFLOW: Final = 10
POOL_TIMEOUT_SECONDS: Final = 30
POOL_CLASS: Final = "poolclass"  # the `create_engine` option naming a pool class
# The libpq connection parameter that bounds how long opening a PostgreSQL connection may take.
CONNECT_TIMEOUT_PARAM: Final = "connect_timeout"
# PostgreSQL's SQLSTATEs for a server that is not there to answer (`database_unavailable`): the
# class of connection failures, and the server shutting down (57P01, 57P02), starting up (57P03)
# or out of connection slots (53300). psycopg's errors carry the SQLSTATE in `sqlstate`.
CONNECTION_EXCEPTION_CLASS: Final = "08"
UNAVAILABLE_SQLSTATES: Final = frozenset({"57P01", "57P02", "57P03", "53300"})
SQLSTATE_ATTRIBUTE: Final = "sqlstate"
_NO_SERVER: Final = object()  # an error without `sqlstate`: not from a database server's driver

_CROCKFORD: Final = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
_ULID_CHARS: Final = 26  # 48 bits of milliseconds and 80 random bits, 5 bits per character
_ULID_RANDOM_BITS: Final = 80
_BITS_PER_CHAR: Final = 5


class Base(DeclarativeBase):
    """Every table's base class; constraint names follow `NAMING`, as the migrations expect."""

    metadata = MetaData(naming_convention=NAMING)


def utcnow() -> datetime:
    """The current time, timezone-aware in UTC."""
    return datetime.now(timezone.utc)


# A clock a little ahead of the server's is not "the future": a time sent may be this far past `utcnow()`.
CLOCK_SKEW: Final = timedelta(minutes=5)


def as_utc(value: datetime) -> datetime:
    """`value` as an aware datetime in UTC; a naive one is taken to be UTC already, as stored
    times are.

    A time whose UTC instant falls before year 1 or after year 9999 (`0001-01-01T00:00+01:00`),
    which Python can't hold, is held at that end of the range instead, so it still compares in
    order with every other time.
    """
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    try:
        return value.astimezone(timezone.utc)
    except OverflowError:
        ahead_of_utc = (value.utcoffset() or timedelta(0)) > timedelta(0)
        return (datetime.min if ahead_of_utc else datetime.max).replace(tzinfo=timezone.utc)


# A time read from a request (a query parameter or a body field): aware and in UTC, however it was
# sent, so the code behind it can compare it with stored times and the clock.
UTCTime = Annotated[datetime, AfterValidator(as_utc)]


# pylint: disable-next=abstract-method,too-many-ancestors  # SQLAlchemy's hierarchy; literals use process_bind_param
class UTCDateTime(TypeDecorator[datetime]):
    """Timezone-aware UTC datetimes on every backend (SQLite drops tzinfo)."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect: Dialect) -> datetime | None:
        """Store `value` in UTC (`as_utc`); naive datetimes are taken to be UTC already."""
        if value is None:
            return None
        value = as_utc(value)
        if dialect.name == SQLITE:
            return value.replace(tzinfo=None)
        return value

    def process_result_value(self, value: datetime | None, dialect: Dialect) -> datetime | None:
        """Read a stored value back as an aware UTC datetime."""
        if value is None:
            return None
        return as_utc(value)


JSONType = JSON().with_variant(JSONB(), POSTGRESQL)


def new_id(prefix: str) -> str:
    """Prefixed ULID: time-ordered, URL-safe, e.g. inv_01J8Z3..."""
    ms = int(time.time() * 1000)
    rand = int.from_bytes(os.urandom(_ULID_RANDOM_BITS // 8), "big")
    n = (ms << _ULID_RANDOM_BITS) | rand
    mask = len(_CROCKFORD) - 1
    chars = []
    for _ in range(_ULID_CHARS):
        chars.append(_CROCKFORD[n & mask])
        n >>= _BITS_PER_CHAR
    return f"{prefix}_{''.join(reversed(chars))}"


def new_token(nbytes: int = 32) -> str:
    """A random URL-safe token of `nbytes` random bytes."""
    return secrets.token_urlsafe(nbytes)


@dataclass
class _Database:
    """The configured engine and its session factory; empty until `configure` runs."""

    engine: Engine | None = None
    sessions: sessionmaker[Session] | None = None


_DATABASE: Final = _Database()


def _sqlite_options(url: str) -> dict[str, object]:
    options: dict[str, object] = {"connect_args": {"check_same_thread": False, "timeout": SQLITE_BUSY_TIMEOUT_SECONDS}}
    if IN_MEMORY_SQLITE_PATH in url or url == IN_MEMORY_SQLITE_URL:
        options[POOL_CLASS] = StaticPool
    return options


def _sqlite_pragmas(dbapi_conn: DBAPIConnection, _record: ConnectionPoolEntry) -> None:  # pragma: no cover
    cur = dbapi_conn.cursor()
    cur.execute("PRAGMA foreign_keys=ON")
    cur.execute("PRAGMA journal_mode=WAL")
    cur.execute(f"PRAGMA busy_timeout={SQLITE_BUSY_TIMEOUT_SECONDS * 1000}")
    cur.close()


def _postgres_options(url: URL) -> dict[str, object]:
    # psycopg enforces libpq's connect_timeout itself, so it also holds on Windows, where an
    # attempt on a refused port otherwise waits far longer than any request should.
    if CONNECT_TIMEOUT_PARAM in url.query:  # the URL's own timeout wins
        return {}
    return {"connect_args": {CONNECT_TIMEOUT_PARAM: get_settings().database_connect_timeout_seconds}}


def engine_options(url: str) -> dict[str, object]:
    """The `create_engine` options for the database at `url`.

    Every engine tests a pooled connection before handing it out (`pool_pre_ping`), so one the
    server has dropped is replaced instead of failing the request. A PostgreSQL connection gives up
    after `Settings.database_connect_timeout_seconds` unless the URL sets `connect_timeout` itself.
    """
    parsed = make_url(url)
    options: dict[str, object] = {"future": True, "pool_pre_ping": True}
    if parsed.get_backend_name() == SQLITE:
        options.update(_sqlite_options(url))
    elif parsed.get_backend_name() == POSTGRESQL:
        options.update(_postgres_options(parsed))
    if POOL_CLASS not in options:  # a pool of its own (an in-memory database's one connection) takes no sizes
        options.update(pool_size=POOL_SIZE, max_overflow=POOL_OVERFLOW, pool_timeout=POOL_TIMEOUT_SECONDS)
    return options


def _make_engine(url: str) -> Engine:
    eng = create_engine(url, **engine_options(url))
    if make_url(url).get_backend_name() == SQLITE:
        event.listen(eng, "connect", _sqlite_pragmas)
    return eng


def configure(url: str | None = None) -> Engine:
    """Create the engine and session factory for `url` (default: the configured database). An
    engine configured before is disposed, so its pooled connections are closed, not leaked."""
    url = url or get_settings().database_url
    if _DATABASE.engine is not None:
        _DATABASE.engine.dispose()
    _DATABASE.engine = _make_engine(url)
    _DATABASE.sessions = sessionmaker(bind=_DATABASE.engine, expire_on_commit=False, autoflush=False)
    return _DATABASE.engine


def engine() -> Engine:
    """The engine, configured from the settings on first use."""
    if _DATABASE.engine is None:
        configure()
    assert _DATABASE.engine is not None  # nosec B101  # configure() has just set it
    return _DATABASE.engine


def new_session() -> Session:
    """A new session on the configured database; the caller closes it."""
    if _DATABASE.sessions is None:
        configure()
    assert _DATABASE.sessions is not None  # nosec B101  # configure() has just set it
    return _DATABASE.sessions()


def get_db() -> Iterator[Session]:
    """FastAPI dependency: the request's session, closed when the request ends."""
    db = new_session()
    try:
        yield db
    finally:
        db.close()


def is_postgres(db: Session) -> bool:
    """Whether `db` talks to PostgreSQL (some queries use pg_trgm or JSONB there)."""
    return db.get_bind().dialect.name == POSTGRESQL


def database_unavailable(exc: DBAPIError) -> bool:
    """Whether `exc` says the database is not there to answer (it is restarting, say), rather than
    that it refused the statement: the connection could not be opened or was lost (psycopg gives
    no SQLSTATE then, or class 08), the server is shutting down or starting up (57P01-57P03), or it
    has no connection slot left (53300). SQLite errors never count: there is no server to lose."""
    if exc.connection_invalidated:
        return True
    sqlstate = getattr(exc.orig, SQLSTATE_ATTRIBUTE, _NO_SERVER)
    if sqlstate is _NO_SERVER:
        return False
    return sqlstate is None or str(sqlstate).startswith(CONNECTION_EXCEPTION_CLASS) or sqlstate in UNAVAILABLE_SQLSTATES
