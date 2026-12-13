"""Demo data written by an older release, for testing the upgrade path.

With BLUEMELD_TEST_DEMO_FROM set to a git revision (a branch, tag or commit; check.toml uses the last
release's tag), the demo template is not seeded by this code. The backend at that revision is taken out of
git and seeds the demo into the template database with its own migrations; this code then migrates
the database to the head. Every test that uses `demo` then runs against data an older release
wrote, upgraded in place as a deployed database would be. The upgraded schema must match the models
exactly, as a freshly migrated one does (`schema_drift`), and no table may lose rows on the way
(`stop_on_lost_rows`), except those a migration knowingly empties (`ROWS_A_MIGRATION_REMOVES`).

The older backend runs in a subprocess on this virtual environment, so its dependencies must be
installed here. The `python-upgrade` step in check.toml runs the suite this way on PostgreSQL, and
`python-upgrade-sqlite` runs the migration and tenancy tests on SQLite.

The migration tests move a test's own database with `upgrade_to` and `downgrade_to`, on the
connection `schema.migrate` uses."""

from __future__ import annotations

import io
import os
import shutil
import subprocess  # nosec B404  # runs git and this interpreter, with fixed arguments
import sys
import tarfile
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any, Final

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from sqlalchemy import Connection, create_engine, func, inspect, select, table

from bluemeld.db import engine, engine_options
from bluemeld.models import METADATA
from bluemeld.schema import ALEMBIC_VERSION_TABLE, alembic_config, migration_connection
from bluemeld.seed.demo.organization import PASSWORD as DEMO_PASSWORD

DEMO_FROM_VAR: Final = "BLUEMELD_TEST_DEMO_FROM"
# How the demo password reaches an older release's seed (see `seed_demo_with`).
DEMO_PASSWORD_VAR: Final = "BLUEMELD_TEST_DEMO_PASSWORD"
REPO_ROOT: Final = Path(__file__).resolve().parents[2]
# The package and settings prefix of a release, and of one from before the rename to BlueMeld, which
# still says casebook.
NAMES: Final = ("bluemeld", "BLUEMELD_")
NAMES_BEFORE_THE_RENAME: Final = ("casebook", "CASEBOOK_")
# Tables a migration knowingly removes rows from (or drops), and why; every other table keeps every
# row the older release wrote. None at present: no migration deletes data on the way up.
ROWS_A_MIGRATION_REMOVES: Final[Mapping[str, str]] = {}


def demo_from() -> str | None:
    """The git revision whose code seeds the demo template, or None to seed it with this code."""
    return os.environ.get(DEMO_FROM_VAR) or None


def _old_backend(revision: str, into: Path) -> Path:
    """The `backend` folder at `revision`, extracted under `into` (once per folder)."""
    backend = into / "backend"
    if not backend.exists():
        archive = subprocess.run(  # nosec B603 B607  # git, with a revision the developer chose
            ["git", "archive", "--format=tar", revision, "backend"], cwd=REPO_ROOT, check=True, capture_output=True
        ).stdout
        with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
            tar.extractall(into, filter="data")
        # An old checkout may carry a stale non-editable build of the package (DEV.md quirk 2).
        shutil.rmtree(backend / "build", ignore_errors=True)
    return backend


