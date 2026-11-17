"""Shared fixtures: a fresh database and object store per test, the demo organization, and
signed-in clients that send the CSRF header automatically.

Migrating a database and seeding the demo take most of a test's time, so each is done once per
session into a template, and every test starts from its own copy of the template. The copies are
independent, so tests stay isolated.

The application is built once per process too. FastAPI builds a route's validators the first time a
request reaches it, which took most of a test's time while every test had an app of its own. The
database is the process's, not the app's, so each test points the shared app at its own copy and
gets a fresh `app.state`, where an app keeps what it counts (the sign-in throttle).

The databases are SQLite files, unless BLUEMELD_TEST_DATABASE_URL names a PostgreSQL server. Then
the templates are databases on that server, each test's copy is made with CREATE DATABASE …
TEMPLATE and dropped after the test, and the run drops everything it made when it ends."""

from __future__ import annotations

import itertools
import os
import shutil
import tempfile
import uuid
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any, TypedDict

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.engine import make_url
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool
from starlette.datastructures import State

from bluemeld import storage
from bluemeld.app import build_app, create_app, prepare_database
from bluemeld.boards import cards as board_cards
from bluemeld.boards.models import Investigation
from bluemeld.core.models import Organization, User, Workspace
from bluemeld.db import POSTGRESQL, configure, engine, new_session
from bluemeld.observables import custom as custom_types
from bluemeld.reports.exports import replay as replay_export
from bluemeld.seed.demo import seed_demo
from bluemeld.seed.demo.organization import DEMO_SLUG
from bluemeld.storage import LocalStorage
from bluemeld.worker import claim_jobs, run_job

from upgrade import demo_from, row_counts, seed_demo_with, stop_on_drift, stop_on_lost_rows

if TYPE_CHECKING:
    from httpx2 import Response  # starlette's TestClient is built on httpx2, not httpx

# Settings are read when the first app is created, so these apply to every test.
os.environ.setdefault("BLUEMELD_RUN_WORKER", "false")
os.environ.setdefault("BLUEMELD_SEED_DEMO", "false")

TEST_KINDS = ("unit", "functional", "regression")
DEFAULT_TEST_KIND = "functional"
JOB_BATCH = 20
DB_FILE = "bluemeld.db"
# SQLite's write-ahead log files, which travel with the database file when it is copied.
DB_SIDE_FILES = ("-wal", "-shm")
# A PostgreSQL server to run the suite on instead of SQLite, as an SQLAlchemy URL such as
# postgresql+psycopg://bluemeld:bluemeld@127.0.0.1:54329/bluemeld (DEV.md, "Testing"). The
# database it names is only used to create and drop this run's databases.
TEST_DATABASE_URL_VAR = "BLUEMELD_TEST_DATABASE_URL"
RUN_ID_CHARS = 8
CONNECT_TIMEOUT_SECONDS = 10


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    """Give every test exactly one kind (docs/style/testing.md).

    A test in tests/unit/ or tests/regression/ takes that kind from its folder. Any other test
    keeps the kind it is marked with (`pytestmark = pytest.mark.unit`), or is functional."""
    for item in items:
        folder = item.path.parent.name
        if folder in TEST_KINDS:
            item.add_marker(folder)
        elif not any(item.get_closest_marker(kind) for kind in TEST_KINDS):
            item.add_marker(DEFAULT_TEST_KIND)


