"""The admin's CSV imports of teams and people (SPEC 4.20): checking a file's header, and saving its
rows. The Admin pages import an uploaded file with them (`routes/workspaces.py`, `routes/users.py`),
and `bluemeld create-org --teams --users` imports the operator's files the same way, with the same
columns (`incident/stand_up.py`). The caller audits and commits."""

from __future__ import annotations

import csv
import io
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Final

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core import teams
from ..core.models import ORG_ROLES, TLP_LEVELS, WORKSPACE_ROLES, Membership, Role, User, Workspace
from ..core.principal import Principal, end_user_sessions
from ..core.request_errors import InputError
from ..core.security import hash_password, password_problem
from .access import csv_rows, slugify
from .roles import keeps_admin, set_roles

# Each file's columns, as its first line names them; the first is the one a row can't do without.
TEAMS_COLUMNS: Final = ("name", "slug", "code")
USERS_COLUMNS: Final = ("email", "display_name", "password", "roles", "tlp_clearance", "executor_groups")


def require_column(text: str, columns: tuple[str, ...], what: str) -> None:
    """Refuse a CSV file whose first line doesn't name the first of `columns`: every row would be
    skipped without a word. Header names are read trimmed, as `csv_rows` reads them.

    Raises:
        InputError: 422, naming the file (`what`) and the columns it takes.
    """
    header = next(csv.reader(io.StringIO(text)), [])
    if columns[0] not in {name.strip() for name in header}:
        raise InputError(
            f"The {what} file has no {columns[0]} column: its first line must name the columns, {','.join(columns)}"
        )


# ---- teams --------------------------------------------------------------------------------


@dataclass
class TeamsImported:
    """What a teams import did: how many teams it added, and the rows it skipped, with why."""

    created: int = 0
    skipped: list[str] = field(default_factory=list)


def import_teams(db: Session, org_id: str, text: str) -> TeamsImported:
    """Add the teams a CSV (name, slug, code) lists. A row without a name, or whose slug the
    organization already has (or an earlier row took), is skipped and reported; a row without a code
    gets a suggested one.

    Raises:
        InputError: 422 for a file without a name column.
        HTTPException: a bad or taken code's 422 or 409, naming the row; nothing is saved.
    """
    require_column(text, TEAMS_COLUMNS, "teams")
    result = TeamsImported()
    have = set(db.scalars(select(Workspace.slug).where(Workspace.org_id == org_id)).all())
    taken: set[str] = set()
    for line, row in csv_rows(text):
        name = row.get("name", "")
        if not name:
            result.skipped.append(f"line {line}: it has no name; the row was skipped")
            continue
        slug = slugify(row.get("slug") or name)
        if slug in have:
            result.skipped.append(f"line {line}: a team already has the slug {slug}; the row was skipped")
            continue
        try:
            code = (
                teams.check_code(db, org_id, row["code"], taken=taken)
                if row.get("code")
                else teams.suggest_code(db, org_id, slug, taken)
            )
        except HTTPException as e:
            raise HTTPException(e.status_code, f"Row {line} ({name}): {e.detail}") from None
        taken.add(code)
        have.add(slug)
        db.add(Workspace(org_id=org_id, name=name, slug=slug, code=code))
        result.created += 1
    db.flush()
    return result


# ---- people -------------------------------------------------------------------------------


@dataclass
class UsersImported:
    """What a users import did: how many people it created and updated, who it made an admin (by
    email), and the rows (by line) it could not use, with why."""

    created: int = 0
    updated: int = 0
    admins: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)


def import_users(db: Session, importer: Principal, text: str) -> UsersImported:
    """Create or update the people a CSV (`USERS_COLUMNS`) lists, in the importer's organization.
    roles: `investigator@<team slug>;lead@<team slug>;intel;intel_lead;management;gold;admin`. A
    non-blank roles cell replaces an existing person's roles; a blank one leaves them alone. The
    importer's own row never removes their admin role, nor changes their password or clearance (the
    errors say so). A row whose password breaks the policy (SPEC 6.4) is skipped, and the errors say why.

    Raises:
        InputError: 422 for a file without an email column.
    """
    require_column(text, USERS_COLUMNS, "users")
    ws_by_slug = {w.slug: w.id for w in db.scalars(select(Workspace).where(Workspace.org_id == importer.org_id)).all()}
    result = UsersImported()
    for line, row in csv_rows(text):
        _import_row(db, importer, _CsvRow(line, row, ws_by_slug), result)
    return result


