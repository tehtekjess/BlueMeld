"""Alembic environment. BlueMeld runs migrations itself at startup (`schema.migrate`); the
`alembic` command works too, with backend/alembic.ini and BLUEMELD_DATABASE_URL.

Every migration runs on a `schema.migration_connection`: on SQLite foreign keys must be off, or a
batch migration's table copy deletes, through ON DELETE CASCADE, the rows that refer to the table. A
connection with them on is refused before anything runs."""

from __future__ import annotations

from contextlib import AbstractContextManager
from typing import Any, Final, Protocol

from alembic import context
from alembic.config import Config
from sqlalchemy import Connection, create_engine

from bluemeld.config import get_settings
from bluemeld.db import SQLITE, engine_options
from bluemeld.models import METADATA
from bluemeld.schema import MigrationError, foreign_keys_on, migration_connection

# Migration scripts import the custom column types (UTCDateTime, JSONType) from here.
USER_MODULE_PREFIX: Final = "bluemeld.db."


class MigrationEnvironment(Protocol):
    """The part of Alembic's environment this script uses.

    Alembic fills in the `alembic.context` module while it runs this script; the script is
    handed that module as an implementation of this interface.
    """

    config: Config

    def configure(self, **options: Any) -> None:
        """Set up the migration context (connection or URL, metadata, rendering options)."""

    def begin_transaction(self) -> AbstractContextManager[object]:
        """The transaction the migrations run in."""

    def run_migrations(self, **kw: Any) -> None:
        """Run the pending migrations."""

    def is_offline_mode(self) -> bool:
        """Whether Alembic is writing SQL instead of running it."""


def _run(env: MigrationEnvironment, **options: Any) -> None:
    env.configure(target_metadata=METADATA, user_module_prefix=USER_MODULE_PREFIX, **options)
    with env.begin_transaction():
        env.run_migrations()


def _run_online(env: MigrationEnvironment, connection: Connection) -> None:
    sqlite = connection.dialect.name == SQLITE
    if sqlite and foreign_keys_on(connection):
        raise MigrationError(
            "SQLite migrations must run with foreign keys off (schema.migration_connection): "
            "a batch migration's table copy would delete the rows that refer to the table"
        )
    _run(env, connection=connection, render_as_batch=sqlite, compare_type=True)


def _url(env: MigrationEnvironment) -> str:
    return env.config.get_main_option("sqlalchemy.url") or get_settings().database_url


def main(env: MigrationEnvironment) -> None:
    """Run the migrations on the connection BlueMeld passed in, or on the configured database."""
    if env.is_offline_mode():
        _run(env, url=_url(env), literal_binds=True)
        return
    conn = env.config.attributes.get("connection")
    if conn is not None:
        _run_online(env, conn)
        return
    url = _url(env)
    with migration_connection(create_engine(url, **engine_options(url))) as connection:
        _run_online(env, connection)


main(context)
