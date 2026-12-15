"""The first-run setup's window (SPEC 7, "First-run setup"): each start while the server has no
organization opens the setup for 15 minutes, in place of the window before, and writes until when and
at what address to the log. A start with an organization opens none, and so does a command run beside
the server."""

from __future__ import annotations

import re
from datetime import timedelta
from typing import Final

import pytest
from sqlalchemy import select

from bluemeld import cli
from bluemeld.app import prepare_database
from bluemeld.config import get_settings
from bluemeld.core.models import Organization
from bluemeld.db import utcnow
from bluemeld.firstrun import window as setup_window
from bluemeld.firstrun.window import closes_at, open_until

from setup_kit import let_the_window_pass, window_rows

LOGGED_WINDOW: Final = re.compile(r"Setup is open until (\d\d:\d\d) UTC at ")
CREATE: Final = "create-org --name Acme --slug acme --admin-email root@acme.test --admin-password pw-acme-2026".split()
FIFTEEN_MINUTES: Final = timedelta(minutes=15)


@pytest.fixture
def database(app, tmp_env, monkeypatch):
    """The command line's configured database: this test's, which `app` serves."""
    monkeypatch.setattr(get_settings(), "database_url", tmp_env["db_url"])
    return app


def _logged_windows(err: str) -> list[str]:
    return LOGGED_WINDOW.findall(err)


# ---- the window ---------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("age", "open_"),
    [(FIFTEEN_MINUTES - timedelta(seconds=1), True), (FIFTEEN_MINUTES, False)],
    ids=["a-second-before-15-minutes", "at-15-minutes"],
)
def test_the_setup_is_open_for_15_minutes_after_a_start(app, db, monkeypatch, age, open_):
    [window] = window_rows(db)
    monkeypatch.setattr(setup_window, "utcnow", lambda: window.opened_at + age)

    assert (open_until(db) is not None) == open_
    assert closes_at(window) == window.opened_at + FIFTEEN_MINUTES


# ---- at start -----------------------------------------------------------------------------------


def test_each_start_without_an_organization_opens_the_setup_again(app, db, tmp_env, capsys):
    let_the_window_pass(db)
    capsys.readouterr()

    before = utcnow()
    prepare_database(tmp_env["db_url"])

    [window] = window_rows(db)
    assert window.opened_at >= before and open_until(db) == window.opened_at + FIFTEEN_MINUTES
    assert len(_logged_windows(capsys.readouterr().err)) == 1


def test_the_start_writes_until_when_and_the_address_to_standard_error(app, db, tmp_env, monkeypatch, capsys):
    monkeypatch.setattr(get_settings(), "base_url", "https://bluemeld.example.test/")
    capsys.readouterr()

    prepare_database(tmp_env["db_url"])

    [line] = [line for line in capsys.readouterr().err.splitlines() if "Setup is open" in line]
    [window] = window_rows(db)
    until = (window.opened_at + FIFTEEN_MINUTES).strftime("%H:%M")
    assert line == (
        f"INFO:     Setup is open until {until} UTC at https://bluemeld.example.test/: whoever opens it first sets "
        "BlueMeld up. After that it stays closed until BlueMeld restarts, which opens it for another 15 minutes."
    )


def test_a_start_with_an_organization_opens_no_setup(database, db, tmp_env, capsys):
    cli.main(CREATE)
    capsys.readouterr()

    prepare_database(tmp_env["db_url"])

    assert _logged_windows(capsys.readouterr().err) == [] and not window_rows(db)


def test_demo_mode_makes_its_organization_at_start_and_opens_no_setup(app, db, tmp_env, monkeypatch, capsys):
    monkeypatch.setattr(get_settings(), "demo_mode", True)
    capsys.readouterr()

    prepare_database(tmp_env["db_url"])

    assert _logged_windows(capsys.readouterr().err) == [] and not window_rows(db)
    assert db.scalars(select(Organization.slug)).all() == ["demo"]


def test_a_command_run_beside_the_server_leaves_a_closed_setup_closed(database, db, capsysbinary):
    """Every command bootstraps the database, but only the server's start opens the setup: a command
    run while the server waits must not open it again once its window has passed."""
    let_the_window_pass(db)

    cli.main(["scrub-sql"])

    assert _logged_windows(capsysbinary.readouterr().err.decode()) == []
    assert open_until(db) is None and len(window_rows(db)) == 1
