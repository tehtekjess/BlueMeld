"""Sign-in: local accounts, OIDC (authorization code + PKCE), client credentials for services."""

from __future__ import annotations

import base64
import binascii
import hashlib
import logging
import secrets
from datetime import timedelta
from functools import lru_cache
from http import HTTPStatus
from typing import Any, Final
from urllib.parse import urlencode

import httpx
import jwt
from fastapi import APIRouter, Depends, Form, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ..api_errors import error
from ..config import Settings, get_settings
from ..db import get_db, utcnow
from . import throttle
from .audit import audit
from .me import MeOut, me_dict
from .models import OIDC_STATE_LIFETIME, ApiClient, AuthSession, OidcState, Organization, User
from .principal import SESSION_COOKIE, Principal, current_principal, load_user_principal, writable_when_archived
from .security import constant_eq, new_session_token, token_hash, verify_password

router = APIRouter(prefix="/v1", tags=["auth"])
log = logging.getLogger(__name__)

SECONDS_PER_HOUR: Final = 3600
# A client-credentials access token lasts this long.
CLIENT_TOKEN_HOURS: Final = 1
CLIENT_CREDENTIALS_GRANT: Final = "client_credentials"
# A token request whose content type mentions JSON is read as JSON; anything else as a form.
JSON_CONTENT_MARKER: Final = "json"
FORM_MEDIA_TYPE: Final = "application/x-www-form-urlencoded"
JSON_MEDIA_TYPE: Final = "application/json"
# The token request's fields, for the API description; the route reads them itself (form or JSON).
# The credentials may come in an HTTP Basic header instead.
TOKEN_REQUEST: Final = {
    "type": "object",
    "properties": {
        "grant_type": {"type": "string", "enum": [CLIENT_CREDENTIALS_GRANT]},
        "client_id": {"type": "string"},
        "client_secret": {"type": "string"},
    },
    "required": ["grant_type"],
}
BASIC_PREFIX: Final = "basic "
OIDC_TIMEOUT_SECONDS: Final = 10
OIDC_CALLBACK_PATH: Final = "/v1/auth/oidc/callback"
OIDC_SIGNING_ALGORITHMS: Final = ["RS256", "ES256", "PS256"]
# The discovery document's endpoints a sign-in uses, and the claims an ID token must carry.
OIDC_ENDPOINTS: Final = ("authorization_endpoint", "token_endpoint", "jwks_uri")
OIDC_REQUIRED_CLAIMS: Final = ["sub"]
OIDC_UNVERIFIED: Final = "The identity provider's answer could not be verified; start again"
OIDC_PROVIDER_FAILED: Final = "The identity provider is not answering properly; try again later"
# OAuth 2.0 token endpoint errors (RFC 6749, 5.2).
INVALID_REQUEST: Final = {"error": "invalid_request"}
INVALID_CLIENT: Final = {"error": "invalid_client"}
# The browser that starts an SSO sign-in keeps its state in this cookie, and only that browser
# may finish it (no login CSRF). It is sent only to the SSO routes.
OIDC_STATE_COOKIE: Final = "bluemeld_oidc_state"
OIDC_COOKIE_PATH: Final = "/v1/auth/oidc"
HTTPS: Final = "https"
# Session kinds: a browser's cookie, or a service account's bearer token.
BROWSER_SESSION: Final = "browser"
TOKEN_SESSION: Final = "token"
# Every refused local sign-in gets this one answer, whatever was wrong.
WRONG_SIGN_IN: Final = "The email or password is wrong"
# What the sign-in throttle counts failures under (core/throttle.py): the account (its email) and
# the address it came from; for client credentials, the client id and the address. The two routes
# count addresses apart, so an integration with a stale secret can't lock out the people who share
# its address.
ACCOUNT_KEY: Final = "account:"
ADDRESS_KEY: Final = "address:"
CLIENT_KEY: Final = "client:"
CLIENT_ADDRESS_KEY: Final = "client-address:"
SIGN_IN_THROTTLED: Final = "Too many failed sign-ins; try again in {wait}"
TOKEN_THROTTLED: Final = "Too many failed attempts with these credentials; try again in {wait}"


