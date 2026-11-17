"""The operator's commands for the customer's handover (SPEC 4.17, docs/user-guide.md part 4):
`handover`, `scrub-sql` for a restorable copy of the database, and `reset-password` for signing in to
one, acting as BlueMeld itself."""

from __future__ import annotations

import argparse
import shutil
import sys
import tempfile
from collections.abc import Mapping
from typing import Final

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.models import Organization, User
from ..core.principal import end_user_sessions
from ..core.security import hash_password, password_problem
from .closeout import PlayerMissingError
from .command_line import (
    FROM_STDIN,
    OperatorCommand,
    binary_stdout,
    org_argument,
    org_by_slug,
    refuse,
    secret_value,
)
from .credentials import scrub_sql
from .handover import HandoverCounts, build_handover


def _handover_summary(slug: str, c: HandoverCounts) -> str:
    """What the handover holds and its SHA-256, for standard error, with a warning when files are
    missing, unreadable or changed."""
    d = c.data
    summary = (
        f"Built the handover of {slug}: {d.tables} tables ({d.rows} rows), {d.files} files (missing: "
        f"{d.files_missing}; unreadable: {d.files_unreadable}; hash mismatch: {d.files_hash_mismatch}), and the "
        f"close-out package ({c.closeout_versions} versions). {c.bytes} bytes.\nSHA-256: {c.sha256}"
    )
    problems = d.files_missing + d.files_unreadable + d.files_hash_mismatch
    if problems:
        summary += f"\nCheck manifest.json: {problems} files are missing, unreadable or fail their hash."
    return summary + "\n" + _archived_line(slug, c.archived_at)


def _archived_line(slug: str, archived_at: str | None) -> str:
    """Whether the handover is final: built from an archived incident, or from a live one, which may still change."""
    if archived_at is None:
        return (
            "The incident is not archived, so its data may still change: archive it "
            f"(bluemeld archive --org {slug}) and build the handover again, so it is final."
        )
    return f"The incident was archived {archived_at}: the handover is final."


def _handover(db: Session, a: argparse.Namespace) -> None:
    """Write the customer's handover to standard output (SPEC 4.17), audited as BlueMeld's own action.
    It is built in a temporary file first and copied out only once it is whole, so a failure leaves
    nothing on standard output."""
    org = org_by_slug(db, "handover", a.org)
    with tempfile.TemporaryFile() as archive:
        try:
            counts = build_handover(db, org, archive)
        except PlayerMissingError as exc:
            refuse("handover", f"{exc}.")
        archive.seek(0)
        out = binary_stdout()
        shutil.copyfileobj(archive, out)
        out.flush()
    db.commit()
    print(_handover_summary(org.slug, counts), file=sys.stderr)


def _no_arguments(_ap: argparse.ArgumentParser) -> None:
    """The command takes no arguments."""


def _scrub_sql(_db: Session, _a: argparse.Namespace) -> None:
    """Write the SQL that removes every credential from a copy of the database (`handover_dump.sh`)."""
    out = binary_stdout()
    out.write(scrub_sql().encode())
    out.flush()


def _reset_password_arguments(ap: argparse.ArgumentParser) -> None:
    org_argument(ap)
    ap.add_argument("--email", required=True, help="the person's email")
    ap.add_argument(
        "--password",
        default=FROM_STDIN,
        help="the new password, or - (the default) to read it from standard input, out of the shell's history",
    )
    ap.add_argument("--activate", action="store_true", help="reactivate the person, when they were deactivated")


def _person_to_reset(db: Session, org: Organization, a: argparse.Namespace) -> User:
    """The person whose password is set; refused when a password couldn't sign them in: the
    organization's local accounts are off, or they are deactivated and `--activate` isn't given."""
    command = "reset-password"
    if not org.local_accounts:
        refuse(
            command,
            f"local accounts are off in {org.slug}, so a password would sign nobody in; turn them on in Admin, "
            "Organization, first (a restored handover database has them on).",
        )
    email = a.email.strip()
    user = db.scalar(select(User).where(User.org_id == org.id, func.lower(func.trim(User.email)) == email.lower()))
    if user is None:
        refuse(command, f"there is no one with the email {email} in {org.slug}.")
    if not user.active and not a.activate:
        refuse(command, f"{user.email} is deactivated in {org.slug}; add --activate to reactivate them.")
    return user


def _reset_password(db: Session, a: argparse.Namespace) -> None:
    """Give someone a new password and sign them out everywhere: after a handover's database is
    restored, nobody has one. `--activate` reactivates someone deactivated."""
    command = "reset-password"
    org = org_by_slug(db, command, a.org)
    user = _person_to_reset(db, org, a)
    password = secret_value(command, "--password", a.password)
    problem = password_problem(password)
    if problem is not None:
        refuse(command, f"{problem} (--password).")
    reactivated = not user.active
    user.password_hash = hash_password(password)
    user.active = True
    end_user_sessions(db, user.id)
    fields = ["active", "password"] if reactivated else ["password"]
    audit(db, None, "admin.user.updated", target_type="user", target_id=user.id, org_id=org.id, fields=fields)
    db.commit()
    done = "reactivated them and set a new password" if reactivated else "set a new password"
    print(f"In {org.slug}, {done} for {user.email}; they are signed out everywhere.", file=sys.stderr)


COMMANDS: Final[Mapping[str, OperatorCommand]] = {
    "handover": OperatorCommand(
        "write the customer's handover (a zip of all their data, credentials left out) to standard output",
        org_argument,
        _handover,
    ),
    "scrub-sql": OperatorCommand(
        "write the SQL that removes every credential from a copy of the database (for handover_dump.sh)",
        _no_arguments,
        _scrub_sql,
    ),
    "reset-password": OperatorCommand(
        "set someone's password and sign them out everywhere", _reset_password_arguments, _reset_password
    ),
}
