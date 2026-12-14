"""Starting a session, and the cookie that carries it: what signing in shares, by password, SSO or a
service account's credentials (`router_auth.py`), and by the first-run setup, which signs its first
admin in (`firstrun/router.py`)."""

from __future__ import annotations

import secrets
from datetime import timedelta
from typing import Final

from fastapi import Request, Response
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import utcnow
from .models import ApiClient, AuthSession, User
from .principal import SESSION_COOKIE
from .security import new_session_token, token_hash

SECONDS_PER_HOUR: Final = 3600
HTTPS: Final = "https"
# Session kinds: a browser's cookie, or a service account's bearer token.
BROWSER_SESSION: Final = "browser"
TOKEN_SESSION: Final = "token"
CSRF_TOKEN_BYTES: Final = 24


def open_session(
    db: Session, user: User | None = None, client: ApiClient | None = None, hours: float | None = None
) -> tuple[str, AuthSession]:
    """A new session for a person (a browser's) or a service account (a bearer token's), added to
    `db`; the caller commits.

    Args:
        db: The request's session.
        user: The person signing in.
        client: The service account, when no person is.
        hours: How long it lasts; the deployment's `session_hours` by default.

    Returns:
        The session's token, to send to the caller (only its hash is stored), and the session.
    """
    session_token = new_session_token()
    sess = AuthSession(
        id=token_hash(session_token),
        user_id=user.id if user else None,
        api_client_id=client.id if client else None,
        kind=BROWSER_SESSION if user else TOKEN_SESSION,
        csrf_token=secrets.token_urlsafe(CSRF_TOKEN_BYTES),
        expires_at=utcnow() + timedelta(hours=hours or get_settings().session_hours),
    )
    db.add(sess)
    return session_token, sess


def secure_cookies(request: Request) -> bool:
    """Cookies are Secure when the deployment says so, and always when the request came over HTTPS."""
    return get_settings().cookie_secure or request.url.scheme == HTTPS


def set_session_cookie(resp: Response, session_token: str, request: Request) -> None:
    """Give the browser its session's cookie: HttpOnly, SameSite=Lax, for the session's lifetime."""
    s = get_settings()
    resp.set_cookie(
        SESSION_COOKIE,
        session_token,
        httponly=True,
        samesite="lax",
        secure=secure_cookies(request),
        max_age=s.session_hours * SECONDS_PER_HOUR,
        path="/",
    )