def _new_session(
    db: Session, user: User | None = None, client: ApiClient | None = None, hours: float | None = None
) -> tuple[str, AuthSession]:
    session_token = new_session_token()
    sess = AuthSession(
        id=token_hash(session_token),
        user_id=user.id if user else None,
        api_client_id=client.id if client else None,
        kind=BROWSER_SESSION if user else TOKEN_SESSION,
        csrf_token=secrets.token_urlsafe(24),
        expires_at=utcnow() + timedelta(hours=hours or get_settings().session_hours),
    )
    db.add(sess)
    return session_token, sess


def _secure_cookies(request: Request) -> bool:
    """Cookies are Secure when the deployment says so, and always when the request came over HTTPS."""
    return get_settings().cookie_secure or request.url.scheme == HTTPS


def _set_cookie(resp: Response, session_token: str, request: Request) -> None:
    s = get_settings()
    resp.set_cookie(
        SESSION_COOKIE,
        session_token,
        httponly=True,
        samesite="lax",
        secure=_secure_cookies(request),
        max_age=s.session_hours * SECONDS_PER_HOUR,
        path="/",
    )


class TokenOut(TypedDict):
    """An OAuth 2.0 client-credentials token response."""

    access_token: str
    token_type: str
    expires_in: int
    scope: str


def oidc_configured() -> bool:
    """SSO sign-in is possible: the server has an OIDC issuer and client (BLUEMELD_OIDC_*)."""
    s = get_settings()
    return bool(s.oidc_issuer and s.oidc_client_id)


@router.get("/auth/config")
def auth_config(db: Session = Depends(get_db)) -> dict[str, bool]:
    """Which sign-in methods the login page offers, whether it must ask for an organization, and
    whether it lists the demo accounts (in demo mode, which creates them at every start)."""
    orgs = db.scalar(select(func.count()).select_from(Organization)) or 0
    return {"oidc": oidc_configured(), "local": True, "multi_org": orgs > 1, "demo": get_settings().demo_mode}


class LoginIn(BaseModel):
    """A local sign-in; `org` (a slug) picks the organization when the email exists in several."""

    email: str
    password: str
    org: str | None = None


@router.post("/auth/login", responses=throttle.THROTTLED_RESPONSE)
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)) -> MeOut:
    """Sign in with a local account. Sets the session cookie and returns the caller, including
    the CSRF token to send back on every request that changes something.

    Every refusal is the same 401, so it never tells whether the email has an account or the
    password was right. After too many failures for the email or from the address, attempts get
    429 (`Retry-After` in seconds) without any password being checked."""
    account = ACCOUNT_KEY + body.email.strip().lower()
    attempt = throttle.begin(request, [account, *throttle.address_key(ADDRESS_KEY, request)], SIGN_IN_THROTTLED)
    user = _password_user(db, body)
    if user is None:
        raise HTTPException(HTTPStatus.UNAUTHORIZED, WRONG_SIGN_IN)
    throttle.succeeded(request, attempt, forget=[account])
    session_token, sess = _new_session(db, user=user)
    user.last_login_at = utcnow()
    p = load_user_principal(db, user, sess)
    audit(db, p, "auth.login", target_type="user", target_id=user.id, method="local")
    db.commit()
    _set_cookie(response, session_token, request)
    return me_dict(db, p)


def _password_user(db: Session, body: LoginIn) -> User | None:
    """The active user these credentials sign in: an account with the email (in the organization
    the slug names, or else in any organization) whose password matches, in an organization that
    allows local accounts. A password is checked even when no account has the email, so the time
    taken doesn't tell which emails have accounts."""
    q = select(User).where(func.lower(User.email) == body.email.strip().lower(), User.active.is_(True))
    if body.org:
        org = db.scalar(select(Organization).where(Organization.slug == body.org.strip()))
        if not org:
            return None
        q = q.where(User.org_id == org.id)
    users = db.scalars(q).all()
    if not users:
        verify_password(body.password, None)  # as long as a real check
        return None
    return next((u for u in users if verify_password(body.password, u.password_hash) and _local(db, u)), None)


def _local(db: Session, user: User) -> bool:
    """Whether the user's organization allows password sign-in (`local_accounts`)."""
    org = db.get(Organization, user.org_id)
    return org is not None and org.local_accounts


