"""The first-run setup's routes (SPEC 7, "First-run setup"), public while the server has no
organization and 404 from then on: whether the setup is open, a check of the setup code (step 1 of
the page), and the setup itself, which makes the organization and its first admin and signs them in.

A wrong code is a failure counted per address, as failed sign-ins are (`core/throttle.py`, SPEC
6.3), on the check and on the setup alike. Nothing is published: nobody can be listening before the
first organization exists, and no webhook can be set up yet."""

from __future__ import annotations

from typing import Final

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ..core import throttle
from ..core.audit import audit
from ..core.auth_sessions import open_session, set_session_cookie
from ..core.me import MeOut, me_dict
from ..core.principal import load_user_principal
from ..core.security import MIN_PASSWORD_CHARS
from ..db import get_db, utcnow
from ..serialize import OkOut
from . import service
from .codes import setup_open
from .service import ALREADY_SET_UP, Purpose, Setup

# Failed setup codes are counted under the address, apart from failed sign-ins.
ADDRESS_KEY: Final = "setup-address:"
CODE_THROTTLED: Final = "Too many wrong setup codes; try again in {wait}"
# Generous bounds on what may be typed, beyond what any field allows (the checks say why a value is refused).
MAX_TYPED_CODE_CHARS: Final = 64
MAX_FIELD_CHARS: Final = 400
MAX_EMAIL_CHARS: Final = 320
MAX_PASSWORD_CHARS: Final = 1000
SIGNED_IN_BY: Final = "setup"


def _still_open(db: Session = Depends(get_db)) -> None:
    """Every setup route is gone once the server has an organization: 404, before the body is read."""
    if not setup_open(db):
        raise HTTPException(404, ALREADY_SET_UP)


router = APIRouter(prefix="/v1", tags=["setup"], dependencies=[Depends(_still_open)])


class SetupOut(TypedDict):
    """The setup is open; and the least length of the admin's password (it must not be a common one either)."""

    open: bool
    password_min_chars: int


@router.get("/setup")
def setup_state() -> SetupOut:
    """Whether the first-run setup is open: it is, since this answers only while there is no
    organization (404 after)."""
    return {"open": True, "password_min_chars": MIN_PASSWORD_CHARS}


def _checked_code(request: Request, db: Session, typed: str) -> None:
    """Accept the code, or refuse it as a failure counted against the address.

    Raises:
        HTTPException: 429 with `Retry-After` while the address has had too many wrong codes lately;
            the code is not checked.
        InputError: the code is wrong or has expired (422).
    """
    attempt = throttle.begin(request, throttle.address_key(ADDRESS_KEY, request), CODE_THROTTLED)
    service.require_code(db, typed)
    throttle.succeeded(request, attempt)


class CodeIn(BaseModel):
    """A setup code as typed: case, spaces and hyphens don't matter."""

    code: str = Field(max_length=MAX_TYPED_CODE_CHARS)


@router.post("/setup/code", responses=throttle.THROTTLED_RESPONSE)
def check_setup_code(body: CodeIn, request: Request, db: Session = Depends(get_db)) -> OkOut:
    """Check the setup code before the person types the rest (step 1's Next). It isn't used up."""
    _checked_code(request, db, body.code)
    return {"ok": True}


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
    """The code, the organization, and its first admin."""

    code: str = Field(max_length=MAX_TYPED_CODE_CHARS)
    organization: OrganizationIn
    admin: AdminIn


@router.post("/setup", responses=throttle.THROTTLED_RESPONSE)
def set_up(body: SetupIn, request: Request, response: Response, db: Session = Depends(get_db)) -> MeOut:
    """Make the organization and its first admin, as `bluemeld create-org` (with `--exercise` for
    an exercise) makes them, use the code up, and sign the admin in: the session cookie and the
    answer are a sign-in's. A field is refused with 422 and the sentence that says why; a request
    that lost the race to set BlueMeld up gets 409."""
    _checked_code(request, db, body.code)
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
