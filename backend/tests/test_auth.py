"""Sign-in (SPEC 1.1): local accounts, the session cookie and its CSRF token, signing out, and
client credentials for service accounts. OIDC is in test_auth_oidc.py."""

from __future__ import annotations

import base64
from datetime import timedelta
from typing import Any, Final

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from bluemeld.config import get_settings
from bluemeld.core import principal
from bluemeld.core.models import AuthSession
from bluemeld.core.security import token_hash
from bluemeld.db import utcnow

from conftest import UserClient
from small_org import PASSWORD, SmallOrg, another_org

ISSUER: Final = "https://idp.example"
CLIENT_ID: Final = "bluemeld"
WRONG: Final = "The email or password is wrong"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _sign_in(app, email: str, password: str = PASSWORD, org_slug: str | None = None) -> Any:
    return TestClient(app).post("/v1/auth/login", json={"email": email, "password": password, "org": org_slug})


# ---- local accounts -----------------------------------------------------------------------


def test_signing_in_sets_an_http_only_session_cookie_and_returns_the_caller(app, org):
    c = TestClient(app)

    r = c.post("/v1/auth/login", json={"email": "inv@other.test", "password": PASSWORD})

    assert r.status_code == 200
    assert r.json()["user"]["email"] == "inv@other.test" and r.json()["org"]["slug"] == "other"
    assert r.json()["csrf_token"] and r.json()["workspaces"][0]["roles"] == ["lead"]
    cookie = r.headers["set-cookie"]
    assert cookie.startswith(f"{principal.SESSION_COOKIE}=") and "HttpOnly" in cookie and "SameSite=lax" in cookie
    assert c.get("/v1/me").json()["user"]["email"] == "inv@other.test"


def test_signing_in_is_audited_as_a_local_sign_in(org):
    admin = org.admin

    org.lead.get("/v1/me")

    entries = admin.ok("get", "/v1/admin/audit?action=auth.login")

    assert entries[0]["actor_name"] == "Other Investigator" and entries[0]["detail"] == {"method": "local"}


def test_the_email_is_matched_ignoring_case_and_surrounding_spaces(app, org):
    assert _sign_in(app, "  INV@Other.Test ").status_code == 200


@pytest.mark.parametrize(
    ("email", "password", "org_slug"),
    [
        ("inv@other.test", "pw-wrong", None),
        ("nobody@other.test", PASSWORD, None),
        ("inv@other.test", PASSWORD, "no-such-org"),
        ("inv@other.test", "", None),
    ],
    ids=["wrong password", "unknown user", "unknown organization", "empty password"],
)
def test_a_failed_sign_in_says_only_wrong_email_or_password(app, org, email, password, org_slug):
    r = _sign_in(app, email, password, org_slug)

    assert r.status_code == 401 and r.json()["detail"] == WRONG
    assert "set-cookie" not in r.headers


def test_a_deactivated_user_cannot_sign_in(app, org):
    lead = next(u for u in org.admin.ok("get", "/v1/admin/users") if u["email"] == "inv@other.test")
    org.admin.ok("patch", f"/v1/admin/users/{lead['id']}", json={"active": False})

    r = _sign_in(app, "inv@other.test")

    assert r.status_code == 401 and r.json()["detail"] == WRONG


def test_a_deactivated_users_open_session_is_treated_as_signed_out(org):
    lead = org.lead
    lead_id = lead.me["user"]["id"]

    org.admin.ok("patch", f"/v1/admin/users/{lead_id}", json={"active": False})

    assert lead.get("/v1/me").status_code == 401


def test_the_organization_picks_the_account_when_an_email_is_in_two(app, db, org):
    another_org(db, "third", "inv@other.test", "pw-third")

    picked = _sign_in(app, "inv@other.test", "pw-third", "third")
    wrong_org = _sign_in(app, "inv@other.test", PASSWORD, "third")
    by_password = _sign_in(app, "inv@other.test", PASSWORD)

    assert picked.status_code == 200 and picked.json()["org"]["slug"] == "third"
    assert wrong_org.status_code == 401
    assert by_password.status_code == 200 and by_password.json()["org"]["slug"] == "other"


@pytest.mark.parametrize("password", [PASSWORD, "pw-wrong"], ids=["right password", "wrong password"])
def test_an_organization_that_requires_sso_refuses_any_password_alike(app, org, monkeypatch, password):
    """A right password gets the same 401 as a wrong one, so the answer never confirms a password."""
    monkeypatch.setattr(get_settings(), "oidc_issuer", ISSUER)
    monkeypatch.setattr(get_settings(), "oidc_client_id", CLIENT_ID)
    org.admin.ok("put", "/v1/admin/organization", json={"local_accounts": False})

    r = _sign_in(app, "inv@other.test", password)

    assert r.status_code == 401 and r.json()["detail"] == WRONG
    assert "set-cookie" not in r.headers


