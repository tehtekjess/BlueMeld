"""SSO sign-in with OIDC (SPEC 1.1): the authorization code flow with PKCE, the state and nonce
checks, and provisioning, with the identity provider faked at the network boundary."""

from __future__ import annotations

import base64
import hashlib
from collections.abc import Iterator
from datetime import timedelta
from typing import Any, Final
from urllib.parse import parse_qsl, urlsplit

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from jwt.algorithms import RSAAlgorithm

from bluemeld.config import get_settings
from bluemeld.core import router_auth
from bluemeld.db import utcnow

from small_org import SmallOrg, another_org

ISSUER: Final = "https://idp.example"
CLIENT_ID: Final = "bluemeld"
KID: Final = "idp-key-1"
SIGNING_KEY: Final = rsa.generate_private_key(public_exponent=65537, key_size=2048)
FORGED_KEY: Final = rsa.generate_private_key(public_exponent=65537, key_size=2048)
NOT_PROVISIONED: Final = "Your account has not been provisioned in BlueMeld; ask an administrator"
UNVERIFIED: Final = "The identity provider's answer could not be verified; start again"
PROVIDER_FAILED: Final = "The identity provider is not answering properly; try again later"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


DISCOVERY: Final = {
    "issuer": ISSUER,
    "authorization_endpoint": f"{ISSUER}/authorize",
    "token_endpoint": f"{ISSUER}/token",
    "jwks_uri": f"{ISSUER}/jwks",
}


def _jwks() -> dict[str, Any]:
    """The provider's published signing key."""
    jwk = RSAAlgorithm.to_jwk(SIGNING_KEY.public_key(), as_dict=True)
    return {"keys": [{**jwk, "kid": KID, "use": "sig", "alg": "RS256"}]}


def _s256(verifier: str) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()


class FakeIdP:
    """The identity provider at the network boundary: its discovery document, its token
    endpoint (which checks the PKCE verifier), and its signing keys."""

    def __init__(self) -> None:
        self.grants: dict[str, dict[str, Any]] = {}
        self.token_requests: list[dict[str, Any]] = []
        self.discovery_fetches = 0
        self.refuse = False
        self.key: rsa.RSAPrivateKey = SIGNING_KEY

    def get(self, url: str, **_: Any) -> httpx.Response:
        """The discovery document."""
        assert url == f"{ISSUER}/.well-known/openid-configuration"
        self.discovery_fetches += 1
        return httpx.Response(200, json=DISCOVERY, request=httpx.Request("GET", url))

    def post(self, url: str, *, data: dict[str, Any], **_: Any) -> httpx.Response:
        self.token_requests.append(data)
        grant = self.grants.get(data["code"])
        if self.refuse or not grant or _s256(data["code_verifier"]) != grant["challenge"]:
            return httpx.Response(400, json={"error": "invalid_grant"}, request=httpx.Request("POST", url))
        token = jwt.encode(grant["claims"], self.key, algorithm="RS256", headers={"kid": KID})
        return httpx.Response(200, json={"id_token": token}, request=httpx.Request("POST", url))

    def authorize(self, location: str, **claims: Any) -> tuple[str, str]:
        """The person signs in at the provider: the code and state it sends back to BlueMeld."""
        q = dict(parse_qsl(urlsplit(location).query))
        now = int(utcnow().timestamp())
        code = f"code-{len(self.grants) + 1}"
        self.grants[code] = {
            "challenge": q["code_challenge"],
            "claims": {"iss": ISSUER, "aud": q["client_id"], "nonce": q["nonce"], "iat": now, "exp": now + 300}
            | claims,
        }
        return code, q["state"]


