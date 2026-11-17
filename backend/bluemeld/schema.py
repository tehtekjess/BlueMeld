"""The database schema: brings a database to the latest Alembic migration.

Kept apart from `db.py` because migrating needs every module's tables: the migration
environment (`migrations/env.py`) imports `bluemeld.models`, and the models are built on `db.py`.

On SQLite, migrations run with foreign keys off (`migration_connection`). A batch migration there
rebuilds a table (create a copy, drop the old one, rename), and dropping a table with foreign keys on
deletes, through ON DELETE CASCADE, every row that refers to it: rebuilding `pipeline_stages` emptied
`reviews`. So a migration must never rely on a cascade; `PRAGMA foreign_key_check` runs before the
migration commits, and a broken reference fails it.
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Final

from alembic import command
from alembic.config import Config
from sqlalchemy import Connection, Engine, inspect

from .db import SQLITE, engine

MIGRATIONS: Final = os.path.join(os.path.dirname(os.path.abspath(__file__)), "migrations")
# The migration that matches the schema BlueMeld created before it used migrations.
BASELINE_REVISION: Final = "0001_baseline"
ALEMBIC_VERSION_TABLE: Final = "alembic_version"


def alembic_config() -> Config:
    """Alembic's configuration for BlueMeld's migrations, without an alembic.ini."""
    cfg = Config()
    cfg.set_main_option("script_location", MIGRATIONS)
    return cfg


class MigrationError(RuntimeError):
    """A migration could not run safely, or left the database inconsistent."""


def foreign_keys_on(conn: Connection) -> bool:
    """Whether SQLite enforces foreign keys on this connection (`PRAGMA foreign_keys`)."""
    return bool(conn.exec_driver_sql("PRAGMA foreign_keys").scalar())


def _set_foreign_keys(conn: Connection, *, on: bool) -> None:
    """Turn SQLite's foreign keys on or off for this connection, outside any transaction (SQLite ignores
    the pragma inside one), and check that it took."""
    if conn.in_transaction():
        conn.commit()  # SQLAlchemy's own (autobegun) transaction; the driver has begun none before DML
    conn.exec_driver_sql(f"PRAGMA foreign_keys={'ON' if on else 'OFF'}")
    took = foreign_keys_on(conn) == on
    conn.commit()
    if not took:
        raise MigrationError(f"SQLite did not turn foreign keys {'on' if on else 'off'} for the migration")


def _check_foreign_keys(conn: Connection) -> None:
    """Fail if any row refers to a row that doesn't exist (`PRAGMA foreign_key_check`)."""
    broken = conn.exec_driver_sql("PRAGMA foreign_key_check").all()
    if broken:
        tables = sorted({str(row[0]) for row in broken})
        references = "reference" if len(broken) == 1 else "references"
        raise MigrationError(f"The migration left {len(broken)} broken {references}, in {', '.join(tables)}")


@contextmanager
def migration_connection(eng: Engine) -> Iterator[Connection]:
    """A connection to migrate on, in one transaction that commits when the block ends.

    On SQLite, foreign keys are off for the block: turned off before the transaction begins, checked
    (`PRAGMA foreign_key_check`) before it commits, so a broken reference rolls the migration back with
    `MigrationError`, and turned on again afterwards, whatever happened. On PostgreSQL it is a plain
    transaction: ALTER TABLE there never copies a table.

    Raises:
        MigrationError: On SQLite, the pragma did not take (foreign keys stayed on, or did not come
            back on), or the migration left a broken reference.
    """
    with eng.connect() as conn:
        sqlite = conn.dialect.name == SQLITE
        if sqlite:
            _set_foreign_keys(conn, on=False)
        try:
            with conn.begin():
                yield conn
                if sqlite:
                    _check_foreign_keys(conn)
        finally:
            if sqlite:
                _set_foreign_keys(conn, on=True)


def migrate() -> None:
    """Bring the schema to the latest migration. A database created before migrations existed
    (tables but no alembic_version) is stamped at the baseline first."""
    eng = engine()
    cfg = alembic_config()
    with migration_connection(eng) as conn:
        tables = set(inspect(conn).get_table_names())
        cfg.attributes["connection"] = conn
        if tables and ALEMBIC_VERSION_TABLE not in tables:
            command.stamp(cfg, BASELINE_REVISION)
        command.upgrade(cfg, "head")