def test_an_email_in_an_sso_organization_and_a_password_one_signs_in_to_the_password_one(app, db, org, monkeypatch):
    monkeypatch.setattr(get_settings(), "oidc_issuer", ISSUER)
    monkeypatch.setattr(get_settings(), "oidc_client_id", CLIENT_ID)
    another_org(db, "third", "inv@other.test", PASSWORD)
    org.admin.ok("put", "/v1/admin/organization", json={"local_accounts": False})

    r = _sign_in(app, "inv@other.test")

    assert r.status_code == 200 and r.json()["org"]["slug"] == "third"


@pytest.mark.parametrize(
    ("email", "apps"),
    [
        ("root@other.test", ["admin"]),
        ("inv@other.test", ["investigator"]),
        ("intel@other.test", ["intel"]),
        ("mgmt@other.test", ["management", "gold"]),
    ],
)
def test_me_lists_the_apps_each_role_may_open(app, org, email, apps):
    me = UserClient(app, email, PASSWORD).get("/v1/me").json()

    assert me["apps"] == apps


def test_an_executor_without_the_gold_role_opens_the_gold_app(org):
    netops = org.person("net@other.test", [], executor_groups=["netops"])

    me = netops.get("/v1/me").json()

    assert me["apps"] == ["gold"] and me["executor_groups"] == ["netops"]


def test_a_gold_member_without_groups_works_the_gold_group(org):
    gold = org.person("gold@other.test", [{"role": "gold"}])

    me = gold.get("/v1/me").json()

    assert me["apps"] == ["gold"] and me["executor_groups"] == ["gold"]


def test_me_without_a_session_is_not_signed_in(app):
    r = TestClient(app).get("/v1/me")

    assert r.status_code == 401 and r.json()["detail"] == "You are not signed in"


def test_the_login_page_does_not_ask_for_an_organization_when_there_is_one(app, org):
    config = TestClient(app).get("/v1/auth/config").json()

    assert config == {"oidc": False, "local": True, "multi_org": False, "demo": False, "setup": False}


def test_the_login_page_lists_the_demo_accounts_in_demo_mode(app, demo, monkeypatch):
    monkeypatch.setattr(get_settings(), "demo_mode", True)

    config = TestClient(app).get("/v1/auth/config").json()

    assert config["demo"] is True


def test_the_login_page_lists_no_demo_accounts_out_of_demo_mode(app, demo):
    """The demo organization alone (seeded by an earlier start, or with `bluemeld seed-demo`) doesn't
    put its accounts on the page: only demo mode does."""
    config = TestClient(app).get("/v1/auth/config").json()

    assert config["demo"] is False


def test_the_login_page_asks_for_an_organization_when_there_are_several(app, db, org):
    another_org(db, "third", "admin@third.test", "pw-third")

    config = TestClient(app).get("/v1/auth/config").json()

    assert config["multi_org"] is True


# ---- the CSRF token and signing out -------------------------------------------------------


@pytest.mark.parametrize("sent", [None, "not-the-token"], ids=["missing", "wrong"])
def test_a_cookie_request_that_changes_something_needs_the_csrf_token(org, sent):
    lead = org.lead
    headers = {"x-csrf-token": sent} if sent else {}

    r = lead.http.post("/v1/auth/logout", headers=headers)

    assert (
        r.status_code == 403
        and r.json()["detail"] == "The request's CSRF token is missing or out of date; reload the page and try again"
    )
    assert lead.get("/v1/me").status_code == 200  # still signed in


def test_signing_out_ends_the_session_and_clears_the_cookie(app, org):
    lead = org.lead
    session = lead.http.cookies[principal.SESSION_COOKIE]

    r = lead.post("/v1/auth/logout")

    assert r.status_code == 200 and r.json() == {"ok": True}
    assert f'{principal.SESSION_COOKIE}=""' in r.headers["set-cookie"] and "Max-Age=0" in r.headers["set-cookie"]
    replay = TestClient(app, cookies={principal.SESSION_COOKIE: session})
    assert replay.get("/v1/me").status_code == 401
    assert org.admin.ok("get", "/v1/admin/audit?action=auth.logout")[0]["actor_name"] == "Other Investigator"


def test_signing_out_without_a_session_is_not_signed_in(app):
    assert TestClient(app).post("/v1/auth/logout").status_code == 401


@pytest.mark.parametrize(
    ("elapsed", "signed_in"),
    [(timedelta(hours=11, minutes=59), True), (timedelta(hours=12, minutes=1), False)],
    ids=["just inside 12 hours", "just past 12 hours"],
)
def test_a_browser_session_lasts_the_configured_hours(org, monkeypatch, elapsed, signed_in):
    lead = org.lead
    later = utcnow() + elapsed
    monkeypatch.setattr(principal, "utcnow", lambda: later)

    r = lead.get("/v1/me")

    assert (r.status_code == 200) is signed_in


@pytest.mark.parametrize(
    ("later", "recorded"),
    [(timedelta(minutes=4, seconds=59), False), (timedelta(minutes=5, seconds=1), True)],
    ids=["within five minutes", "after five minutes"],
)
def test_a_session_records_activity_at_most_every_five_minutes(org, db, monkeypatch, later, recorded):
    lead = org.lead
    session = token_hash(lead.http.cookies[principal.SESSION_COOKIE])
    first = db.scalar(select(AuthSession.last_seen_at).where(AuthSession.id == session))
    monkeypatch.setattr(principal, "utcnow", lambda: first + later)

    lead.get("/v1/me")

    db.expire_all()
    assert (db.scalar(select(AuthSession.last_seen_at).where(AuthSession.id == session)) == first + later) is recorded