@pytest.fixture
def idp(monkeypatch) -> Iterator[FakeIdP]:
    fake = FakeIdP()
    for name, value in (
        ("oidc_issuer", ISSUER),
        ("oidc_client_id", CLIENT_ID),
        ("oidc_client_secret", "idp-secret"),
        ("base_url", "https://bluemeld.example/"),
    ):
        monkeypatch.setattr(get_settings(), name, value)
    monkeypatch.setattr(httpx, "get", fake.get)
    monkeypatch.setattr(httpx, "post", fake.post)
    monkeypatch.setattr(jwt.PyJWKClient, "fetch_data", lambda _self: _jwks())
    router_auth._discovery.cache_clear()  # pylint: disable=protected-access  # one provider per test
    yield fake
    router_auth._discovery.cache_clear()  # pylint: disable=protected-access


def _start(c: TestClient) -> str:
    r = c.get("/v1/auth/oidc/start", follow_redirects=False)
    assert r.status_code == 307, r.text
    return r.headers["location"]


def _sso(app, idp: FakeIdP, **claims: Any) -> tuple[TestClient, Any]:
    """Start an SSO sign-in, sign in at the provider with `claims`, and come back."""
    c = TestClient(app, raise_server_exceptions=False)
    code, state = idp.authorize(_start(c), **claims)
    return c, c.get("/v1/auth/oidc/callback", params={"code": code, "state": state}, follow_redirects=False)


def test_sso_starts_at_the_provider_with_pkce(app, org, idp):
    location = _start(TestClient(app))

    assert location.startswith(f"{ISSUER}/authorize?")
    q = dict(parse_qsl(urlsplit(location).query))
    assert q["response_type"] == "code" and q["client_id"] == CLIENT_ID and q["scope"] == "openid email profile"
    assert q["redirect_uri"] == "https://bluemeld.example/v1/auth/oidc/callback"
    assert q["code_challenge_method"] == "S256" and q["state"] and q["nonce"] and q["code_challenge"]


def test_sso_signs_in_a_provisioned_user_and_goes_home(app, org, idp):
    admin = org.admin

    c, r = _sso(app, idp, sub="idp|inv", email="INV@other.test")

    assert r.status_code == 307 and r.headers["location"] == "/"
    assert c.get("/v1/me").json()["user"]["email"] == "inv@other.test"
    assert idp.discovery_fetches == 1  # fetched once, for the start and the callback
    sent = idp.token_requests[0]
    assert sent["client_secret"] == "idp-secret" and sent["grant_type"] == "authorization_code"
    assert sent["redirect_uri"] == "https://bluemeld.example/v1/auth/oidc/callback"
    assert admin.ok("get", "/v1/admin/audit?action=auth.login")[0]["detail"] == {"method": "oidc"}


def test_sso_links_the_subject_so_later_sign_ins_need_no_email(app, org, idp):
    _sso(app, idp, sub="idp|inv", email="inv@other.test")

    c, r = _sso(app, idp, sub="idp|inv")

    assert r.status_code == 307 and c.get("/v1/me").json()["user"]["email"] == "inv@other.test"


def test_sso_lands_in_the_configured_organization(app, db, org, idp, monkeypatch):
    another_org(db, "third", "inv@other.test", "pw-third")
    monkeypatch.setattr(get_settings(), "oidc_org_slug", "third")

    c, r = _sso(app, idp, sub="idp|third", email="inv@other.test")

    assert r.status_code == 307 and c.get("/v1/me").json()["org"]["slug"] == "third"


def test_sso_without_a_matching_organization_is_refused(app, org, idp, monkeypatch):
    monkeypatch.setattr(get_settings(), "oidc_org_slug", "no-such-org")

    _, r = _sso(app, idp, sub="idp|inv", email="inv@other.test")

    assert (
        r.status_code == 403
        and r.json()["detail"] == "No organization is set up for this sign-in; ask an administrator"
    )


