"""Standing a new incident's organization up (docs/user-guide.md, part 2): the organization and its
first admin, then the teams and the people from the firm's CSV files, as the Admin pages load them.
`bluemeld create-org` runs these, with the kit's import between the two (`kit_import.py`); the caller
commits, so a refusal at any step creates nothing. Each step is audited as BlueMeld's own action, so
the incident's audit log starts with its creation.

The first-run setup in the browser (`firstrun/service.py`) makes its organization with the same
`make_organization`, and the same checks of its name and slug, and audits it as the admin's own."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..admin.access import slugify
from ..admin.csv_imports import TeamsImported, UsersImported, import_teams, import_users
from ..core.audit import audit
from ..core.models import TLP, CoachMode, Membership, ModelPolicy, Organization, Role, User
from ..core.principal import load_user_principal, system_principal
from ..core.security import hash_password
from ..firstrun.window import end_setup
from ..seed.defaults import EXERCISE_LABELS, seed_org_defaults

ORG_CREATED: Final = "organization.created"
# The organization's name, as its column holds it.
MAX_NAME_CHARS: Final = 200
# The first admin's name when the command line makes them (it takes no name).
DEFAULT_ADMIN_NAME: Final = "Administrator"


@dataclass(frozen=True)
class NewOrganization:
    """An organization to create and its first admin. `exercise` gives it the exercise labels and
    the training coach; the name and slug have passed `name_fits` and `slug_fits`, and the password
    the policy."""

    name: str
    slug: str
    admin_email: str
    admin_password: str
    exercise: bool = False
    admin_name: str = DEFAULT_ADMIN_NAME


def name_fits(name: str) -> bool:
    """Whether an organization may have this name: not blank, and as long as its column holds."""
    return bool(name.strip()) and len(name) <= MAX_NAME_CHARS


def slug_fits(slug: str) -> bool:
    """Whether an organization may have this slug: lower-case letters and digits joined by single
    hyphens, at most `MAX_SLUG_CHARS` (whether another organization has it is `slug_taken`)."""
    return slugify(slug) == slug


def slug_taken(db: Session, slug: str) -> bool:
    """Whether an organization on the server already has this slug."""
    return db.scalar(select(Organization.id).where(Organization.slug == slug)) is not None


def create_organization(db: Session, new: NewOrganization) -> tuple[Organization, User]:
    """The organization and its first admin (`make_organization`), audited `organization.created`
    as BlueMeld's own action: the command line's way of making one."""
    org, admin = make_organization(db, new)
    audit(
        db,
        system_principal(org.id),
        ORG_CREATED,
        target_type="organization",
        target_id=org.id,
        slug=org.slug,
        admin=new.admin_email,
    )
    db.flush()
    return org, admin


def make_organization(db: Session, new: NewOrganization) -> tuple[Organization, User]:
    """The organization, with its starter content and its first admin (cleared for TLP:RED), not
    yet audited: each way of making one audits it as its own. Model calls start off; the
    organization has no teams yet. Making it ends the first-run setup (`end_setup`)."""
    org = Organization(
        name=new.name,
        slug=new.slug,
        coach_mode=CoachMode.TRAINING if new.exercise else CoachMode.OPERATIONAL,
        model_policy=ModelPolicy.OFF,
    )
    if new.exercise:
        org.labels_json = dict(EXERCISE_LABELS)
    db.add(org)
    db.flush()
    seed_org_defaults(db, org)
    admin = User(
        org_id=org.id,
        display_name=new.admin_name,
        email=new.admin_email,
        password_hash=hash_password(new.admin_password),
        tlp_clearance=TLP.RED,
    )
    db.add(admin)
    db.flush()
    db.add(Membership(user_id=admin.id, org_id=org.id, role=Role.ADMIN))
    end_setup(db)
    db.flush()
    return org, admin


def load_teams(db: Session, org: Organization, text: str) -> TeamsImported:
    """Add the teams a teams CSV lists, as the Admin import does.

    Raises:
        InputError, HTTPException: as `csv_imports.import_teams` does; nothing is added.
    """
    result = import_teams(db, org.id, text)
    audit(
        db,
        system_principal(org.id),
        "admin.workspaces.imported",
        target_type="organization",
        target_id=org.id,
        created=result.created,
    )
    return result


def load_people(db: Session, org: Organization, admin: User, text: str) -> UsersImported:
    """Add the people a users CSV lists, as the Admin import does when the new admin runs it, so the
    same rules apply: the admin's own row keeps their admin role, password and clearance.

    Raises:
        InputError: a file without an email column; nothing is added.
    """
    result = import_users(db, load_user_principal(db, admin), text)
    audit(
        db,
        system_principal(org.id),
        "admin.users.imported",
        target_type="organization",
        target_id=org.id,
        created=result.created,
        updated=result.updated,
        **({"admins": result.admins} if result.admins else {}),  # who it made an admin
    )
    return result
