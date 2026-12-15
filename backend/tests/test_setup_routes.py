"""The first-run setup's routes (SPEC 7, "First-run setup"), public while the server has no
organization: the sign-in page's `setup` flag, the setup's state, and the setup itself, which makes
the organization and its admin, ends the setup and signs the admin in. The setup is refused once its
window has passed, until a start opens it again; every route is gone (404) once there is an
organization; two setups at the same instant make one organization."""

from __future__ import annotations

from datetime import datetime
from functools import partial
from http import HTTPStatus
from typing import Any, Final

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from bluemeld.app import prepare_database
from bluemeld.core.models import AuditLog, Organization, User
from bluemeld.core.principal import SESSION_COOKIE
from bluemeld.core.security import PASSWORD_TOO_COMMON, PASSWORD_TOO_SHORT
from bluemeld.firstrun import service as setup_service
from bluemeld.firstrun.service import (
    ADMIN_EMAIL_REFUSED,
    ADMIN_NAME_REFUSED,
    ALREADY_SET_UP,
    NAME_REFUSED,
    SLUG_REFUSED,
)
from bluemeld.firstrun.window import needs_setup, open_until

from helpers import at_once, held_together, outcomes
from setup_kit import ADMIN, ORGANIZATION, browser, let_the_window_pass, setup_body, window_rows
from small_org import SmallOrg

OTHER_ADDRESS: Final = "198.51.100.9"
CLOSED: Final = (
    "The setup is closed: it stays open for 15 minutes after BlueMeld starts. Restart BlueMeld on the server "
    "(docker compose restart app) to open it again"
)


def _set_up(app: Any, **over: Any) -> Any:
    return browser(app).post("/v1/setup", json=setup_body(**over))


# ---- open, and closed ---------------------------------------------------------------------------


def test_the_sign_in_page_shows_the_setup_until_there_is_an_organization(app, db):
    assert TestClient(app).get("/v1/auth/config").json()["setup"] is True

    assert _set_up(app).status_code == HTTPStatus.OK

    assert TestClient(app).get("/v1/auth/config").json()["setup"] is False


def test_the_setup_says_it_is_open_until_when_and_how_long_a_password_must_be(app, db):
    state = TestClient(app).get("/v1/setup").json()

    closes = open_until(db)
    assert closes is not None
    assert state == {
        "open": True,
        "closes_at": closes.isoformat().replace("+00:00", "Z"),
        "window_minutes": 15,
        "password_min_chars": 12,
    }
    assert datetime.fromisoformat(state["closes_at"]) == closes


def test_the_setup_says_when_its_window_has_passed(app, db):
    let_the_window_pass(db)

    state = TestClient(app).get("/v1/setup").json()

    assert (state["open"], state["closes_at"]) == (False, None)
    assert TestClient(app).get("/v1/auth/config").json()["setup"] is True


@pytest.mark.parametrize("body", [setup_body(), setup_body(admin={"password": "short"})], ids=["whole", "refused"])
def test_once_its_window_has_passed_the_setup_is_refused_before_any_field_is_checked(app, db, body):
    let_the_window_pass(db)

    r = browser(app).post("/v1/setup", json=body)

    assert (r.status_code, r.json()["detail"]) == (HTTPStatus.FORBIDDEN, CLOSED)
    assert needs_setup(db) and not db.scalars(select(User)).all()


def test_a_restart_opens_a_closed_setup_again(app, db, tmp_env):
    let_the_window_pass(db)
    assert _set_up(app).status_code == HTTPStatus.FORBIDDEN

    prepare_database(tmp_env["db_url"])

    assert _set_up(app).status_code == HTTPStatus.OK


# ---- the setup ----------------------------------------------------------------------------------


def test_the_setup_makes_the_organization_and_signs_its_admin_in(app, db):
    there = browser(app)

    r = there.post("/v1/setup", json=setup_body())

    me = r.json()
    assert r.status_code == HTTPStatus.OK and SESSION_COOKIE in r.cookies
    assert (me["user"]["name"], me["user"]["email"], me["apps"]) == ("Dana Whitfield", ADMIN["email"], ["admin"])
    assert (me["org"]["name"], me["org"]["slug"]) == (ORGANIZATION["name"], ORGANIZATION["slug"])
    assert there.get("/v1/me").json()["user"]["email"] == ADMIN["email"]
    assert there.get("/v1/admin/organization").status_code == HTTPStatus.OK