def seed_demo_with(revision: str, database_url: str, objects: Path, work: Path) -> None:
    """Seed the demo into the empty database at `database_url` with the backend at `revision`,
    storing its evidence under `objects`; `work` is a scratch folder for the checkout."""
    backend = _old_backend(revision, work)
    package, prefix = NAMES if (backend / NAMES[0]).is_dir() else NAMES_BEFORE_THE_RENAME
    env = {
        **os.environ,
        f"{prefix}DATABASE_URL": database_url,
        f"{prefix}STORAGE_DIR": str(objects),
        f"{prefix}RUN_WORKER": "false",
        f"{prefix}SEED_DEMO": "false",  # demo mode's name in releases up to 0.3.0
        f"{prefix}DEMO_MODE": "false",
        "PYTHONPATH": str(backend),
    }
    # The older release's own command line seeds the demo (and migrates its schema first). One from before the
    # rename gave its demo accounts Casebook's password: it hashes this release's instead, with its own code, so
    # the tests sign in as they do here and a hash it wrote must still check out.
    before_the_rename = package == NAMES_BEFORE_THE_RENAME[0]
    if before_the_rename:
        env[DEMO_PASSWORD_VAR] = DEMO_PASSWORD
    same_password = f"import os, {package}.seed.demo as d; d.PASSWORD = os.environ['{DEMO_PASSWORD_VAR}']; "
    seed = (
        f"{same_password if before_the_rename else ''}"
        f"import sys; from {package}.cli import main; sys.argv = ['{package}', 'seed-demo']; sys.exit(main())"
    )
    subprocess.run(  # nosec B603  # this interpreter, with a fixed command
        [sys.executable, "-c", seed], cwd=backend, env=env, check=True, capture_output=True
    )


def schema_drift() -> list[Any]:
    """How the configured database's schema differs from the models (empty when it matches)."""
    with engine().connect() as conn:
        ctx = MigrationContext.configure(conn, opts={"compare_type": True, "render_as_batch": True})
        return [
            d
            for d in compare_metadata(ctx, METADATA)
            if not (isinstance(d, tuple) and d[0] == "remove_table" and d[1].name == ALEMBIC_VERSION_TABLE)
        ]


def _counts(conn: Connection) -> dict[str, int]:
    return {
        name: int(conn.execute(select(func.count()).select_from(table(name))).scalar_one())
        for name in inspect(conn).get_table_names()
    }


def row_counts(database_url: str) -> dict[str, int]:
    """How many rows each table of the database at `database_url` holds (before BlueMeld migrates it)."""
    eng = create_engine(database_url, **engine_options(database_url))
    try:
        with eng.connect() as conn:
            return _counts(conn)
    finally:
        eng.dispose()


def lost_rows(
    before: Mapping[str, int], after: Mapping[str, int], *, knowingly_emptied: Mapping[str, str]
) -> dict[str, tuple[int, int]]:
    """The tables that hold fewer rows `after` than `before` (a dropped table holds none), as (before,
    after), leaving out `knowingly_emptied` (`ROWS_A_MIGRATION_REMOVES` on the upgrade path)."""
    return {
        name: (n, after.get(name, 0))
        for name, n in before.items()
        if after.get(name, 0) < n and name not in knowingly_emptied
    }


def stop_on_lost_rows(revision: str, before: Mapping[str, int]) -> None:
    """End the run if migrating `revision`'s database to the head lost rows (`before` is `row_counts`
    of it as that release left it): on SQLite, a batch rebuild with foreign keys on deletes the rows
    that refer to the rebuilt table."""
    with engine().connect() as conn:
        lost = lost_rows(before, _counts(conn), knowingly_emptied=ROWS_A_MIGRATION_REMOVES)
    if lost:
        pytest.exit(f"Migrating {revision}'s database to the head lost rows (before, after): {lost!r:.2000}", 1)


def stop_on_drift(revision: str) -> None:
    """End the run if the database `revision` wrote, now migrated to the head, differs from the models."""
    drift = schema_drift()
    if drift:
        pytest.exit(f"{revision}'s database, migrated to the head, differs from the models: {drift!r:.2000}", 1)


def upgrade_to(revision: str) -> None:
    """Move this test's database up to `revision` ("head" for the latest), as `schema.migrate` does."""
    _migrate(command.upgrade, revision)


def downgrade_to(revision: str) -> None:
    """Move this test's database down to `revision`, on the same kind of connection."""
    _migrate(command.downgrade, revision)


def _migrate(step: Callable[[Config, str], None], revision: str) -> None:
    cfg = alembic_config()
    with migration_connection(engine()) as conn:
        cfg.attributes["connection"] = conn
        step(cfg, revision)
