"""Security of sessions: the CSRF token on every route that changes something, the session
cookie's flags, and sign-in answers that don't reveal which emails have accounts."""

from __future__ import annotations

import re
from collections.abc import Callable
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from bluemeld.config import get_settings
from bluemeld.core import router_auth, security
from bluemeld.core.principal import SAFE_METHODS, SESSION_COOKIE

from small_org import PASSWORD, SmallOrg

CSRF_REFUSED = "The request's CSRF token is missing or out of date; reload the page and try again"
# Routes that change something without a session: they create one (a sign-in, and the first-run setup, whose
# routes answer only while the server has no organization, so before any session can exist), or trade
# credentials for a token.
NO_SESSION_ROUTES = {
    ("POST", "/v1/auth/login"),
    ("POST", "/v1/setup/code"),
    ("POST", "/v1/setup"),
    ("POST", "/v1/oauth/token"),
}


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


def _changing_routes(app: FastAPI) -> list[tuple[str, str]]:
    """Every (method, path) in the API description that changes something, path parameters filled in."""
    return [
        (method.upper(), re.sub(r"\{[^}]+\}", "x", path))
        for path, operations in app.openapi()["paths"].items()
        for method in operations
        if method.upper() not in SAFE_METHODS and (method.upper(), path) not in NO_SESSION_ROUTES
    ]


class _Counting:
    """Stands in for `verify_password` and counts the passwords it checks."""

    def __init__(self, real: Callable[..., bool]) -> None:
        self.real = real
        self.calls = 0

    def __call__(self, *args: Any) -> bool:
        self.calls += 1
        return self.real(*args)


# ---- CSRF ---------------------------------------------------------------------------------


def test_every_route_that_changes_something_needs_the_csrf_token(app, org):
    admin = org.admin
    refused = []

    for method, path in _changing_routes(app):
        r = admin.http.request(method, path)  # the session cookie, without the CSRF header
        refused.append((method, path, r.status_code == 403 and r.json().get("detail") == CSRF_REFUSED))

    assert len(refused) > 100
    assert [(m, p) for m, p, ok in refused if not ok] == []


def test_a_multipart_upload_needs_the_csrf_token(org):
    board = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Upload"})

    r = org.lead.http.post(
        f"/v1/investigations/{board['investigation']['id']}/evidence", files={"file": ("a.txt", b"a", "text/plain")}
    )

    assert r.status_code == 403 and r.json()["detail"] == CSRF_REFUSED


# ---- the session cookie -------------------------------------------------------------------


@pytest.mark.regression
def test_a_sign_in_over_https_sets_a_secure_cookie(app, org):
    """Regression: the session cookie was marked Secure only when BLUEMELD_COOKIE_SECURE was set,
    so a server reached over HTTPS without it handed out a cookie the browser would also send
    over plain HTTP."""
    c = TestClient(app, base_url="https://testserver")

    r = c.post("/v1/auth/login", json={"email": "inv@other.test", "password": PASSWORD})

    assert r.status_code == 200
    assert "Secure" in r.headers["set-cookie"]


def test_a_sign_in_over_http_sets_a_cookie_without_secure(app, org):
    r = TestClient(app).post("/v1/auth/login", json={"email": "inv@other.test", "password": PASSWORD})

    assert r.status_code == 200
    assert "Secure" not in r.headers["set-cookie"]


def test_cookie_secure_marks_the_cookie_secure_over_http(app, org, monkeypatch):
    monkeypatch.setattr(get_settings(), "cookie_secure", True)

    r = TestClient(app).post("/v1/auth/login", json={"email": "inv@other.test", "password": PASSWORD})

    assert r.status_code == 200
    assert "Secure" in r.headers["set-cookie"]


def test_signing_in_replaces_a_session_cookie_the_browser_already_had(app, org):
    c = TestClient(app, cookies={SESSION_COOKIE: "planted-by-someone-else"})

    r = c.post("/v1/auth/login", json={"email": "inv@other.test", "password": PASSWORD})

    assert r.headers["set-cookie"].startswith(f"{SESSION_COOKIE}=")
    assert "planted-by-someone-else" not in r.headers["set-cookie"]


# ---- sign-in answers ----------------------------------------------------------------------


@pytest.mark.regression
@pytest.mark.parametrize(
    "email", ["inv@other.test", "nobody@other.test"], ids=["an account's email", "an email with no account"]
)
def test_a_wrong_sign_in_checks_one_password_whether_or_not_the_email_has_an_account(app, org, monkeypatch, email):
    """Regression: an unknown email was refused without checking any password, so it answered in
    microseconds while a known one took an Argon2 check; the time told which emails had accounts."""
    counting = _Counting(security.verify_password)
    monkeypatch.setattr(router_auth, "verify_password", counting)

    r = TestClient(app).post("/v1/auth/login", json={"email": email, "password": "wrong password"})

    assert r.status_code == 401
    assert counting.calls == 1


