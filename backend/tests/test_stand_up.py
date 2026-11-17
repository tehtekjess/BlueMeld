"""A new incident in minutes (docs/user-guide.md, part 2): `bluemeld create-org` makes the organization
and its admin, then loads the firm's kit, the teams and the people, with the Admin pages' own CSV
imports; or a bare `create-org`, then Admin's Import kit and the two CSV imports, gives the same
organization. A malformed file, or a refusal at any step, creates nothing; a bad people row is
reported and the rest imported."""

from __future__ import annotations

import io
import json
from pathlib import Path
from typing import Any, Final

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from bluemeld import cli
from bluemeld.config import get_settings
from bluemeld.core.models import AuditLog

from conftest import UserClient

PASSWORD: Final = "pw-acme-2026"
CREATE: Final = f"create-org --name Acme --slug acme --admin-email root@acme.test --admin-password {PASSWORD}".split()
TEAMS: Final = "name,slug,code\nBlue team 1,blue-1,BLU1\nBlue team 2,blue-2,BLU2\n"
USERS: Final = (
    "email,display_name,password,roles,tlp_clearance,executor_groups\n"
    "lee@acme.test,Lee Park,lee-park-2026-pw,lead@blue-1,AMBER,\n"
    "bob@acme.test,Bob Ruiz,,investigator@blue-2;gold,GREEN,netops\n"
    "ian@acme.test,Ian Shaw,,intel_lead,RED,\n"
)
KIT: Final = {
    "kit_version": 1,
    "settings": {"coach_mode": "guided"},
    "threat_actors": [{"name": "INVOICE SPIDER", "kind": "named"}],
}


@pytest.fixture
def database(app, tmp_env, monkeypatch):
    """The command line's configured database: this test's, which `app` serves."""
    monkeypatch.setattr(get_settings(), "database_url", tmp_env["db_url"])
    return app


def _files(tmp_path: Path, **texts: str) -> list[str]:
    """Each text written to `<name>.csv` (or `kit.json`) under `tmp_path`, as create-org flags."""
    args: list[str] = []
    for name, text in texts.items():
        path = tmp_path / (f"{name}.json" if name == "kit" else f"{name}.csv")
        path.write_bytes(text.encode())
        args += [f"--{name}", str(path)]
    return args


def _admin(app: Any, email: str = "root@acme.test") -> UserClient:
    return UserClient(app, email, PASSWORD)


def _teams(admin: UserClient) -> list[tuple[str, str, str]]:
    return sorted((w["name"], w["slug"], w["code"]) for w in admin.ok("get", "/v1/admin/workspaces"))


def _people(admin: UserClient) -> list[tuple[Any, ...]]:
    """Everyone but admins, with their roles named by team slug."""
    slugs = {w["id"]: w["slug"] for w in admin.ok("get", "/v1/admin/workspaces")}
    return sorted(
        (
            u["email"],
            u["display_name"],
            u["tlp_clearance"],
            tuple(u["executor_groups"]),
            tuple(sorted(f"{r['role']}@{slugs.get(r['workspace_id'], '')}" for r in u["roles"])),
        )
        for u in admin.ok("get", "/v1/admin/users")
        if not any(r["role"] == "admin" for r in u["roles"])
    )


def _kit(admin: UserClient) -> dict[str, Any]:
    kit = dict(json.loads(admin.get("/v1/admin/kit").content))
    kit.pop("source")
    return kit


def _refused(capsys: Any, args: list[str]) -> str:
    with pytest.raises(SystemExit) as stopped:
        cli.main(args)
    assert stopped.value.code == 1
    return str(capsys.readouterr().err)


def _nothing_created(app: Any) -> bool:
    login = {"email": "root@acme.test", "password": PASSWORD}
    return TestClient(app).post("/v1/auth/login", json=login).status_code == 401


# ---- the one command --------------------------------------------------------------------------


def test_one_command_loads_the_kit_the_teams_and_the_people(database, tmp_path, capsys):
    status = cli.main([*CREATE, *_files(tmp_path, kit=json.dumps(KIT), teams=TEAMS, users=USERS)])

    admin = _admin(database)
    assert status == 0
    assert _teams(admin) == [("Blue team 1", "blue-1", "BLU1"), ("Blue team 2", "blue-2", "BLU2")]
    assert [p[0] for p in _people(admin)] == ["bob@acme.test", "ian@acme.test", "lee@acme.test"]
    assert _kit(admin)["settings"]["coach_mode"] == "guided"
    assert UserClient(database, "lee@acme.test", "lee-park-2026-pw").ok("get", "/v1/me")["user"]["name"] == "Lee Park"
    assert capsys.readouterr().out.splitlines()[1:] == [
        "Imported the kit: 1 settings; threat actors 1",
        "Imported teams: 2",
        "Imported people: 3 created, 0 updated",
    ]