# ---- client credentials -------------------------------------------------------------------


def _form(client: Any, **override: str) -> dict[str, str]:
    return {
        "grant_type": "client_credentials",
        "client_id": client["client_id"],
        "client_secret": client["client_secret"],
        **override,
    }


def test_client_credentials_buy_an_hour_long_bearer_token_with_the_scopes(org):
    client = org.api_client(["feed:read", "reports:read"])

    r = org.anon.post("/v1/oauth/token", data=_form(client))

    assert r.status_code == 200
    body = r.json()
    assert body["token_type"] == "Bearer" and body["expires_in"] == 3600
    assert body["scope"] == "feed:read reports:read"
    feed = org.anon.get("/v1/events", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert feed.status_code == 200


def test_client_credentials_may_come_as_json(org):
    client = org.api_client(["feed:read"])

    r = org.anon.post("/v1/oauth/token", json=_form(client))

    assert r.status_code == 200 and r.json()["scope"] == "feed:read"


def test_client_credentials_may_come_as_http_basic(org):
    client = org.api_client(["feed:read"])
    basic = base64.b64encode(f"{client['client_id']}:{client['client_secret']}".encode()).decode()

    r = org.anon.post(
        "/v1/oauth/token", data={"grant_type": "client_credentials"}, headers={"Authorization": f"Basic {basic}"}
    )

    assert r.status_code == 200 and r.json()["access_token"]


@pytest.mark.parametrize(
    ("override", "status", "error"),
    [
        ({"grant_type": "password"}, 400, "unsupported_grant_type"),
        ({"grant_type": ""}, 400, "unsupported_grant_type"),
        ({"client_secret": "not-the-secret"}, 401, "invalid_client"),
        ({"client_secret": ""}, 401, "invalid_client"),
        ({"client_id": "cli_unknown"}, 401, "invalid_client"),
    ],
    ids=["password grant", "no grant", "wrong secret", "no secret", "unknown client"],
)
def test_a_bad_token_request_is_refused(org, override, status, error):
    client = org.api_client(["feed:read"])

    r = org.anon.post("/v1/oauth/token", data=_form(client, **override))

    assert r.status_code == status and r.json()["detail"] == {"error": error}


@pytest.mark.regression
@pytest.mark.parametrize(
    "body",
    [b"{not json", b"[1, 2]", b'"client_credentials"', b"\xff"],
    ids=["not JSON", "a list", "a string", "not UTF-8"],
)
def test_a_json_token_request_that_is_not_an_object_is_an_invalid_request(org, body):
    """Regression for KD-11 (the class): a JSON body that wasn't an object answered 500, or 422
    with a JSON parser's message."""
    r = org.anon.post("/v1/oauth/token", content=body, headers={"content-type": "application/json"})

    assert r.status_code == 400 and r.json()["detail"] == {"error": "invalid_request"}


@pytest.mark.regression
@pytest.mark.parametrize(
    "credentials", ["abc", base64.b64encode(b"\xff\xfe:secret").decode()], ids=["bad padding", "not UTF-8"]
)
def test_http_basic_credentials_that_do_not_decode_are_an_invalid_client(org, credentials):
    """Regression for KD-11 (the class): a Basic header that didn't decode answered 422 with a
    decoder's message."""
    r = org.anon.post(
        "/v1/oauth/token", data={"grant_type": "client_credentials"}, headers={"Authorization": f"Basic {credentials}"}
    )

    assert r.status_code == 401 and r.json()["detail"] == {"error": "invalid_client"}


def test_a_deactivated_client_gets_no_token_and_its_tokens_stop_working(org):
    client = org.api_client(["feed:read"])
    headers = org.bearer(client)

    org.admin.ok("patch", f"/v1/admin/api-clients/{client['client_id']}", json={"active": False})

    assert org.anon.post("/v1/oauth/token", data=_form(client)).status_code == 401
    assert org.anon.get("/v1/events", headers=headers).status_code == 401


def test_a_bearer_token_needs_no_csrf_token_and_signing_out_revokes_it(org):
    headers = org.bearer(org.api_client(["feed:read"]))

    r = org.anon.post("/v1/auth/logout", headers=headers)

    assert r.status_code == 200
    assert org.anon.get("/v1/events", headers=headers).status_code == 401


@pytest.mark.parametrize(
    ("elapsed", "status"),
    [(timedelta(minutes=59), 200), (timedelta(minutes=61), 401)],
    ids=["just inside the hour", "just past the hour"],
)
def test_a_client_token_lasts_one_hour(org, monkeypatch, elapsed, status):
    headers = org.bearer(org.api_client(["feed:read"]))
    later = utcnow() + elapsed
    monkeypatch.setattr(principal, "utcnow", lambda: later)

    assert org.anon.get("/v1/events", headers=headers).status_code == status