class UserClient:
    """TestClient wrapper for one signed-in person."""

    def __init__(self, app: FastAPI, email: str | None = None, password: str = "bluemeld") -> None:
        self.http = TestClient(app, raise_server_exceptions=True)
        self.csrf: str | None = None
        self.me: Any = None  # the parsed /v1/auth/login body (JSON), once signed in
        if email:
            self.login(email, password)

    def login(self, email: str, password: str = "bluemeld", org: str | None = None) -> Any:
        """Sign in, keep the CSRF token, and return the parsed `/me` body (untyped JSON)."""
        r = self.http.post("/v1/auth/login", json={"email": email, "password": password, "org": org})
        assert r.status_code == 200, r.text
        self.me = r.json()
        self.csrf = self.me["csrf_token"]
        return self.me

    def _h(self, headers: Mapping[str, str] | None) -> dict[str, str]:
        h = dict(headers or {})
        if self.csrf:
            h.setdefault("x-csrf-token", self.csrf)
        return h

    # **kw passes TestClient's (httpx's) many request options through unchanged.
    def get(self, url: str, **kw: Any) -> Response:
        return self.http.get(url, **kw)

    def post(self, url: str, headers: Mapping[str, str] | None = None, **kw: Any) -> Response:
        return self.http.post(url, headers=self._h(headers), **kw)

    def put(self, url: str, headers: Mapping[str, str] | None = None, **kw: Any) -> Response:
        return self.http.put(url, headers=self._h(headers), **kw)

    def patch(self, url: str, headers: Mapping[str, str] | None = None, **kw: Any) -> Response:
        return self.http.patch(url, headers=self._h(headers), **kw)

    def delete(self, url: str, headers: Mapping[str, str] | None = None, **kw: Any) -> Response:
        return self.http.delete(url, headers=self._h(headers), **kw)

    def request(self, method: str, url: str, headers: Mapping[str, str] | None = None, **kw: Any) -> Response:
        return self.http.request(method, url, headers=self._h(headers), **kw)

    # convenience: assert ok and return json
    def ok(self, method: str, url: str, **kw: Any) -> Any:
        """Send a request, assert a 2xx status, and return the parsed JSON body (untyped)."""
        r = self.request(method.upper(), url, **kw)
        assert r.status_code < 300, f"{method} {url} -> {r.status_code} {r.text}"
        return r.json()


class TmpEnv(TypedDict):
    """Where this test's database and object store live."""

    db_url: str
    objects: Path


class Demo(TypedDict):
    """The seeded demo organization, with its workspaces by slug, boards by title and users by name."""

    org: Organization
    ws: dict[str, Workspace]
    invs: dict[str, Investigation]
    users: dict[str, User]


@dataclass(frozen=True)
class Template:
    """A database built once per session for tests to copy."""

    folder: Path  # its stored objects (objects/) and, on SQLite, its database file
    url: str


class PostgresServer:
    """The PostgreSQL server the suite runs on: it creates this run's databases and drops them.

    Every name carries a random run ID, so runs sharing a server never collide."""

    def __init__(self, url: str) -> None:
        self._url = make_url(url)
        if self._url.get_backend_name() != POSTGRESQL:
            pytest.exit(f"{TEST_DATABASE_URL_VAR} must be a PostgreSQL URL, not {self._url!r}", returncode=1)
        self._run = uuid.uuid4().hex[:RUN_ID_CHARS]
        self._tests = itertools.count(1)
        self._made: set[str] = set()
        # CREATE and DROP DATABASE cannot run inside a transaction. Without a connect timeout,
        # psycopg on Windows waits forever for a server that is not there.
        self._admin = create_engine(
            self._url,
            isolation_level="AUTOCOMMIT",
            poolclass=NullPool,
            connect_args={"connect_timeout": CONNECT_TIMEOUT_SECONDS},
        )

    def check(self) -> None:
        """Stop the run with a readable message when the server cannot be reached."""
        try:
            self._execute("SELECT 1")
        except OperationalError as exc:
            pytest.exit(f"{TEST_DATABASE_URL_VAR}: cannot reach {self._url!r}: {exc.orig}", returncode=1)

    def create_template(self, kind: str) -> str:
        """A new, empty database for the template `kind`; returns its URL."""
        return self._create(f"bluemeld_tpl_{kind}_{self._run}")

    def copy(self, template: Template) -> str:
        """A new database for one test, copied from `template`; returns its URL."""
        return self._create(f"bluemeld_test_{self._run}_{next(self._tests)}", template)

    def replace(self, url: str, template: Template) -> None:
        """Make the database at `url` a fresh copy of `template`."""
        name = self._name(url)
        self._drop(name)
        self._create(name, template)

    def drop(self, url: str) -> None:
        """Drop the database at `url`, closing any connections still open to it."""
        self._drop(self._name(url))

    def drop_all(self) -> None:
        """Drop every database this run made, then close the server connection."""
        for name in sorted(self._made):
            self._drop(name)
        self._admin.dispose()

    def _create(self, name: str, template: Template | None = None) -> str:
        source = f' TEMPLATE "{self._name(template.url)}"' if template else ""
        self._execute(f'CREATE DATABASE "{name}"{source}')
        self._made.add(name)
        return self._url.set(database=name).render_as_string(hide_password=False)

    def _drop(self, name: str) -> None:
        self._execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        self._made.discard(name)

    def _execute(self, sql: str) -> None:
        with self._admin.connect() as conn:
            conn.exec_driver_sql(sql)

    @staticmethod
    def _name(url: str) -> str:
        name = make_url(url).database
        assert name, url
        return name


