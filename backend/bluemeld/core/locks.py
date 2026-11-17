"""Row locks for the use cases that read a row, check it, and then write: a decision on a report,
a promote, a number taken as `max + 1`. Two requests that do this at the same instant would both
pass the check on what they read; holding the row makes the second wait until the first commits,
and then read what the first wrote.

PostgreSQL locks the row (`SELECT … FOR NO KEY UPDATE`). SQLite has no row locks: a write that
changes nothing takes the database's write lock instead, as `counters.take_number` does. Either
way the lock lasts until the caller's transaction ends.

Two requests that lock rows in opposite orders can deadlock on PostgreSQL; the server then aborts
one, and `app.py` answers it with 409 (`unique.concurrency_failure`). Lock several rows of one kind
in a fixed order (by id), as merges do.
"""

from __future__ import annotations

from sqlalchemy import ColumnElement, Table, and_, inspect, select, update
from sqlalchemy.orm import Session

from ..db import Base, is_postgres


def _row_clause(row: Base) -> tuple[Table, ColumnElement[bool]]:
    """The row's table, and the condition that picks the row out by its primary key."""
    mapper = inspect(row).mapper
    table = mapper.local_table
    assert isinstance(table, Table)  # nosec B101  # every model maps one table
    ident = mapper.primary_key_from_instance(row)
    return table, and_(*(col == value for col, value in zip(mapper.primary_key, ident)))


def lock(db: Session, row: Base) -> None:
    """Hold `row` until `db`'s transaction ends; another request that locks it waits until then.

    Lock before reading what the decision depends on: a second lock call in one transaction is
    harmless. The row's loaded attributes are left as they are (see `lock_and_reload`).

    Args:
        db: The request's session.
        row: A persistent row (loaded or flushed).
    """
    table, where = _row_clause(row)
    if is_postgres(db):
        # FOR NO KEY UPDATE: it still lets other requests insert rows that refer to this one.
        db.execute(select(*table.primary_key.columns).where(where).with_for_update(key_share=True))
        return
    # SQLite: any write takes the database's write lock; this one sets a column to itself.
    column = next(c for c in table.columns if not c.primary_key)
    db.execute(update(table).where(where).values({column: column}))


def lock_and_reload(db: Session, row: Base) -> None:
    """Hold `row` (see `lock`) and reload its attributes with what is committed now, so what was
    read before the lock (possibly before someone else's change) is replaced. The session is
    flushed first, so this request's own changes are kept.
    """
    db.flush()
    lock(db, row)
    db.refresh(row)