@pytest.mark.parametrize(
    "claims",
    [{"sub": "idp|nobody", "email": "nobody@other.test"}, {"sub": "idp|nobody"}],
    ids=["unknown email", "no email"],
)
def test_sso_for_someone_not_in_bluemeld_is_refused(app, org, idp, claims):
    _, r = _sso(app, idp, **claims)

    assert r.status_code == 403 and r.json()["detail"] == NOT_PROVISIONED
    assert "set-cookie" not in r.headers


def test_sso_for_a_deactivated_user_is_refused(app, org, idp):
    lead = next(u for u in org.admin.ok("get", "/v1/admin/users") if u["email"] == "inv@other.test")
    org.admin.ok("patch", f"/v1/admin/users/{lead['id']}", json={"active": False})

    _, r = _sso(app, idp, sub="idp|inv", email="inv@other.test")

    assert r.status_code == 403 and r.json()["detail"] == NOT_PROVISIONED


def test_sso_with_another_nonce_is_refused(app, org, idp):
    _, r = _sso(app, idp, sub="idp|inv", email="inv@other.test", nonce="replayed-nonce")

    assert (
        r.status_code == 401
        and r.json()["detail"] == "The identity provider's answer could not be verified; start again"
    )


def test_sso_refused_by_the_provider_is_refused(app, org, idp):
    idp.refuse = True

    _, r = _sso(app, idp, sub="idp|inv", email="inv@other.test")

    assert r.status_code == 401 and r.json()["detail"] == "The identity provider refused the sign-in"


def test_sso_with_an_unknown_state_is_refused(app, org, idp):
    c = TestClient(app)
    code, _ = idp.authorize(_start(c), sub="idp|inv", email="inv@other.test")

    r = c.get("/v1/auth/oidc/callback", params={"code": code, "state": "forged-state"})

    assert r.status_code == 400 and r.json()["detail"] == "The sign-in expired; start again"
    assert not idp.token_requests


def test_sso_state_is_used_once(app, org, idp):
    c = TestClient(app)
    code, state = idp.authorize(_start(c), sub="idp|inv", email="inv@other.test")
    first = c.get("/v1/auth/oidc/callback", params={"code": code, "state": state}, follow_redirects=False)

    again = c.get("/v1/auth/oidc/callback", params={"code": code, "state": state}, follow_redirects=False)

    assert first.status_code == 307
    assert again.status_code == 400 and again.json()["detail"] == "The sign-in expired; start again"


@pytest.mark.parametrize(
    ("elapsed", "status"),
    [(timedelta(minutes=9, seconds=59), 307), (timedelta(minutes=10, seconds=1), 400)],
    ids=["just inside 10 minutes", "just past 10 minutes"],
)
def test_sso_must_come_back_within_ten_minutes(app, org, idp, monkeypatch, elapsed, status):
    c = TestClient(app)
    code, state = idp.authorize(_start(c), sub="idp|inv", email="inv@other.test")
    later = utcnow() + elapsed
    monkeypatch.setattr(router_auth, "utcnow", lambda: later)

    r = c.get("/v1/auth/oidc/callback", params={"code": code, "state": state}, follow_redirects=False)

    assert r.status_code == status


@pytest.mark.parametrize("route", ["/v1/auth/oidc/start", "/v1/auth/oidc/callback?code=c&state=s"])
def test_sso_routes_are_not_found_while_oidc_is_not_configured(app, org, route):
    r = TestClient(app).get(route, follow_redirects=False)

    assert r.status_code == 404 and r.json()["detail"] == "Single sign-on (OIDC) is not set up on this server"


def test_the_login_page_offers_sso_once_it_is_configured(app, org, idp):
    assert TestClient(app).get("/v1/auth/config").json()["oidc"] is True


@pytest.mark.regression
def test_sso_with_a_forged_id_token_is_refused(app, org, idp):
    """Regression for KD-11: a forged ID token made the callback answer 500 instead of 401."""
    idp.key = FORGED_KEY

    _, r = _sso(app, idp, sub="idp|inv", email="inv@other.test")

    assert r.status_code == 401 and r.json()["detail"] == UNVERIFIED
    assert "set-cookie" not in r.headers


