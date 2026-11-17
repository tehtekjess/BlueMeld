"""Rows with a unique key that two requests may write at the same instant.

A check for an existing row and the insert after it are two statements, so two requests can both
find nothing and both insert; the database's unique key then refuses the second. Three answers:

- `insert_missing`: for a row that should simply exist once (an observable, a board member, a
  read receipt), insert it unless it is there, as one statement (`INSERT … ON CONFLICT DO
  NOTHING`, on SQLite and PostgreSQL alike), and then read it back.
- `upsert`: for a row whose latest values win (where a system was placed on the map), insert it
  or update the one there, as one statement (`INSERT … ON CONFLICT DO UPDATE`).
- `unique_violation`: for everything else, the refusal is a conflict with what someone else saved
  at the same moment; `app.py` answers it with 409 instead of a 500.

`concurrency_failure` is the same kind of loss on PostgreSQL: two requests each holding a row the
other needs (a deadlock), so the server aborts one of them; `app.py` answers that with 409 too.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Mapping, Sequence
from typing import Any, Final

from sqlalchemy import Table
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session

from ..db import Base, is_postgres

# PostgreSQL's SQLSTATE for a duplicate key (a unique index or a primary key).
POSTGRES_UNIQUE_VIOLATION: Final = "23505"
# SQLite's extended result codes for the same.
SQLITE_UNIQUE_VIOLATIONS: Final = frozenset({"SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"})
# PostgreSQL's SQLSTATEs for a transaction it aborted because of another one running at the same
# time: a deadlock, and a serialization failure.
POSTGRES_CONCURRENCY_FAILURES: Final = {"40P01": "a deadlock", "40001": "a serialization failure"}
# The answer to a write that a unique key refused, or that lost a deadlock.
SAVED_MEANWHILE: Final = "Someone else saved the same thing at the same moment; reload and try again"


def insert_missing(db: Session, model: type[Base], values: Mapping[str, Any], *, key: Sequence[str]) -> bool:
    """Insert a `model` row with `values` unless a row with the same `key` columns exists, or
    another request inserts one at the same instant (it waits for that request to finish).

    The session is flushed first (so a parent row this request added exists), then the row is
    written at once, with its column defaults; read it back with a query, since the session holds
    no object for it.

    Args:
        db: The request's session.
        model: The model; `key` must be the columns of one of its unique keys.
        values: The new row's columns.
        key: The unique key's columns.

    Returns:
        Whether this call inserted the row.
    """
    table = model.__table__
    assert isinstance(table, Table)  # nosec B101  # every model maps one table
    db.flush()
    insert = postgres_insert if is_postgres(db) else sqlite_insert
    stmt = (
        insert(table)
        .values(dict(values))
        .on_conflict_do_nothing(index_elements=list(key))
        .returning(*table.primary_key.columns)
    )
    # The inserted row comes back, a skipped one doesn't. Not the row count: on PostgreSQL an
    # INSERT carries RETURNING for its key, and its row count then reads -1 either way.
    return db.execute(stmt).first() is not None


def upsert(db: Session, model: type[Base], rows: Sequence[Mapping[str, Any]], *, key: Sequence[str]) -> None:
    """Insert each of `rows`, or update the row with the same `key` columns with its other values, as
    one statement a row (`INSERT … ON CONFLICT DO UPDATE`, on SQLite and PostgreSQL alike), so a row
    another request writes at the same instant is overwritten, never refused.

    The rows are written in the order of their `key`, whatever order they come in: PostgreSQL locks
    them in the order it writes them, so two calls writing some of the same rows at once lock those
    in the same order, and neither waits for the other in a deadlock (`concurrency_failure`).

    Args:
        db: The request's session; flushed first. The session holds no objects for the rows.
        model: The model; `key` must be the columns of one of its unique keys.
        rows: The rows, each with the same columns and a different key.
        key: The unique key's columns.
    """
    if not rows:
        return
    table = model.__table__
    assert isinstance(table, Table)  # nosec B101  # every model maps one table
    db.flush()
    insert = (postgres_insert if is_postgres(db) else sqlite_insert)(table)
    changed = {column: insert.excluded[column] for column in rows[0] if column not in key}
    in_key_order = sorted(rows, key=lambda row: tuple(row[column] for column in key))
    db.execute(insert.on_conflict_do_update(index_elements=list(key), set_=changed), [dict(r) for r in in_key_order])


def unique_violation(exc: IntegrityError) -> str | None:
    """The name of the unique key (or table and columns, on SQLite) that refused a write, or None
    when `exc` is another integrity error (a missing parent row, a null): those are bugs, not races."""
    orig = exc.orig
    if getattr(orig, "sqlstate", None) == POSTGRES_UNIQUE_VIOLATION:
        diag = getattr(orig, "diag", None)
        return str(getattr(diag, "constraint_name", None) or "a unique key")
    if isinstance(orig, sqlite3.IntegrityError) and orig.sqlite_errorname in SQLITE_UNIQUE_VIOLATIONS:
        return str(orig)  # "UNIQUE constraint failed: users.org_id, users.email": no values
    return None


def concurrency_failure(exc: DBAPIError) -> str | None:
    """What aborted the transaction when PostgreSQL ended it because of another one running at the
    same time ("a deadlock"), or None for any other database error (a lost connection, a timeout)."""
    return POSTGRES_CONCURRENCY_FAILURES.get(str(getattr(exc.orig, "sqlstate", None)))