def test_the_imports_are_audited_as_bluemelds_own(database, tmp_path, db):
    cli.main([*CREATE, *_files(tmp_path, teams=TEAMS, users=USERS)])

    rows = db.scalars(
        select(AuditLog).where(AuditLog.action.in_(["admin.workspaces.imported", "admin.users.imported"]))
    )
    assert sorted((r.action, r.actor_kind, r.detail.get("created")) for r in rows) == [
        ("admin.users.imported", "system", 3),
        ("admin.workspaces.imported", "system", 2),
    ]


def test_the_browser_route_gives_the_same_organization_as_the_one_command(database, tmp_path):
    cli.main([*CREATE, *_files(tmp_path, kit=json.dumps(KIT), teams=TEAMS, users=USERS)])
    cli.main(f"create-org --name Beta --slug beta --admin-email root@beta.test --admin-password {PASSWORD}".split())
    beta = _admin(database, "root@beta.test")

    beta.ok("post", "/v1/admin/kit", files={"file": ("kit.json", json.dumps(KIT).encode(), "application/json")})
    beta.ok("post", "/v1/admin/import/workspaces", files={"file": ("teams.csv", TEAMS.encode(), "text/csv")})
    beta.ok("post", "/v1/admin/import/users", files={"file": ("users.csv", USERS.encode(), "text/csv")})

    acme = _admin(database)
    assert _kit(beta) == _kit(acme)
    assert _teams(beta) == _teams(acme)
    assert _people(beta) == _people(acme)


def test_the_admins_password_may_come_from_standard_input(database, monkeypatch):
    monkeypatch.setattr("sys.stdin", io.StringIO(f"{PASSWORD}\n"))

    status = cli.main([*CREATE[:-1], "-"])

    assert status == 0
    assert _admin(database).ok("get", "/v1/me")["user"]["email"] == "root@acme.test"


# ---- what is reported, and what refuses everything ---------------------------------------------


def test_a_bad_people_row_is_reported_and_the_rest_imported(database, tmp_path, capsys):
    users = USERS + "eve@acme.test,Eve,,wizard,AMBER,\nzed@acme.test,Zed,short,gold,AMBER,\n"

    cli.main([*CREATE, *_files(tmp_path, teams=TEAMS, users=users)])

    out = capsys.readouterr().out.splitlines()
    assert out[-3:] == [
        "Imported people: 4 created, 0 updated",
        "Users file, line 5: unknown role wizard",
        "Users file, line 6: A password needs at least 12 characters; the row was skipped",
    ]
    assert "eve@acme.test" in [p[0] for p in _people(_admin(database))]


def test_the_people_cannot_take_the_new_admins_own_admin_role(database, tmp_path, capsys):
    users = "email,roles\nroot@acme.test,lead@blue-1\n"

    cli.main([*CREATE, *_files(tmp_path, teams=TEAMS, users=users)])

    assert capsys.readouterr().out.splitlines()[-1] == (
        "Users file, line 2: you cannot remove your own admin role; your roles were left unchanged"
    )
    assert _admin(database).ok("get", "/v1/admin/organization")["slug"] == "acme"


@pytest.mark.parametrize(
    ("teams", "users", "problem"),
    [
        ("label,code\nBlue,BLU\n", USERS, "The teams file has no name column: its first line must name the columns"),
        (TEAMS, "name,roles\nLee,lead@blue-1\n", "The users file has no email column"),
        ("name,code\nBlue team 1,B\n", USERS, "Row 2 (Blue team 1):"),
        ("name,code\nOne,SAME\nTwo,SAME\n", USERS, "Row 3 (Two):"),
    ],
    ids=["teams-without-a-name-column", "users-without-an-email-column", "a-bad-code", "a-code-twice"],
)
def test_a_malformed_file_refuses_everything(database, tmp_path, capsys, teams, users, problem):
    err = _refused(capsys, [*CREATE, *_files(tmp_path, kit=json.dumps(KIT), teams=teams, users=users)])

    assert err.startswith(f"bluemeld create-org: {problem}")
    assert _nothing_created(database)


def test_a_csv_file_that_is_missing_is_refused(database, tmp_path, capsys):
    err = _refused(capsys, [*CREATE, "--teams", str(tmp_path / "teams.csv")])

    assert err.endswith("can't be read: No such file or directory (--teams).\n")
    assert _nothing_created(database)


