"""The first-run setup's code (SPEC 7, "First-run setup"): twelve characters without look-alikes in
three groups of four, kept only as a hash, typed without regard to case, spaces or hyphens, and
working for 24 hours. Each start while the server has no organization makes a new one and writes it
to the log, `bluemeld setup-code` prints a new one, and once there is an organization there is none."""

from __future__ import annotations

import hashlib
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
from bluemeld.firstrun import codes
from bluemeld.firstrun.codes import CodeCheck, check_code, new_code, normalized

from setup_kit import code_rows, live_code

# The alphabet spelled out: digits and capitals but 0, 1, I, L and O.
UNAMBIGUOUS: Final = frozenset("23456789ABCDEFGHJKMNPQRSTUVWXYZ")
CODE_SHAPE: Final = re.compile(r"[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}")
LOGGED_CODE: Final = re.compile(r"Setup code: ([0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4})\.")
CREATE: Final = "create-org --name Acme --slug acme --admin-email root@acme.test --admin-password pw-acme-2026".split()
DRAWS: Final = 300


@pytest.fixture
def database(app, tmp_env, monkeypatch):
    """The command line's configured database: this test's, which `app` serves."""
    monkeypatch.setattr(get_settings(), "database_url", tmp_env["db_url"])
    return app


def _logged_codes(err: str) -> list[str]:
    return LOGGED_CODE.findall(err)


# ---- the code -----------------------------------------------------------------------------------


@pytest.mark.unit
def test_a_code_is_twelve_characters_without_look_alikes_in_three_groups_of_four():
    codes = [new_code() for _ in range(DRAWS)]

    assert all(CODE_SHAPE.fullmatch(c) for c in codes)
    assert set("".join(codes).replace("-", "")) <= UNAMBIGUOUS
    assert len(set(codes)) == DRAWS


@pytest.mark.unit
@pytest.mark.parametrize("typed", ["k7qm-4txr-9whc", "K7QM 4TXR 9WHC", "  k7qm4txr9whc ", "K7QM--4TXR - 9whc"])
def test_a_code_is_compared_without_regard_to_case_spaces_or_hyphens(typed):
    assert normalized(typed) == "K7QM4TXR9WHC"


def test_only_a_hash_of_the_code_is_kept(app, db):
    code = live_code(db)

    [row] = code_rows(db)
    assert row.code_hash == hashlib.sha256(code.replace("-", "").encode()).hexdigest()
    assert not any(code.replace("-", "") in str(v).upper() for v in (row.id, row.code_hash, row.created_at))


def test_a_typed_code_matches_whatever_its_case_and_spacing(app, db):
    code = live_code(db)

    assert check_code(db, code.lower().replace("-", " ")) == CodeCheck.RIGHT
    assert check_code(db, code[:-1] + ("2" if code[-1] != "2" else "3")) == CodeCheck.WRONG


@pytest.mark.parametrize(
    ("age", "result"),
    [(timedelta(hours=24) - timedelta(seconds=1), CodeCheck.RIGHT), (timedelta(hours=24), CodeCheck.EXPIRED)],
    ids=["a-second-before-24-hours", "at-24-hours"],
)
def test_a_code_works_for_24_hours_after_it_was_made(app, db, monkeypatch, age, result):
    code = live_code(db)
    [row] = code_rows(db)
    now = utcnow()
    row.created_at = now - age
    db.commit()
    monkeypatch.setattr(codes, "utcnow", lambda: now)

    assert check_code(db, code) == result


# ---- at start -----------------------------------------------------------------------------------


def test_each_start_without_an_organization_makes_a_new_code_and_the_last_stops_working(app, db, tmp_env, capsys):
    capsys.readouterr()

    prepare_database(tmp_env["db_url"])
    prepare_database(tmp_env["db_url"])

    first, second = _logged_codes(capsys.readouterr().err)
    assert first != second and len(code_rows(db)) == 1
    assert (check_code(db, first), check_code(db, second)) == (CodeCheck.WRONG, CodeCheck.RIGHT)


def test_the_start_writes_the_code_and_the_setup_address_to_standard_error(app, db, tmp_env, monkeypatch, capsys):
    monkeypatch.setattr(get_settings(), "base_url", "https://bluemeld.example.test/")
    capsys.readouterr()

    prepare_database(tmp_env["db_url"])

    [line] = [line for line in capsys.readouterr().err.splitlines() if "Setup code" in line]
    [code] = _logged_codes(line)
    assert line == (
        f"INFO:     Setup code: {code}. Open https://bluemeld.example.test/ to set BlueMeld up; the code works "
        "once, for 24 hours, and bluemeld setup-code prints a new one."
    )
    assert check_code(db, code) == CodeCheck.RIGHT


def test_a_start_with_an_organization_makes_no_code(database, db, tmp_env, capsys):
    cli.main(CREATE)
    capsys.readouterr()

    prepare_database(tmp_env["db_url"])

    assert _logged_codes(capsys.readouterr().err) == [] and not code_rows(db)


def test_demo_mode_makes_its_organization_at_start_and_no_code(app, db, tmp_env, monkeypatch, capsys):
    monkeypatch.setattr(get_settings(), "demo_mode", True)
    capsys.readouterr()

    prepare_database(tmp_env["db_url"])

    assert _logged_codes(capsys.readouterr().err) == [] and not code_rows(db)
    assert db.scalars(select(Organization.slug)).all() == ["demo"]


# ---- bluemeld setup-code ------------------------------------------------------------------------


def test_setup_code_prints_a_new_code_and_the_last_stops_working(database, db, capsys):
    old = live_code(db)

    status = cli.main(["setup-code"])

    [new] = _logged_codes(capsys.readouterr().out)
    assert status == 0 and len(code_rows(db)) == 1
    assert (check_code(db, old), check_code(db, new)) == (CodeCheck.WRONG, CodeCheck.RIGHT)


def test_setup_code_is_refused_once_bluemeld_is_set_up(database, db, capsys):
    cli.main(CREATE)
    capsys.readouterr()

    with pytest.raises(SystemExit) as stopped:
        cli.main(["setup-code"])

    assert stopped.value.code == 1
    assert capsys.readouterr().err == (
        "bluemeld setup-code: BlueMeld is already set up, so there is no setup for a code to open; sign in at "
        "http://localhost:8000/, or add another organization with bluemeld create-org.\n"
    )
    assert not code_rows(db)


def test_a_command_run_beside_the_server_leaves_its_code_alone(database, db, capsysbinary):
    """Every command bootstraps the database, but only the server's start makes a code: a command
    run while the server waits to be set up must not replace the code its log shows."""
    code = live_code(db)

    cli.main(["scrub-sql"])

    assert _logged_codes(capsysbinary.readouterr().err.decode()) == []
    assert check_code(db, code) == CodeCheck.RIGHT and len(code_rows(db)) == 1