@router.post("/auth/logout")
@writable_when_archived
def logout(
    response: Response, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """End the caller's session and clear the cookie."""
    if p.session_id:
        sess = db.get(AuthSession, p.session_id)
        if sess:
            db.delete(sess)
    audit(db, p, "auth.logout", target_type="user", target_id=p.id)
    db.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True}


# ---- client credentials -------------------------------------------------------------------


async def _token_request(request: Request) -> dict[str, Any]:
    """The token request's fields (JSON or form), with HTTP Basic credentials filled in."""
    ctype = request.headers.get("content-type", "")
    data = await _json_fields(request) if JSON_CONTENT_MARKER in ctype else dict(await request.form())
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith(BASIC_PREFIX):
        cid, secret = _basic_credentials(auth[len(BASIC_PREFIX) :])
        data.setdefault("client_id", cid)
        data.setdefault("client_secret", secret)
    return data


async def _json_fields(request: Request) -> dict[str, Any]:
    """A JSON token request's fields; 400 `invalid_request` unless the body is a JSON object."""
    try:
        data = await request.json()  # untyped JSON
    except ValueError as exc:  # not JSON, or not UTF-8
        raise HTTPException(HTTPStatus.BAD_REQUEST, INVALID_REQUEST) from exc
    if not isinstance(data, dict):
        raise HTTPException(HTTPStatus.BAD_REQUEST, INVALID_REQUEST)
    return data


def _basic_credentials(encoded: str) -> tuple[str, str]:
    """The client id and secret an HTTP Basic header carries; 401 `invalid_client` when they don't decode."""
    try:
        decoded = base64.b64decode(encoded).decode()
    except (binascii.Error, UnicodeDecodeError) as exc:
        raise HTTPException(HTTPStatus.UNAUTHORIZED, INVALID_CLIENT) from exc
    cid, _, secret = decoded.partition(":")
    return cid, secret


@router.post(
    "/oauth/token",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {FORM_MEDIA_TYPE: {"schema": TOKEN_REQUEST}, JSON_MEDIA_TYPE: {"schema": TOKEN_REQUEST}},
        }
    },
    responses={
        HTTPStatus.BAD_REQUEST.value: error("Not a client-credentials request (RFC 6749, 5.2)"),
        **throttle.THROTTLED_RESPONSE,
    },
)
async def token(request: Request, db: Session = Depends(get_db)) -> TokenOut:
    """OAuth 2.0 client credentials: a service account trades its id and secret (form, JSON, or
    HTTP Basic) for a bearer token that lasts an hour. Failures are throttled as sign-ins are, per
    client id and per address (429 with `Retry-After`).

    The body is read here; checking the secret (a deliberately slow hash) and the database work run
    on the thread pool, off the event loop, so other requests and live streams carry on meanwhile."""
    data = await _token_request(request)
    return await run_in_threadpool(_issue_token, db, data, request)


def _issue_token(db: Session, data: dict[str, Any], request: Request) -> TokenOut:
    """The token for a client-credentials request's fields; 400 or 401 when they don't earn one,
    429 when its client id or its address has failed too often lately."""
    if data.get("grant_type") != CLIENT_CREDENTIALS_GRANT:
        raise HTTPException(400, {"error": "unsupported_grant_type"})
    client_key = CLIENT_KEY + str(data.get("client_id", ""))
    attempt = throttle.begin(request, [client_key, *throttle.address_key(CLIENT_ADDRESS_KEY, request)], TOKEN_THROTTLED)
    client = db.get(ApiClient, str(data.get("client_id", "")))
    # Checked even for an unknown client, so the time doesn't reveal which client ids exist.
    secret_ok = verify_password(str(data.get("client_secret", "")), client.secret_hash if client else None)
    if not client or not client.active or not secret_ok:
        raise HTTPException(401, INVALID_CLIENT)
    throttle.succeeded(request, attempt, forget=[client_key])
    access_token, _ = _new_session(db, client=client, hours=CLIENT_TOKEN_HOURS)
    db.commit()
    return {
        "access_token": access_token,
        "token_type": "Bearer",  # nosec B105  # the OAuth token type (RFC 6749), not a secret
        "expires_in": CLIENT_TOKEN_HOURS * SECONDS_PER_HOUR,
        "scope": " ".join(client.scopes),
    }


