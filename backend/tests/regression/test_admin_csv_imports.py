"""The Admin teams and users CSV imports (SPEC 4.20), which `bluemeld create-org` shares: a file
without its key column, a slug twice in one file, a file that isn't UTF-8, and the importing admin's own
row. Each test's docstring names what broke."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog

from conftest import UserClient
from small_org import PERSON_PASSWORD, SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _upload(admin: UserClient, what: str, body: bytes) -> Any:
    return admin.post(f"/v1/admin/import/{what}", files={"file": (f"{what}.csv", body, "text/csv")})


@pytest.mark.parametrize(
    ("route", "body", "detail"),
    [
        ("workspaces", b"label\nBlue\n", "The teams file has no name column"),
        ("users", b"name\nLee\n", "The users file has no email column"),
        ("users", b"", "The users file has no email column"),
    ],
    ids=["teams", "users", "an-empty-file"],
)
def test_a_file_without_its_key_column_is_refused(org, route, body, detail):
    """A file whose header named no `name` (or `email`) column imported nothing and said so with a 200."""
    r = _upload(org.admin, route, body)

    assert r.status_code == 422
    assert r.json()["detail"].startswith(detail)


def test_a_slug_twice_in_one_teams_file_skips_the_second_row(org):
    """The second row with one slug hit the unique key: 409 "Someone else saved the same thing at the
    same moment", for a mistake in the file."""
    r = _upload(org.admin, "workspaces", b"name,slug\nRed team,red\nRed again,red\n")

    assert r.json() == {"created": 1, "skipped": ["line 3: a team already has the slug red; the row was skipped"]}


@pytest.mark.parametrize("route", ["workspaces", "users"])
def test_a_file_that_is_not_utf8_is_refused(org, route):
    """A spreadsheet's "CSV" saved in a Windows code page had its letters replaced with U+FFFD, so a
    password cell set a password nobody could type."""
    body = "email,name,password\njose@other.test,José,Passwört-2026-x\n".encode("cp1252")

    r = _upload(org.admin, route, body)

    assert (r.status_code, r.json()["detail"]) == (422, "The file is not UTF-8 text")


def test_the_importing_admin_keeps_their_own_password_and_clearance(org):
    """The admin's own row in a users file changed their password and lowered their clearance, with
    nothing said but "1 updated"."""
    email = org.admin.ok("get", "/v1/me")["user"]["email"]
    body = f"email,password,tlp_clearance\n{email},{PERSON_PASSWORD},CLEAR\n".encode()

    out = _upload(org.admin, "users", body).json()

    assert out["errors"] == [
        "line 2: your own password and clearance were left as they are; change them on the Users page"
    ]
    assert org.admin.ok("get", "/v1/me")["user"]["tlp_clearance"] != "CLEAR"


def test_the_audit_names_whoever_a_users_file_makes_an_admin(org, db):
    """Granting admin through a users file showed only as a count in the audit log."""
    _upload(org.admin, "users", b"email,roles\nnew-admin@other.test,admin\n")

    row = db.scalar(select(AuditLog).where(AuditLog.action == "admin.users.imported"))
    assert row is not None and row.detail["admins"] == ["new-admin@other.test"]