def test_the_setup_works_once(app, db):
    _set_up(app)

    again = _set_up(app, organization={"slug": "another"})

    assert (again.status_code, again.json()["detail"]) == (HTTPStatus.NOT_FOUND, ALREADY_SET_UP)
    assert not window_rows(db) and len(db.scalars(select(Organization)).all()) == 1


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("GET", "/v1/setup", None),
        ("POST", "/v1/setup", setup_body()),
        ("POST", "/v1/setup", {"not": "a setup"}),
    ],
    ids=["state", "setup", "setup-malformed"],
)
@pytest.mark.parametrize("how", ["in-the-browser", "another-way"])
def test_every_setup_route_is_gone_once_there_is_an_organization(app, db, method, path, body, how):
    if how == "in-the-browser":
        _set_up(app, organization={"slug": "first"})
    else:
        SmallOrg(app, db)

    r = browser(app).request(method, path, json=body)

    assert (r.status_code, r.json()["detail"]) == (HTTPStatus.NOT_FOUND, ALREADY_SET_UP)


def test_two_setups_at_the_same_instant_make_one_organization(app, db, monkeypatch):
    sends = [
        partial(browser(app).post, "/v1/setup", json=setup_body(organization={"slug": "first"})),
        partial(browser(app, OTHER_ADDRESS).post, "/v1/setup", json=setup_body(organization={"slug": "second"})),
    ]

    with held_together(monkeypatch, [(setup_service, "set_up")], len(sends)):
        responses = at_once(sends)

    assert sorted(outcomes(responses)) == [(HTTPStatus.OK, None), (HTTPStatus.CONFLICT, ALREADY_SET_UP)]
    assert len(db.scalars(select(Organization)).all()) == 1 and len(db.scalars(select(User)).all()) == 1


@pytest.mark.parametrize(
    ("over", "problem"),
    [
        ({"organization": {"name": "  "}}, NAME_REFUSED),
        ({"organization": {"name": "n" * 201}}, NAME_REFUSED),
        ({"organization": {"slug": "Halcyon Health"}}, SLUG_REFUSED),
        ({"organization": {"slug": "a" * 81}}, SLUG_REFUSED),
        ({"organization": {"slug": "a--b"}}, SLUG_REFUSED),
        ({"admin": {"name": " "}}, ADMIN_NAME_REFUSED),
        ({"admin": {"email": ""}}, ADMIN_EMAIL_REFUSED),
        ({"admin": {"password": "harbor-07"}}, PASSWORD_TOO_SHORT),
        ({"admin": {"password": "1qaz2wsx3edc"}}, PASSWORD_TOO_COMMON),
    ],
    ids=[
        "blank-name",
        "name-of-201",
        "slug-with-a-space",
        "slug-of-81",
        "double-hyphen",
        "no-admin-name",
        "no-email",
        "short-password",
        "common-password",
    ],
)
def test_a_refused_field_says_why_and_leaves_the_setup_open(app, db, over, problem):
    r = _set_up(app, **over)

    assert (r.status_code, r.json()["detail"]) == (HTTPStatus.UNPROCESSABLE_ENTITY, problem)
    assert needs_setup(db) and open_until(db) is not None


# ---- the audit log --------------------------------------------------------------------------------


@pytest.mark.parametrize("purpose", ["incidents", "exercise"])
def test_the_new_organizations_log_starts_with_its_setup_by_its_admin(app, db, purpose):
    _set_up(app, organization={"purpose": purpose})

    org = db.scalar(select(Organization))
    admin = db.scalar(select(User))
    rows = db.scalars(select(AuditLog).where(AuditLog.org_id == org.id).order_by(AuditLog.id)).all()
    assert [r.action for r in rows] == ["organization.set_up", "auth.login"]
    first = rows[0]
    assert (first.actor_kind, first.actor_id, first.target_type, first.target_id) == (
        "user",
        admin.id,
        "organization",
        org.id,
    )
    assert first.detail == {"slug": "halcyon-health", "admin": ADMIN["email"], "exercise": purpose == "exercise"}
    assert rows[1].detail == {"method": "setup"}
