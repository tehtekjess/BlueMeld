"""The first-run setup's routes (SPEC 7, "First-run setup"), public while the server has no
organization: the sign-in page's `setup` flag, the setup's state, the check of the code, and the
setup itself, which makes the organization and its admin, uses the code up and signs the admin in.
Wrong codes are throttled per address; every route is gone (404) once there is an organization; two
setups at the same instant make one organization."""

from __future__ import annotations

from functools import partial
from http import HTTPStatus
from typing import Any, Final

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from bluemeld.config import get_settings
from bluemeld.core.models import AuditLog, Organization, User
from bluemeld.core.principal import SESSION_COOKIE
from bluemeld.core.security import PASSWORD_TOO_COMMON, PASSWORD_TOO_SHORT
from bluemeld.db import utcnow
from bluemeld.firstrun import service as setup_service
from bluemeld.firstrun.codes import CodeCheck, check_code, setup_open
from bluemeld.firstrun.models import SETUP_CODE_LIFETIME
from bluemeld.firstrun.service import (
    ADMIN_EMAIL_REFUSED,
    ADMIN_NAME_REFUSED,
    ALREADY_SET_UP,
    EXPIRED_CODE,
    NAME_REFUSED,
    SLUG_REFUSED,
    WRONG_CODE,
)

from helpers import at_once, held_together, outcomes
from setup_kit import ADMIN, ORGANIZATION
from setup_kit import WRONG_CODE as A_WRONG_CODE
from setup_kit import browser, code_rows, live_code, setup_body
from small_org import SmallOrg

THROTTLED: Final = "Too many wrong setup codes; try again in 15 minutes"
OTHER_ADDRESS: Final = "198.51.100.9"


def _set_up(app: Any, code: str, **over: Any) -> Any:
    return browser(app).post("/v1/setup", json=setup_body(code, **over))


def _wrong(c: TestClient, path: str) -> int:
    body = {"code": A_WRONG_CODE} if path.endswith("/code") else setup_body(A_WRONG_CODE)
    return int(c.post(path, json=body).status_code)


# ---- open, and the code ---------------------------------------------------------------------------


def test_the_sign_in_page_shows_the_setup_until_there_is_an_organization(app, db):
    assert TestClient(app).get("/v1/auth/config").json()["setup"] is True

    assert _set_up(app, live_code(db)).status_code == HTTPStatus.OK

    assert TestClient(app).get("/v1/auth/config").json()["setup"] is False


def test_the_setup_says_it_is_open_and_how_long_a_password_must_be(app):
    assert TestClient(app).get("/v1/setup").json() == {"open": True, "password_min_chars": 12}


def test_the_check_accepts_the_code_and_leaves_it_live(app, db):
    code = live_code(db)

    r = browser(app).post("/v1/setup/code", json={"code": code.lower()})

    assert (r.status_code, r.json()) == (HTTPStatus.OK, {"ok": True})
    assert check_code(db, code) == CodeCheck.RIGHT


@pytest.mark.parametrize("path", ["/v1/setup/code", "/v1/setup"])
def test_a_wrong_code_is_refused_and_after_ten_the_address_waits(app, db, path):
    code = live_code(db)
    there = browser(app)
    limit = get_settings().sign_in_failure_limit

    statuses = [_wrong(there, path) for _ in range(limit)]
    throttled = there.post("/v1/setup/code", json={"code": code})

    assert statuses == [HTTPStatus.UNPROCESSABLE_ENTITY] * limit
    assert (throttled.status_code, throttled.json()["detail"]) == (HTTPStatus.TOO_MANY_REQUESTS, THROTTLED)
    assert int(throttled.headers["Retry-After"]) > 0
    assert browser(app, OTHER_ADDRESS).post("/v1/setup/code", json={"code": code}).status_code == HTTPStatus.OK
    assert setup_open(db)


def test_wrong_codes_on_the_check_and_on_the_setup_are_counted_together(app, db):
    live_code(db)
    there = browser(app)
    half = get_settings().sign_in_failure_limit // 2

    statuses = [_wrong(there, "/v1/setup/code") for _ in range(half)] + [
        _wrong(there, "/v1/setup") for _ in range(half)
    ]

    assert statuses == [HTTPStatus.UNPROCESSABLE_ENTITY] * (2 * half)
    assert _wrong(there, "/v1/setup") == HTTPStatus.TOO_MANY_REQUESTS


