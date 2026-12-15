"""The first-run setup's routes (SPEC 7, "First-run setup"), public while the server has no
organization and 404 from then on: whether the setup is open and until when, and the setup itself,
which makes the organization and its first admin and signs them in. The setup is open to whoever
asks for `SETUP_WINDOW` after each start, and refused (403) once that has passed.

Nothing is published: nobody can be listening before the first organization exists, and no webhook
can be set up yet."""

from __future__ import annotations

from typing import Final

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ..core.audit import audit
from ..core.auth_sessions import open_session, set_session_cookie
from ..core.me import MeOut, me_dict
from ..core.principal import load_user_principal
from ..core.security import MIN_PASSWORD_CHARS
from ..db import get_db, utcnow
from ..serialize import iso
from . import service
from .service import ALREADY_SET_UP, SETUP_CLOSED, Purpose, Setup
from .window import WINDOW_MINUTES, needs_setup, open_until

# Generous bounds on what may be typed, beyond what any field allows (the checks say why a value is refused).
MAX_FIELD_CHARS: Final = 400
MAX_EMAIL_CHARS: Final = 320
MAX_PASSWORD_CHARS: Final = 1000
SIGNED_IN_BY: Final = "setup"


def _not_set_up_yet(db: Session = Depends(get_db)) -> None:
    """Every setup route is gone once the server has an organization: 404, before the body is read."""
    if not needs_setup(db):
        raise HTTPException(404, ALREADY_SET_UP)


router = APIRouter(prefix="/v1", tags=["setup"], dependencies=[Depends(_not_set_up_yet)])


class SetupOut(TypedDict):
    """Whether the setup is open, and until when (null once it has closed); how long each start keeps it
    open; and the least length of the admin's password (it must not be a common one either)."""

    open: bool
    closes_at: str | None
    window_minutes: int
    password_min_chars: int


@router.get("/setup")
def setup_state(db: Session = Depends(get_db)) -> SetupOut:
    """Whether the first-run setup is open: from a start until `SETUP_WINDOW` after it (404 once
    there is an organization)."""
    closes = open_until(db)
    return {
        "open": closes is not None,
        "closes_at": iso(closes),
        "window_minutes": WINDOW_MINUTES,
        "password_min_chars": MIN_PASSWORD_CHARS,
    }


class OrganizationIn(BaseModel):
    """The organization: its name, its short name (slug), and what it is for."""

    name: str = Field(max_length=MAX_FIELD_CHARS)
    slug: str = Field(max_length=MAX_FIELD_CHARS)
    purpose: Purpose


class AdminIn(BaseModel):
    """The first administrator: the person setting BlueMeld up."""

    name: str = Field(max_length=MAX_FIELD_CHARS)
    email: str = Field(max_length=MAX_EMAIL_CHARS)
    password: str = Field(max_length=MAX_PASSWORD_CHARS)


class SetupIn(BaseModel):
    """The organization, and its first admin."""

    organization: OrganizationIn
    admin: AdminIn


@router.post("/setup")
def set_up(body: SetupIn, request: Request, response: Response, db: Session = Depends(get_db)) -> MeOut:
    """Make the organization and its first admin, as `bluemeld create-org` (with `--exercise` for
    an exercise) makes them, which ends the setup, and sign the admin in: the session cookie and the
    answer are a sign-in's. Refused with 403 once the setup's window has passed, before any field is
    checked; a field is refused with 422 and the sentence that says why; a request that lost the race
    to set BlueMeld up gets 409."""
    if open_until(db) is None:
        raise HTTPException(403, SETUP_CLOSED)
    org, admin = body.organization, body.admin
    new = service.new_organization(Setup(org.name, org.slug, org.purpose, admin.name, admin.email, admin.password))
    _, user = service.set_up(db, new)
    session_token, sess = open_session(db, user=user)
    user.last_login_at = utcnow()
    p = load_user_principal(db, user, sess)
    audit(db, p, "auth.login", target_type="user", target_id=user.id, method=SIGNED_IN_BY)
    db.commit()
    set_session_cookie(response, session_token, request)
    return me_dict(db, p)