@dataclass(frozen=True)
class _CsvRow:
    """One row of a users CSV: its line number, its cells (trimmed: `csv_rows`), and the
    organization's workspaces by slug."""

    line: int
    cells: Mapping[str, str]
    ws_by_slug: Mapping[str, str]


def _row_roles(roles_cell: str, ws_by_slug: Mapping[str, str], line: int, errors: list[str]) -> list[dict[str, str]]:
    """The roles in a CSV roles cell; unknown roles and workspaces are reported in `errors`."""
    roles: list[dict[str, str]] = []
    for raw in roles_cell.replace(",", ";").split(";"):
        part = raw.strip()
        if not part:
            continue
        role, _, ws = part.partition("@")
        if role in WORKSPACE_ROLES:
            if ws not in ws_by_slug:
                errors.append(f"line {line}: unknown workspace {ws}")
                continue
            roles.append({"role": role, "workspace_id": ws_by_slug[ws]})
        elif role in ORG_ROLES:
            roles.append({"role": role})
        else:
            errors.append(f"line {line}: unknown role {role}")
    return roles


def _import_row(db: Session, importer: Principal, row: _CsvRow, result: UsersImported) -> None:
    """Create or update the user a CSV row names, and set their roles. A row without an email, or
    with a password the policy refuses, is skipped (`result.errors` says why)."""
    email = row.cells.get("email", "")
    if not email:
        return
    problem = password_problem(row.cells["password"]) if row.cells.get("password") else None
    if problem is not None:
        result.errors.append(f"line {row.line}: {problem}; the row was skipped")
        return
    roles_cell = row.cells.get("roles", "")
    roles = _row_roles(roles_cell, row.ws_by_slug, row.line, result.errors)
    u = db.scalar(select(User).where(User.org_id == importer.org_id, func.lower(User.email) == email.lower()))
    own = u is not None and u.id == importer.id
    if u is None:
        u = User(org_id=importer.org_id, email=email, display_name=row.cells.get("display_name") or email.split("@")[0])
        db.add(u)
        result.created += 1
    else:
        result.updated += 1
    _set_details(db, importer, u, row, own=own, errors=result.errors)
    if roles_cell:  # a blank roles cell leaves an existing user's roles as they are
        _set_roles(db, importer, u, roles, row=row, result=result)


def _set_details(db: Session, importer: Principal, u: User, row: _CsvRow, *, own: bool, errors: list[str]) -> None:
    """The row's password, clearance and executor groups. The importer's own (`own`) password and
    clearance stay as they are: they change on the Users page, where the admin sees what they do."""
    if own:
        _keep_own_access(u, row, errors)
    else:
        _set_access(db, importer, u, row)
    if row.cells.get("executor_groups"):
        u.executor_groups = [g.strip() for g in row.cells["executor_groups"].split(";") if g.strip()]
    db.flush()


def _keep_own_access(u: User, row: _CsvRow, errors: list[str]) -> None:
    """Say so when the importer's own row would change their password or clearance."""
    clearance = row.cells.get("tlp_clearance", "")
    if row.cells.get("password") or (clearance in TLP_LEVELS and clearance != u.tlp_clearance):
        errors.append(
            f"line {row.line}: your own password and clearance were left as they are; change them on the Users page"
        )


def _set_access(db: Session, importer: Principal, u: User, row: _CsvRow) -> None:
    """Someone else's password and clearance, from the row's cells; a new password signs them out
    everywhere, as on the Users page."""
    if row.cells.get("password"):
        u.password_hash = hash_password(row.cells["password"])
        db.flush()  # a new person needs an id before their sessions can be ended
        end_user_sessions(db, u.id, keep=importer.session_id)
    if row.cells.get("tlp_clearance", "") in TLP_LEVELS:
        u.tlp_clearance = row.cells["tlp_clearance"]


def _set_roles(
    db: Session, importer: Principal, u: User, roles: list[dict[str, str]], *, row: _CsvRow, result: UsersImported
) -> None:
    """Replace the person's roles, unless that would remove the importer's own admin role; note
    whoever the row makes an admin."""
    if u.id == importer.id and not keeps_admin(roles):  # flushed above, so a new person has an id
        result.errors.append(f"line {row.line}: you cannot remove your own admin role; your roles were left unchanged")
        return
    was_admin = (
        db.scalar(select(Membership.id).where(Membership.user_id == u.id, Membership.role == Role.ADMIN).limit(1))
        is not None
    )
    set_roles(db, importer.org_id, u, roles)
    if keeps_admin(roles) and not was_admin:
        result.admins.append(u.email)