def _sqlite_url(folder: Path) -> str:
    return f"sqlite:///{(folder / DB_FILE).as_posix()}"


def _copy_database(src: Path, dst: Path) -> None:
    """Copy the SQLite database in folder `src` (with its log files, if any) over the one in `dst`."""
    for suffix in ("", *DB_SIDE_FILES):
        target = dst / f"{DB_FILE}{suffix}"
        target.unlink(missing_ok=True)
        source = src / f"{DB_FILE}{suffix}"
        if source.exists():
            shutil.copyfile(source, target)


def _build_template(folder: Path, server: PostgresServer | None, *, with_demo: bool) -> Template:
    """Migrate and bootstrap a database (and seed the demo when asked), then close it.

    With BLUEMELD_TEST_DEMO_FROM set, an older release seeds the demo and this code only migrates
    it, which must leave the schema exactly as the models describe it (see upgrade.py)."""
    url = _sqlite_url(folder) if server is None else server.create_template("demo" if with_demo else "blank")
    (folder / "objects").mkdir()
    old_release = demo_from() if with_demo else None
    old_rows: dict[str, int] = {}
    if old_release:
        seed_demo_with(old_release, url, folder / "objects", folder / "old-release")
        old_rows = row_counts(url)
    storage.set_storage(LocalStorage(folder / "objects"))
    create_app(database_url=url, run_worker=False)
    if old_release:
        stop_on_drift(old_release)
        stop_on_lost_rows(old_release, old_rows)
    elif with_demo:
        s = new_session()
        try:
            seed_demo(s)
        finally:
            s.close()
    engine().dispose()  # PostgreSQL copies a template only while nothing is connected to it
    storage.set_storage(None)
    return Template(folder, url)


@pytest.fixture(scope="session")
def postgres_server() -> Iterator[PostgresServer | None]:
    """The PostgreSQL server named by BLUEMELD_TEST_DATABASE_URL, or None to use SQLite files."""
    url = os.environ.get(TEST_DATABASE_URL_VAR)
    if not url:
        yield None
        return
    server = PostgresServer(url)
    server.check()
    yield server
    server.drop_all()


@pytest.fixture(scope="session")
def blank_template(tmp_path_factory: pytest.TempPathFactory, postgres_server: PostgresServer | None) -> Template:
    """A migrated, bootstrapped database (no organizations), built once per session."""
    return _build_template(tmp_path_factory.mktemp("template-blank"), postgres_server, with_demo=False)


@pytest.fixture(scope="session")
def demo_template(tmp_path_factory: pytest.TempPathFactory, postgres_server: PostgresServer | None) -> Template:
    """The same, with the demo organization seeded, and its stored objects."""
    return _build_template(tmp_path_factory.mktemp("template-demo"), postgres_server, with_demo=True)


@pytest.fixture
def tmp_env(tmp_path: Path, blank_template: Template, postgres_server: PostgresServer | None) -> Iterator[TmpEnv]:
    obj = tmp_path / "objects"
    obj.mkdir()
    if postgres_server is None:
        _copy_database(blank_template.folder, tmp_path)
        url = _sqlite_url(tmp_path)
    else:
        url = postgres_server.copy(blank_template)
    storage.set_storage(LocalStorage(obj))
    yield {"db_url": url, "objects": obj}
    storage.set_storage(None)
    if postgres_server is not None:
        postgres_server.drop(url)


