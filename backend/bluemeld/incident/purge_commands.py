"""The operator's command that sanitizes an incident's data at its end (SPEC 4.25, docs/user-guide.md
part 5): `purge-org`, which writes the record of what it destroyed to standard output.

Its exit status tells the two failures apart: 1 when it refused and deleted nothing, `EXIT_LEFT` when
it deleted data but something of the organization is left (the check failed, or it was interrupted);
the record says what, and running it again finishes the job.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections.abc import Mapping
from typing import Final, NoReturn

from sqlalchemy.orm import Session

from ..core.request_errors import StateError
from .command_line import OperatorCommand, binary_stdout, org_argument, org_by_slug, refusal, refuse
from .purge import PASSED, PurgeInterruptedError, PurgeRecord, purge

PURGE_ORG: Final = "purge-org"
SHA256_HEX: Final = re.compile(r"^[0-9a-f]{64}$")
# The exit status of a purge that deleted data and left some of the organization (1 is a refusal,
# which deleted nothing; argparse uses 2).
EXIT_LEFT: Final = 3


def _arguments(parser: argparse.ArgumentParser) -> None:
    org_argument(parser)
    parser.add_argument("--confirm", required=True, help="the organization's slug again: the purge can't be undone")
    parser.add_argument(
        "--handover-sha256",
        help="the SHA-256 of the handover the customer confirmed; it must be one of this incident's",
    )


def _summary(slug: str, record: PurgeRecord) -> str:
    rows = record["rows_deleted"]
    done = f"Purged {slug}: {sum(rows.values())} rows in {len(rows)} tables and {record['files_deleted']} files deleted"
    if record["check"] == PASSED:
        return f"{done}. The check found nothing of it left"
    left = record["left"]
    return (
        f"{done}. The check found some of it left: {sum(left['rows'].values())} rows, {len(left['files'])} files, "
        f"{len(left['kept_files'])} files the store keeps and {len(left['scratch_databases'])} scratch databases; "
        "the record lists them, and running the purge again finishes the job"
    )


def _write(record: PurgeRecord) -> None:
    out = binary_stdout()
    out.write((json.dumps(record, indent=2) + "\n").encode("utf-8"))
    out.flush()


def _left_behind(message: str) -> NoReturn:
    """Stop with `EXIT_LEFT`: data is gone, and some of the organization is left."""
    print(f"bluemeld {PURGE_ORG}: {message}", file=sys.stderr)
    raise SystemExit(EXIT_LEFT)


def _handover_sha256(value: str | None) -> str | None:
    if value is None:
        return None
    sha256 = value.strip().lower()
    if not SHA256_HEX.match(sha256):
        refuse(PURGE_ORG, "the handover's SHA-256 must be 64 hexadecimal characters (--handover-sha256).")
    return sha256


def _purge_org(db: Session, a: argparse.Namespace) -> None:
    """Purge the organization after the operator repeats its slug, and write the record to standard
    output, also when something is left (see the module docstring for the exit status)."""
    org = org_by_slug(db, PURGE_ORG, a.org)
    if a.confirm != org.slug:
        refuse(PURGE_ORG, f"--confirm must repeat the slug, {org.slug}; nothing was deleted (--confirm).")
    sha256 = _handover_sha256(a.handover_sha256)
    slug = org.slug
    try:
        record = purge(db, org, handover_sha256=sha256)
    except StateError as e:
        refuse(PURGE_ORG, refusal(e))
    except PurgeInterruptedError as e:
        _write(e.record)
        _left_behind(
            f"the purge was interrupted ({e.__cause__}) after deleting {e.record['files_deleted']} files; "
            "its rows were kept; run it again to finish."
        )
    _write(record)
    summary = _summary(slug, record)
    if record["check"] != PASSED:
        _left_behind(f"{summary[:1].lower()}{summary[1:]}.")
    print(f"{summary}.", file=sys.stderr)


COMMANDS: Final[Mapping[str, OperatorCommand]] = {
    PURGE_ORG: OperatorCommand(
        "destroy an archived incident's data, and write the record of it to standard output", _arguments, _purge_org
    ),
}