def _expired() -> dict[str, Any]:
    now = int(utcnow().timestamp())
    return {"iat": now - 600, "exp": now - 300}


@pytest.mark.regression
@pytest.mark.parametrize(
    "claims",
    [
        {"sub": "idp|inv", **_expired()},
        {"sub": "idp|inv", "aud": "another-client"},
        {"sub": "idp|inv", "iss": "https://elsewhere.example"},
        {"email": "inv@other.test"},
        {"sub": 42, "email": "inv@other.test"},
    ],
    ids=["expired", "another audience", "another issuer", "no subject", "subject not a string"],
)
def test_sso_with_an_id_token_that_fails_a_check_is_refused(app, org, idp, claims):
    """Regression for KD-11 (the class): every failed ID token check answered 500."""
    _, r = _sso(app, idp, **claims)

    assert r.status_code == 401 and r.json()["detail"] == UNVERIFIED


@pytest.mark.regression
@pytest.mark.parametrize(
    "id_token",
    ["not-a-jwt", jwt.encode({"sub": "idp|inv"}, SIGNING_KEY, algorithm="RS256", headers={"kid": "unknown-key"})],
    ids=["not a JWT", "unknown signing key"],
)
def test_sso_with_an_id_token_bluemeld_cannot_check_is_refused(app, org, idp, monkeypatch, id_token):
    """Regression for KD-11 (the class): an ID token that isn't a JWT, or is signed with a key the
    provider doesn't publish, answered 500."""
    monkeypatch.setattr(httpx, "post", lambda url, **_: _token_response(url, json={"id_token": id_token}))

    _, r = _sso(app, idp, sub="idp|inv")

    assert r.status_code == 401 and r.json()["detail"] == UNVERIFIED


@pytest.mark.regression
def test_sso_with_an_email_claim_that_is_not_text_is_not_provisioned(app, org, idp):
    """Regression for KD-11 (the class): an `email` claim that wasn't a string answered 500."""
    _, r = _sso(app, idp, sub="idp|nobody", email=42)

    assert r.status_code == 403 and r.json()["detail"] == NOT_PROVISIONED


def _token_response(url: str, **kw: Any) -> httpx.Response:
    return httpx.Response(200, request=httpx.Request("POST", url), **kw)


def _unreachable(*_: Any, **__: Any) -> Any:
    raise httpx.ConnectError("connection refused")


@pytest.mark.regression
@pytest.mark.parametrize(
    "answer",
    [
        _unreachable,
        lambda url, **_: _token_response(url, content=b"<html>"),
        lambda url, **_: _token_response(url, json={}),
    ],
    ids=["unreachable", "not JSON", "no ID token"],
)
def test_sso_when_the_token_endpoint_fails_is_a_bad_gateway(app, org, idp, monkeypatch, answer):
    """Regression for KD-11 (the class): a token endpoint that couldn't be reached or answered
    without an ID token gave 500 (or 422 with a JSON parser's message)."""
    monkeypatch.setattr(httpx, "post", answer)

    _, r = _sso(app, idp, sub="idp|inv")

    assert r.status_code == 502 and r.json()["detail"] == PROVIDER_FAILED


@pytest.mark.regression
def test_sso_when_the_signing_keys_cannot_be_fetched_is_a_bad_gateway(app, org, idp, monkeypatch):
    """Regression for KD-11 (the class): an unreachable JWKS endpoint answered 500."""

    def unreachable(_self: Any) -> Any:
        raise jwt.PyJWKClientConnectionError("connection refused")

    monkeypatch.setattr(jwt.PyJWKClient, "fetch_data", unreachable)

    _, r = _sso(app, idp, sub="idp|inv")

    assert r.status_code == 502 and r.json()["detail"] == PROVIDER_FAILED