@pytest.fixture(scope="session")
def shared_app() -> FastAPI:
    """The application every test in this process uses (see the module docstring)."""
    return build_app(run_worker=False)


@pytest.fixture
def app(tmp_env: TmpEnv, shared_app: FastAPI) -> Iterator[FastAPI]:
    prepare_database(tmp_env["db_url"])
    shared_app.state = State()
    yield shared_app
    engine().dispose()


@pytest.fixture
def db(app: FastAPI) -> Iterator[Session]:
    s = new_session()
    yield s
    s.close()


@pytest.fixture
def demo(
    app: FastAPI, db: Session, tmp_env: TmpEnv, demo_template: Template, postgres_server: PostgresServer | None
) -> Demo:
    """The demo organization (from the session's template), with a lookup of its interesting objects."""
    db.close()
    engine().dispose()  # release this test's database so the demo copy can replace it
    if postgres_server is None:
        _copy_database(demo_template.folder, tmp_env["objects"].parent)
    else:
        postgres_server.replace(tmp_env["db_url"], demo_template)
    shutil.copytree(demo_template.folder / "objects", tmp_env["objects"], dirs_exist_ok=True)
    # A demo template built just now (a test's first `getfixturevalue("demo")`) left the engine and
    # storage on itself: point both back at this test's database and objects.
    configure(tmp_env["db_url"])
    storage.set_storage(LocalStorage(tmp_env["objects"]))
    custom_types.load(db)  # as bootstrap does: the registry follows the database
    org = db.scalar(select(Organization).where(Organization.slug == DEMO_SLUG))
    assert org is not None
    ws = {w.slug: w for w in db.scalars(select(Workspace).where(Workspace.org_id == org.id)).all()}
    invs = {i.title: i for i in db.scalars(select(Investigation).where(Investigation.org_id == org.id)).all()}
    users = {u.email.split("@")[0]: u for u in db.scalars(select(User).where(User.org_id == org.id)).all()}
    return {"org": org, "ws": ws, "invs": invs, "users": users}


@pytest.fixture
def client_for(app: FastAPI) -> Callable[[str], UserClient]:
    cache: dict[str, UserClient] = {}

    def make(who: str) -> UserClient:
        email = who if "@" in who else f"{who}@demo.test"
        if email not in cache:
            cache[email] = UserClient(app, email)
        return cache[email]

    return make


@pytest.fixture
def temp_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Where this test's temporary files go (`tempfile`), to see that none is left behind."""
    folder = tmp_path / "temp"
    folder.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(folder))
    return folder


@pytest.fixture
def replay_player(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A stand-in for the built replay player. The standalone replay (an export, and every accepted
    version in the close-out package) needs it, and a deployed server always has it (the Docker image
    builds it), so a test has one whether or not the frontend was built here."""
    player = tmp_path / "bluemeld-replay.js"
    player.write_text("window.__player = true;", encoding="utf-8")
    monkeypatch.setattr(replay_export, "PLAYER_PATH", player)
    return player


@pytest.fixture(autouse=True)
def cold_known_hosts(monkeypatch: pytest.MonkeyPatch) -> None:
    """Every test starts with no workspace's machine names cached. The extractor keeps them in the
    process for 30 s, keyed by workspace id, and every copy of the demo has the same ids, so a host
    tagged in one test would otherwise still be known in the next one on the same worker."""
    monkeypatch.setattr(board_cards, "_known_cache", {})


def inv_by_prefix(demo: Demo, prefix: str) -> Investigation:
    """The demo board whose title starts with `prefix`."""
    for title, inv in demo["invs"].items():
        if title.startswith(prefix):
            return inv
    raise KeyError(prefix)


def run_jobs() -> int:
    """Run queued jobs until none are left, as the worker would; returns how many ran."""
    n = 0
    while True:
        ids = claim_jobs(JOB_BATCH)
        if not ids:
            return n
        for j in ids:
            run_job(j)
            n += 1
