"""The operator's commands that archive an incident read-only at its end and make it live again
(SPEC 2.20, docs/user-guide.md part 3): `archive` and `unarchive`. Each acts as BlueMeld itself."""

from __future__ import annotations

import argparse
import sys
from collections.abc import Mapping
from typing import Final

from sqlalchemy.orm import Session

from ..core.request_errors import StateError
from .archive import archive, unarchive
from .command_line import OperatorCommand, org_argument, org_by_slug, refusal, refuse


def _archive(db: Session, a: argparse.Namespace) -> None:
    org = org_by_slug(db, "archive", a.org)
    try:
        archive(db, None, org)
    except StateError as e:
        refuse("archive", refusal(e))
    db.commit()
    print(f"Archived {org.slug}: the incident is read-only until it is unarchived", file=sys.stderr)


def _unarchive(db: Session, a: argparse.Namespace) -> None:
    org = org_by_slug(db, "unarchive", a.org)
    try:
        unarchive(db, None, org)
    except StateError as e:
        refuse("unarchive", refusal(e))
    db.commit()
    print(f"Unarchived {org.slug}: the incident is live again", file=sys.stderr)


COMMANDS: Final[Mapping[str, OperatorCommand]] = {
    "archive": OperatorCommand("archive the incident read-only", org_argument, _archive),
    "unarchive": OperatorCommand("make an archived incident live again", org_argument, _unarchive),
}
