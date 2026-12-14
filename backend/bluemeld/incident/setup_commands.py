"""The operator's commands that set an incident up (docs/user-guide.md, part 2): `create-org`, which
creates the organization and its admin and loads a kit, teams and people into it, `export-kit`,
which writes an organization's setup for the next incident, and `setup-code`, which prints a new
code for the first-run setup in the browser (SPEC 7) while the server has no organization."""

from __future__ import annotations

import argparse
import sys
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Final

from sqlalchemy.orm import Session

from ..admin.access import MAX_SLUG_CHARS, decoded_csv
from ..admin.csv_imports import TEAMS_COLUMNS, USERS_COLUMNS, TeamsImported, UsersImported, require_column
from ..core.audit import audit
from ..core.principal import system_principal
from ..core.security import password_problem
from ..firstrun.codes import issue_code, setup_address, setup_message, setup_open
from .command_line import (
    OperatorCommand,
    binary_stdout,
    org_argument,
    org_by_slug,
    read_file,
    refuse,
    refusing,
    secret_value,
)
from .kit import KIT_EXPORTED, Kit, build_kit, kit_text, read_kit
from .kit_import import KitResult, import_kit
from .stand_up import (
    MAX_NAME_CHARS,
    NewOrganization,
    create_organization,
    load_people,
    load_teams,
    name_fits,
    slug_fits,
    slug_taken,
)

CREATE_ORG: Final = "create-org"
SETUP_CODE: Final = "setup-code"


def kit_summary(result: KitResult) -> list[str]:
    """A kit import's result as lines for the operator: what was saved, what was left out and why,
    and any notes."""
    saved = ", ".join(f"{part.replace('_', ' ')} {n}" for part, n in result.saved.items())
    lines = [f"Imported the kit: {len(result.settings)} settings; {saved or 'no lists'}"]
    lines += [f"Left out of {s.part.replace('_', ' ')}: {s.item}. {s.reason}" for s in result.skipped]
    lines += [f"Note: {note}" for note in result.notes]
    return lines


def teams_summary(result: TeamsImported) -> list[str]:
    """A teams import's result as lines for the operator, with the rows it skipped."""
    return [f"Imported teams: {result.created}"] + [f"Teams file, {line}" for line in result.skipped]


def people_summary(result: UsersImported) -> list[str]:
    """A users import's result as lines for the operator: who it made an admin, and the rows it
    could not use."""
    lines = [f"Imported people: {result.created} created, {result.updated} updated"]
    if result.admins:
        lines.append(f"Made admins: {', '.join(result.admins)}")
    return lines + [f"Users file, {error}" for error in result.errors]


# ---- create-org ---------------------------------------------------------------------------