# ---- OIDC ---------------------------------------------------------------------------------


@lru_cache
def _discovery(issuer: str) -> dict[str, Any]:
    """The identity provider's discovery document (JSON), fetched once per issuer.

    Raises:
        httpx.HTTPError: The provider could not be reached, or answered with an error.
        ValueError: The answer is not a discovery document naming the endpoints a sign-in uses.
    """
    r = httpx.get(issuer.rstrip("/") + "/.well-known/openid-configuration", timeout=OIDC_TIMEOUT_SECONDS)
    r.raise_for_status()
    document = r.json()  # untyped JSON
    if not isinstance(document, dict) or not all(isinstance(document.get(k), str) for k in OIDC_ENDPOINTS):
        raise ValueError("the discovery document does not name the sign-in endpoints")
    return document


def _provider_failed(step: str, reason: object) -> HTTPException:
    """The 502 for an identity provider that can't be reached or answers nonsense; logs why."""
    log.warning("OIDC %s failed: %s", step, reason)
    return HTTPException(HTTPStatus.BAD_GATEWAY, OIDC_PROVIDER_FAILED)


def _oidc_config() -> dict[str, Any]:
    s = get_settings()
    if not (s.oidc_issuer and s.oidc_client_id):
        raise HTTPException(404, "Single sign-on (OIDC) is not set up on this server")
    try:
        return _discovery(s.oidc_issuer)
    except (httpx.HTTPError, ValueError) as exc:
        raise _provider_failed("discovery", exc) from exc


def _redirect_uri(s: Settings) -> str:
    return s.base_url.rstrip("/") + OIDC_CALLBACK_PATH