@pytest.mark.regression
def test_an_unknown_client_id_checks_a_secret_too(app, org, monkeypatch):
    """Regression: an unknown client id was refused without checking any secret, so the time
    told which client ids exist."""
    counting = _Counting(security.verify_password)
    monkeypatch.setattr(router_auth, "verify_password", counting)

    r = TestClient(app).post(
        "/v1/oauth/token", data={"grant_type": "client_credentials", "client_id": "cli_nope", "client_secret": "s"}
    )

    assert r.status_code == 401
    assert counting.calls == 1


# ---- the password policy (SPEC 6.4) -------------------------------------------------------

TOO_SHORT = "A password needs at least 12 characters"
TOO_COMMON = "That password is on a list of common passwords; choose another"


def _new_user(org: SmallOrg, password: str) -> Any:
    body = {"display_name": "Nina", "email": "nina@other.test", "password": password, "roles": []}
    return org.admin.post("/v1/admin/users", json=body)


def _users_csv(org: SmallOrg, text: str) -> Any:
    return org.admin.ok("post", "/v1/admin/import/users", files={"file": ("users.csv", text.encode(), "text/csv")})


def _emails(org: SmallOrg) -> set[str]:
    return {u["email"] for u in org.admin.ok("get", "/v1/admin/users")}


@pytest.mark.regression
def test_a_one_character_password_is_refused(org):
    """Regression KD-52: an admin, the users CSV or a reset could set a one-character password."""
    r = org.admin.post(
        "/v1/admin/users",
        json={"display_name": "Short", "email": "short@other.test", "password": "x", "roles": []},
    )

    assert (r.status_code, r.json()["detail"]) == (422, TOO_SHORT)
    assert "short@other.test" not in _emails(org)


@pytest.mark.parametrize(
    ("password", "detail"),
    [
        ("lemon-tree-1", None),
        ("lemon-tree1", TOO_SHORT),
        ("qwerty123456", TOO_COMMON),
        ("QWERTY123456", TOO_COMMON),
        ("PassWordPassWord", TOO_COMMON),
    ],
    ids=["twelve characters", "eleven characters", "common", "common in capitals", "common in mixed case"],
)
def test_a_new_password_needs_twelve_characters_and_not_a_common_one(org, password, detail):
    r = _new_user(org, password)

    assert (r.status_code, r.json().get("detail")) == ((201, None) if detail is None else (422, detail))


def test_a_password_meeting_the_policy_signs_in(app, org):
    _new_user(org, "lemon-tree-1")

    r = TestClient(app).post("/v1/auth/login", json={"email": "nina@other.test", "password": "lemon-tree-1"})

    assert r.status_code == 200


def test_a_reset_to_a_short_password_is_refused_and_the_old_one_still_works(app, org):
    lead_id = org.lead.me["user"]["id"]

    r = org.admin.patch(f"/v1/admin/users/{lead_id}", json={"password": "short", "display_name": "Renamed"})

    assert (r.status_code, r.json()["detail"]) == (422, TOO_SHORT)
    signed_in = TestClient(app).post("/v1/auth/login", json={"email": "inv@other.test", "password": PASSWORD})
    assert signed_in.status_code == 200 and signed_in.json()["user"]["name"] != "Renamed"


def test_a_password_set_before_the_policy_still_signs_in(app, org):
    """The seeded accounts' `pw-other` is 8 characters: existing passwords are never checked again."""
    r = TestClient(app).post("/v1/auth/login", json={"email": "inv@other.test", "password": PASSWORD})

    assert r.status_code == 200


def test_the_users_csv_skips_a_row_whose_password_is_refused_and_says_why(org):
    out = _users_csv(
        org,
        "email,display_name,password\n"
        "ok@other.test,Ok,lemon-tree-1\n"
        "short@other.test,Short,pw\n"
        "common@other.test,Common,Qwerty123456\n",
    )

    assert (out["created"], out["updated"]) == (1, 0)
    assert out["errors"] == [
        f"line 3: {TOO_SHORT}; the row was skipped",
        f"line 4: {TOO_COMMON}; the row was skipped",
    ]
    assert {"ok@other.test"} == _emails(org) & {"ok@other.test", "short@other.test", "common@other.test"}


def test_the_users_csv_leaves_an_existing_user_alone_when_the_new_password_is_refused(app, org):
    out = _users_csv(org, "email,display_name,password,tlp_clearance\ninv@other.test,Renamed,pw,RED\n")

    assert (out["updated"], out["errors"]) == (0, [f"line 2: {TOO_SHORT}; the row was skipped"])
    assert TestClient(app).post("/v1/auth/login", json={"email": "inv@other.test", "password": PASSWORD}).is_success
