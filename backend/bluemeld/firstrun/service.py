"""Setting BlueMeld up in the browser (SPEC 7, "First-run setup"): the code checked, the fields
checked as `bluemeld create-org` checks them, and the first organization and its admin made by the
same `make_organization`, once, and audited as the admin's own action."""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from sqlalchemy.orm import Session

from ..admin.access import MAX_SLUG_CHARS
from ..core.audit import audit
from ..core.locks import lock
from ..core.models import Organization, User
from ..core.principal import load_user_principal
from ..core.request_errors import InputError, StateError
from ..core.security import password_problem
from ..incident.stand_up import MAX_NAME_CHARS, NewOrganization, make_organization, name_fits, slug_fits
from .codes import NEW_CODE_COMMAND, CodeCheck, check_code, live_code, setup_open

# The answer once an organization exists: 404 from every setup route, and 409 to the request that
# lost a race to make the first one.
ALREADY_SET_UP: Final = "BlueMeld is already set up"
WRONG_CODE: Final = "That setup code is wrong; check it against the line in BlueMeld's log"
EXPIRED_CODE: Final = f"That setup code has expired; run {NEW_CODE_COMMAND} on the server for a new one"
NAME_REFUSED: Final = f"The organization's name must have 1 to {MAX_NAME_CHARS} characters"
SLUG_REFUSED: Final = (
    f"The short name must be lower-case letters and digits joined by single hyphens, at most {MAX_SLUG_CHARS}"
)
ADMIN_NAME_REFUSED: Final = "Type your name, as your teams know you"
ADMIN_EMAIL_REFUSED: Final = "Type the email address you will sign in with"
# The column's length.
MAX_ADMIN_NAME_CHARS: Final = 200
SET_UP: Final = "organization.set_up"


class Purpose(StrEnum):
    """What the organization is for: real incidents, or an exercise (`create-org --exercise`)."""

    INCIDENTS = "incidents"
    EXERCISE = "exercise"


@dataclass(frozen=True)
class Setup:
    """What the person typed, after the code."""

    name: str
    slug: str
    purpose: Purpose
    admin_name: str
    admin_email: str
    admin_password: str


def require_code(db: Session, typed: str) -> None:
    """Accept the live code, or refuse what was typed.

    Raises:
        InputError: the code is wrong, or it has expired (said only to whoever typed the right one).
    """
    result = check_code(db, typed)
    if result == CodeCheck.EXPIRED:
        raise InputError(EXPIRED_CODE)
    if result == CodeCheck.WRONG:
        raise InputError(WRONG_CODE)


def new_organization(setup: Setup) -> NewOrganization:
    """The organization to make, from what was typed, checked as `create-org` checks it: the name
    and slug as the columns hold them, and the password's policy. (No organization has the slug yet:
    one made meanwhile is refused by `set_up`.)

    Raises:
        InputError: a field is refused, with the sentence that says why.
    """
    name, admin_name, email = setup.name.strip(), setup.admin_name.strip(), setup.admin_email.strip()
    if not name_fits(name):
        raise InputError(NAME_REFUSED)
    if not slug_fits(setup.slug):
        raise InputError(SLUG_REFUSED)
    if not admin_name or len(admin_name) > MAX_ADMIN_NAME_CHARS:
        raise InputError(ADMIN_NAME_REFUSED)
    if not email:
        raise InputError(ADMIN_EMAIL_REFUSED)
    problem = password_problem(setup.admin_password)
    if problem is not None:
        raise InputError(problem)
    return NewOrganization(
        name=name,
        slug=setup.slug,
        admin_email=email,
        admin_password=setup.admin_password,
        exercise=setup.purpose == Purpose.EXERCISE,
        admin_name=admin_name,
    )


def set_up(db: Session, new: NewOrganization) -> tuple[Organization, User]:
    """Make the first organization and its admin, if there is still none, which uses the code up;
    audited `organization.set_up` as the new admin's own action. The caller commits.

    Two people creating at the same instant both hold the code: the second waits on it until the
    first's request ends, then finds the organization made.

    Raises:
        StateError: an organization exists already (someone else finished first).
    """
    code = live_code(db)
    if code is not None:
        lock(db, code)
    if not setup_open(db):
        raise StateError(ALREADY_SET_UP)
    org, admin = make_organization(db, new)
    audit(
        db,
        load_user_principal(db, admin),
        SET_UP,
        target_type="organization",
        target_id=org.id,
        slug=org.slug,
        admin=admin.email,
        exercise=new.exercise,
    )
    return org, admin