@router.get(
    "/auth/oidc/start",
    response_class=RedirectResponse,
    status_code=HTTPStatus.TEMPORARY_REDIRECT,
    responses={HTTPStatus.BAD_GATEWAY.value: error(OIDC_PROVIDER_FAILED)},
)
def oidc_start(request: Request, db: Session = Depends(get_db)) -> RedirectResponse:
    """Start an SSO sign-in: redirect to the identity provider (authorization code with PKCE),
    and give this browser the state, which the callback must find again."""
    s = get_settings()
    conf = _oidc_config()
    state, nonce, verifier = secrets.token_urlsafe(24), secrets.token_urlsafe(24), secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    db.add(OidcState(state=state, nonce=nonce, code_verifier=verifier))
    db.commit()
    params = {
        "response_type": "code",
        "client_id": s.oidc_client_id,
        "redirect_uri": _redirect_uri(s),
        "scope": s.oidc_scopes,
        "state": state,
        "nonce": nonce,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    resp = RedirectResponse(conf["authorization_endpoint"] + "?" + urlencode(params))
    resp.set_cookie(
        OIDC_STATE_COOKIE,
        state,
        max_age=int(OIDC_STATE_LIFETIME.total_seconds()),
        httponly=True,
        samesite="lax",  # sent on the provider's redirect back, a top-level GET
        secure=_secure_cookies(request),
        path=OIDC_COOKIE_PATH,
    )
    return resp


def _id_token(conf: dict[str, Any], s: Settings, code: str, st: OidcState) -> str:
    """Trade the authorization code for the provider's ID token.

    Raises:
        HTTPException: 401 when the provider refuses the code; 502 when it can't be reached or
            answers without an ID token.
    """
    try:
        r = httpx.post(
            conf["token_endpoint"],
            data={
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": _redirect_uri(s),
                "client_id": s.oidc_client_id,
                "client_secret": s.oidc_client_secret or "",
                "code_verifier": st.code_verifier,
            },
            timeout=OIDC_TIMEOUT_SECONDS,
        )
    except httpx.HTTPError as exc:
        raise _provider_failed("token request", exc) from exc
    if r.status_code != HTTPStatus.OK:
        raise HTTPException(401, "The identity provider refused the sign-in")
    try:
        body = r.json()  # untyped JSON
    except ValueError as exc:
        raise _provider_failed("token request", exc) from exc
    id_token = body.get("id_token") if isinstance(body, dict) else None
    if not isinstance(id_token, str) or not id_token:
        raise _provider_failed("token request", "the answer has no ID token")
    return id_token


def _claims(conf: dict[str, Any], s: Settings, id_token: str, nonce: str) -> dict[str, Any]:
    """The ID token's claims, after checking its signature, audience, issuer, expiry and nonce.

    Raises:
        HTTPException: 401 when the token fails a check; 502 when the provider's signing keys
            can't be fetched.
    """
    try:
        key = jwt.PyJWKClient(conf["jwks_uri"]).get_signing_key_from_jwt(id_token)
        claims: dict[str, Any] = jwt.decode(
            id_token,
            key.key,
            algorithms=OIDC_SIGNING_ALGORITHMS,
            audience=s.oidc_client_id,
            issuer=conf.get("issuer", s.oidc_issuer),
            options={"require": OIDC_REQUIRED_CLAIMS},
        )
    except (jwt.PyJWKClientConnectionError, ValueError) as exc:  # the keys' endpoint: unreachable, or not JSON
        raise _provider_failed("signing keys", exc) from exc
    except jwt.PyJWTError as exc:
        log.warning("OIDC sign-in refused: the ID token failed verification (%s)", exc)
        raise HTTPException(HTTPStatus.UNAUTHORIZED, OIDC_UNVERIFIED) from exc
    if claims.get("nonce") != nonce:
        raise HTTPException(401, OIDC_UNVERIFIED)
    return claims


def _provisioned_user(db: Session, s: Settings, claims: dict[str, Any]) -> User:
    """The active BlueMeld user the claims name, by subject or else by email (which links the
    subject). An email the provider says is unverified (`email_verified: false`) never links: anyone
    able to register that address at the provider would take the account over."""
    org = (
        db.scalar(select(Organization).where(Organization.slug == s.oidc_org_slug))
        if s.oidc_org_slug
        else db.scalar(select(Organization).order_by(Organization.created_at, Organization.id))  # the first one made
    )
    if not org:
        raise HTTPException(403, "No organization is set up for this sign-in; ask an administrator")
    user = db.scalar(select(User).where(User.org_id == org.id, User.idp_subject == claims["sub"]))
    email = claims.get("email")
    if user is None and isinstance(email, str) and email and claims.get("email_verified") is not False:
        user = db.scalar(select(User).where(User.org_id == org.id, func.lower(User.email) == email.lower()))
        if user is not None:
            user.idp_subject = claims["sub"]
    if user is None or not user.active:
        raise HTTPException(403, "Your account has not been provisioned in BlueMeld; ask an administrator")
    return user


@router.get(
    "/auth/oidc/callback",
    response_class=RedirectResponse,
    status_code=HTTPStatus.TEMPORARY_REDIRECT,
    responses={
        HTTPStatus.BAD_REQUEST.value: error("The sign-in expired"),
        HTTPStatus.BAD_GATEWAY.value: error(OIDC_PROVIDER_FAILED),
    },
)
def oidc_callback(code: str, state: str, request: Request, db: Session = Depends(get_db)) -> RedirectResponse:
    """Finish an SSO sign-in: verify the provider's answer, set the session cookie, go home.
    Only the browser that started the sign-in can finish it."""
    s = get_settings()
    conf = _oidc_config()
    st = db.get(OidcState, state)
    started_here = constant_eq(request.cookies.get(OIDC_STATE_COOKIE, ""), state)
    if not st or (utcnow() - st.created_at) > OIDC_STATE_LIFETIME or not started_here:
        raise HTTPException(400, "The sign-in expired; start again")
    db.delete(st)
    claims = _claims(conf, s, _id_token(conf, s, code, st), st.nonce)
    user = _provisioned_user(db, s, claims)
    session_token, sess = _new_session(db, user=user)
    user.last_login_at = utcnow()
    audit(db, load_user_principal(db, user, sess), "auth.login", target_type="user", target_id=user.id, method="oidc")
    db.commit()
    resp = RedirectResponse("/")
    _set_cookie(resp, session_token, request)
    resp.delete_cookie(OIDC_STATE_COOKIE, path=OIDC_COOKIE_PATH)
    return resp


__all__ = ["router", "Form"]