def _create_org_arguments(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--name", required=True)
    parser.add_argument("--slug", required=True)
    parser.add_argument("--admin-email", required=True)
    parser.add_argument(
        "--admin-password", required=True, help="the admin's password, or - to read it from standard input"
    )
    parser.add_argument(
        "--exercise", action="store_true", help="exercise labels, training coach, pipeline [intel, management]"
    )
    parser.add_argument("--kit", help="a firm kit (JSON) to set the organization up from")
    parser.add_argument("--teams", help="a teams CSV (name,slug,code), as Admin's Workspaces page imports")
    parser.add_argument(
        "--users", help="a users CSV (email,display_name,password,roles,...), as Admin's Users page imports"
    )


@dataclass(frozen=True)
class _Loads:
    """What create-org loads into the new organization, each read and checked before anything is made."""

    kit: Kit | None
    teams: str | None
    users: str | None


def _read_csv(flag: str, path: str, columns: tuple[str, ...], what: str) -> str:
    raw = read_file(CREATE_ORG, flag, path)
    with refusing(CREATE_ORG, flag):
        text = decoded_csv(raw)
        require_column(text, columns, what)
    return text


def _read_loads(a: argparse.Namespace) -> _Loads:
    kit = None
    if a.kit:
        with refusing(CREATE_ORG, "--kit"):
            kit = read_kit(read_file(CREATE_ORG, "--kit", a.kit))
    teams = _read_csv("--teams", a.teams, TEAMS_COLUMNS, "teams") if a.teams else None
    users = _read_csv("--users", a.users, USERS_COLUMNS, "users") if a.users else None
    return _Loads(kit, teams, users)


def _check_names(db: Session, a: argparse.Namespace) -> None:
    """The organization's name and slug, as the columns hold them; a slug no other organization has."""
    if not name_fits(a.name):
        refuse(CREATE_ORG, f"the name must have 1 to {MAX_NAME_CHARS} characters (--name).")
    if not slug_fits(a.slug):
        refuse(
            CREATE_ORG,
            f"the slug must be lower-case letters and digits joined by hyphens, at most {MAX_SLUG_CHARS} (--slug).",
        )
    if slug_taken(db, a.slug):
        refuse(CREATE_ORG, f"an organization with the slug {a.slug} already exists; pick another slug.")


def _create_org(db: Session, a: argparse.Namespace) -> None:
    """Create the organization and its admin, then load the kit, the teams and the people; any refusal
    creates nothing."""
    _check_names(db, a)
    password = secret_value(CREATE_ORG, "--admin-password", a.admin_password)
    problem = password_problem(password)
    if problem is not None:
        refuse(CREATE_ORG, f"{problem} (--admin-password).")
    loads = _read_loads(a)
    new = NewOrganization(
        name=a.name, slug=a.slug, admin_email=a.admin_email, admin_password=password, exercise=a.exercise
    )
    with refusing(CREATE_ORG, "--admin-email"):
        org, admin = create_organization(db, new)
    lines = [f"Created organization {org.slug} ({org.id}) with admin {a.admin_email}"]
    if loads.kit is not None:
        with refusing(CREATE_ORG, "--kit"):
            lines += kit_summary(import_kit(db, system_principal(org.id), org, loads.kit))
    if loads.teams is not None:
        with refusing(CREATE_ORG, "--teams"):
            lines += teams_summary(load_teams(db, org, loads.teams))
    if loads.users is not None:
        with refusing(CREATE_ORG, "--users"):
            lines += people_summary(load_people(db, org, admin, loads.users))
    db.commit()
    print("\n".join(lines))


# ---- export-kit ---------------------------------------------------------------------------


def _export_kit(db: Session, a: argparse.Namespace) -> None:
    """Write the organization's kit to standard output, and audit it."""
    org = org_by_slug(db, "export-kit", a.org)
    text = kit_text(build_kit(db, org))
    audit(db, system_principal(org.id), KIT_EXPORTED, target_type="organization", target_id=org.id)
    db.commit()
    out = binary_stdout()
    out.write(text.encode("utf-8"))
    out.flush()
    print(f"Exported the kit of {org.slug}", file=sys.stderr)


# ---- setup-code ---------------------------------------------------------------------------


def _no_arguments(_parser: argparse.ArgumentParser) -> None:
    """setup-code takes no arguments."""


def _setup_code(db: Session, _a: argparse.Namespace) -> None:
    """Print a new code for the first-run setup; the one before it stops working. Refused once the
    server has an organization, when there is nothing left to set up."""
    if not setup_open(db):
        refuse(
            SETUP_CODE,
            f"BlueMeld is already set up, so there is no setup for a code to open; sign in at {setup_address()}, "
            f"or add another organization with bluemeld {CREATE_ORG}.",
        )
    code = issue_code(db)
    db.commit()
    print(setup_message(code))


COMMANDS: Final[Mapping[str, OperatorCommand]] = {
    CREATE_ORG: OperatorCommand(
        "create an organization with an admin account, and load a kit, teams and people into it",
        _create_org_arguments,
        _create_org,
    ),
    "export-kit": OperatorCommand(
        "write an organization's setup as a firm kit (JSON) to standard output", org_argument, _export_kit
    ),
    SETUP_CODE: OperatorCommand(
        "print a new code for setting BlueMeld up in the browser, while it has no organization",
        _no_arguments,
        _setup_code,
    ),
}