def test_a_slug_twice_in_the_teams_file_skips_the_second_row_and_says_so(database, tmp_path, capsys):
    teams = "name,slug\nBlue team,blue\nBlue again,blue\n"

    cli.main([*CREATE, *_files(tmp_path, teams=teams)])

    assert capsys.readouterr().out.splitlines()[1:] == [
        "Imported teams: 1",
        "Teams file, line 3: a team already has the slug blue; the row was skipped",
    ]


def test_a_file_that_is_not_utf8_refuses_everything(database, tmp_path, capsys):
    path = tmp_path / "users.csv"
    path.write_bytes("email,password\njose@acme.test,Passwört-2026-x\n".encode("cp1252"))

    err = _refused(capsys, [*CREATE, "--users", str(path)])

    assert err == "bluemeld create-org: The file is not UTF-8 text (--users).\n"
    assert _nothing_created(database)


def test_a_file_that_starts_with_a_byte_order_mark_is_read(database, tmp_path):
    path = tmp_path / "teams.csv"
    path.write_bytes("\ufeffname,code\nBlue team,BLUE\n".encode())

    cli.main([*CREATE, "--teams", str(path)])

    assert _teams(_admin(database)) == [("Blue team", "blue-team", "BLUE")]


def test_a_cell_the_csv_module_cant_read_refuses_everything(database, tmp_path, capsys):
    teams = "name\n" + "x" * 200_000 + "\n"

    err = _refused(capsys, [*CREATE, *_files(tmp_path, teams=teams)])

    assert err.startswith("bluemeld create-org: The file could not be read as CSV:")
    assert err.endswith(" (--teams).\n")
    assert _nothing_created(database)


@pytest.mark.parametrize(
    "sent", [f"{PASSWORD}\r\n", PASSWORD, f"\ufeff{PASSWORD}\n"], ids=["crlf", "no-newline", "bom"]
)
def test_the_password_on_standard_input_is_read_without_its_line_ending(database, monkeypatch, sent):
    monkeypatch.setattr("sys.stdin", io.StringIO(sent))

    cli.main([*CREATE[:-1], "-"])

    assert _admin(database).ok("get", "/v1/me")["user"]["email"] == "root@acme.test"


def test_nothing_on_standard_input_is_refused(database, monkeypatch, capsys):
    monkeypatch.setattr("sys.stdin", io.StringIO(""))

    err = _refused(capsys, [*CREATE[:-1], "-"])

    assert err == "bluemeld create-org: nothing came on standard input (--admin-password -).\n"


def test_the_people_cannot_change_the_new_admins_password_or_clearance(database, tmp_path, capsys):
    users = "email,password,tlp_clearance\nROOT@acme.test,other-password-2026,CLEAR\n"

    cli.main([*CREATE, *_files(tmp_path, users=users)])

    assert capsys.readouterr().out.splitlines()[-1] == (
        "Users file, line 2: your own password and clearance were left as they are; change them on the Users page"
    )
    me = _admin(database).ok("get", "/v1/me")
    assert me["user"]["tlp_clearance"] == "RED"


def test_the_summary_and_the_audit_name_whoever_the_people_file_makes_an_admin(database, tmp_path, capsys, db):
    users = "email,roles\nana@acme.test,admin\nbob@acme.test,gold\n"

    cli.main([*CREATE, *_files(tmp_path, users=users)])

    assert "Made admins: ana@acme.test" in capsys.readouterr().out.splitlines()
    row = db.scalar(select(AuditLog).where(AuditLog.action == "admin.users.imported"))
    assert row is not None and row.detail["admins"] == ["ana@acme.test"]


def test_creating_the_organization_is_audited_first(database, db):
    cli.main(CREATE)

    [row] = db.scalars(select(AuditLog).where(AuditLog.action == "organization.created")).all()
    assert (row.actor_kind, row.detail) == ("system", {"slug": "acme", "admin": "root@acme.test"})


@pytest.mark.parametrize(
    ("flag", "value", "problem"),
    [
        ("--slug", "Acme Corp", "the slug must be lower-case letters and digits joined by hyphens"),
        ("--slug", "a" * 81, "the slug must be lower-case letters and digits joined by hyphens"),
        ("--name", " ", "the name must have 1 to 200 characters (--name)."),
        ("--name", "n" * 201, "the name must have 1 to 200 characters (--name)."),
    ],
    ids=["slug-with-a-space", "slug-of-81", "blank-name", "name-of-201"],
)
def test_a_name_or_slug_the_organization_cant_have_is_refused(database, capsys, flag, value, problem):
    args = list(CREATE)
    args[args.index(flag) + 1] = value

    err = _refused(capsys, args)

    assert err.startswith(f"bluemeld create-org: {problem}")
    assert _nothing_created(database)