@pytest.mark.regression
@pytest.mark.parametrize(
    "answer",
    [
        _unreachable,
        lambda url, **_: httpx.Response(404, request=httpx.Request("GET", url)),
        lambda url, **_: httpx.Response(200, content=b"<html>", request=httpx.Request("GET", url)),
        lambda url, **_: httpx.Response(200, json={"issuer": ISSUER}, request=httpx.Request("GET", url)),
    ],
    ids=["unreachable", "not found", "not JSON", "no endpoints"],
)
@pytest.mark.parametrize("route", ["/v1/auth/oidc/start", "/v1/auth/oidc/callback?code=c&state=s"])
def test_sso_when_discovery_fails_is_a_bad_gateway(app, org, idp, monkeypatch, answer, route):
    """Regression for KD-11 (the class): a discovery document that couldn't be fetched or read
    answered 500 (or 422 with a JSON parser's message)."""
    monkeypatch.setattr(httpx, "get", answer)

    r = TestClient(app, raise_server_exceptions=False).get(route, follow_redirects=False)

    assert r.status_code == 502 and r.json()["detail"] == PROVIDER_FAILED


@pytest.mark.regression
def test_sso_coming_back_to_another_browser_is_refused(app, org, idp):
    """Regression: the state was not tied to the browser that started the sign-in, so someone
    could start a sign-in as themselves and send the link back from the provider to another
    person, whose browser then signed in to their account (login CSRF)."""
    attacker, victim = TestClient(app), TestClient(app)
    code, state = idp.authorize(_start(attacker), sub="idp|inv", email="inv@other.test")

    r = victim.get("/v1/auth/oidc/callback", params={"code": code, "state": state}, follow_redirects=False)

    assert r.status_code == 400 and r.json()["detail"] == "The sign-in expired; start again"
    assert "set-cookie" not in r.headers and not idp.token_requests


def test_sso_forgets_the_browsers_state_once_it_is_used(app, org, idp):
    c = TestClient(app)
    code, state = idp.authorize(_start(c), sub="idp|inv", email="inv@other.test")

    r = c.get("/v1/auth/oidc/callback", params={"code": code, "state": state}, follow_redirects=False)

    assert r.status_code == 307
    assert 'bluemeld_oidc_state=""' in r.headers["set-cookie"]


@pytest.mark.regression
def test_sso_never_links_an_account_by_an_email_the_provider_has_not_verified(app, org, idp):
    """Regression: a first SSO sign-in linked to the BlueMeld account with the same email even
    when the provider said the email was unverified (`email_verified: false`), so anyone who could
    register that address at the provider took over the account."""
    _, r = _sso(app, idp, sub="idp|someone-else", email="inv@other.test", email_verified=False)

    assert r.status_code == 403 and r.json()["detail"] == NOT_PROVISIONED
    _, again = _sso(app, idp, sub="idp|inv", email="inv@other.test")
    assert again.status_code == 307  # the account's own sign-in still links


def test_sso_links_by_a_verified_email(app, org, idp):
    c, r = _sso(app, idp, sub="idp|inv", email="inv@other.test", email_verified=True)

    assert r.status_code == 307 and c.get("/v1/me").json()["user"]["email"] == "inv@other.test"


@pytest.mark.regression
def test_sso_without_a_configured_organization_lands_in_the_first_one_made(app, db, org, idp):
    """Regression: without BLUEMELD_OIDC_ORG_SLUG, "the first organization" was whichever row the
    database returned first (no ORDER BY), which on PostgreSQL can change once a row is updated."""
    older = another_org(db, "older", "inv@other.test", "pw-older")
    older.created_at = utcnow() - timedelta(days=365)  # made first, though stored after the other
    db.commit()

    c, r = _sso(app, idp, sub="idp|older", email="inv@other.test")

    assert r.status_code == 307 and c.get("/v1/me").json()["org"]["slug"] == "older"