def test_a_wrong_code_says_so(app, db):
    live_code(db)

    r = browser(app).post("/v1/setup/code", json={"code": A_WRONG_CODE})

    assert (r.status_code, r.json()["detail"]) == (HTTPStatus.UNPROCESSABLE_ENTITY, WRONG_CODE)


def test_an_expired_code_says_so(app, db):
    code = live_code(db)
    [row] = code_rows(db)
    row.created_at = utcnow() - SETUP_CODE_LIFETIME
    db.commit()

    r = _set_up(app, code)

    assert (r.status_code, r.json()["detail"]) == (HTTPStatus.UNPROCESSABLE_ENTITY, EXPIRED_CODE)
    assert setup_open(db)


# ---- the setup ----------------------------------------------------------------------------------


def test_the_setup_makes_the_organization_and_signs_its_admin_in(app, db):
    there = browser(app)

    r = there.post("/v1/setup", json=setup_body(live_code(db)))

    me = r.json()
    assert r.status_code == HTTPStatus.OK and SESSION_COOKIE in r.cookies
    assert (me["user"]["name"], me["user"]["email"], me["apps"]) == ("Dana Whitfield", ADMIN["email"], ["admin"])
    assert (me["org"]["name"], me["org"]["slug"]) == (ORGANIZATION["name"], ORGANIZATION["slug"])
    assert there.get("/v1/me").json()["user"]["email"] == ADMIN["email"]
    assert there.get("/v1/admin/organization").status_code == HTTPStatus.OK


def test_the_code_works_once(app, db):
    code = live_code(db)
    _set_up(app, code)

    again = _set_up(app, code, organization={"slug": "another"})

    assert (again.status_code, again.json()["detail"]) == (HTTPStatus.NOT_FOUND, ALREADY_SET_UP)
    assert not code_rows(db) and len(db.scalars(select(Organization)).all()) == 1


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("GET", "/v1/setup", None),
        ("POST", "/v1/setup/code", {"code": A_WRONG_CODE}),
        ("POST", "/v1/setup", setup_body(A_WRONG_CODE)),
        ("POST", "/v1/setup", {"not": "a setup"}),
    ],
    ids=["state", "check", "setup", "setup-malformed"],
)
@pytest.mark.parametrize("how", ["in-the-browser", "another-way"])
def test_every_setup_route_is_gone_once_there_is_an_organization(app, db, method, path, body, how):
    if how == "in-the-browser":
        _set_up(app, live_code(db))
    else:
        SmallOrg(app, db)

    r = browser(app).request(method, path, json=body)

    assert (r.status_code, r.json()["detail"]) == (HTTPStatus.NOT_FOUND, ALREADY_SET_UP)


def test_two_setups_at_the_same_instant_make_one_organization(app, db, monkeypatch):
    code = live_code(db)
    sends = [
        partial(browser(app).post, "/v1/setup", json=setup_body(code, organization={"slug": "first"})),
        partial(browser(app, OTHER_ADDRESS).post, "/v1/setup", json=setup_body(code, organization={"slug": "second"})),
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
def test_a_refused_field_says_why_and_leaves_the_code_live(app, db, over, problem):
    code = live_code(db)

    r = _set_up(app, code, **over)

    assert (r.status_code, r.json()["detail"]) == (HTTPStatus.UNPROCESSABLE_ENTITY, problem)
    assert setup_open(db) and check_code(db, code) == CodeCheck.RIGHT


def test_a_refused_field_is_not_counted_as_a_wrong_code(app, db):
    code = live_code(db)
    there = browser(app)
    refused = [
        there.post("/v1/setup", json=setup_body(code, admin={"password": "short"})).status_code
        for _ in range(get_settings().sign_in_failure_limit + 1)
    ]

    assert set(refused) == {HTTPStatus.UNPROCESSABLE_ENTITY}
    assert there.post("/v1/setup", json=setup_body(code)).status_code == HTTPStatus.OK


# ---- the audit log --------------------------------------------------------------------------------


@pytest.mark.parametrize("purpose", ["incidents", "exercise"])
def test_the_new_organizations_log_starts_with_its_setup_by_its_admin(app, db, purpose):
    _set_up(app, live_code(db), organization={"purpose": purpose})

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
