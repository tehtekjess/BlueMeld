"""The operator's command that builds the close-out package (SPEC 4.17, docs/user-guide.md part 3):
`close-out`, acting as BlueMeld itself."""

from __future__ import annotations

import argparse
import shutil
import sys
import tempfile
from collections.abc import Mapping
from typing import Final

from sqlalchemy.orm import Session

from ..core.models import TLP_LEVELS
from ..core.wording import plural
from .closeout import CloseoutCounts, PlayerMissingError, build_closeout, handling_note
from .command_line import OperatorCommand, binary_stdout, org_argument, org_by_slug, refuse


def _close_out_arguments(ap: argparse.ArgumentParser) -> None:
    org_argument(ap)
    ap.add_argument("--max-tlp", choices=TLP_LEVELS, help="leave out reports marked above this TLP")


def _clause(sentence: str) -> str:
    """A sentence as the clause after "bluemeld <command>:", lower-cased."""
    return sentence[:1].lower() + sentence[1:]


def _archived_line(slug: str, archived_at: str | None) -> str:
    """Whether the package is final: built from an archived incident, or from a live one, which may still change."""
    if archived_at is None:
        return (
            "The incident is not archived, so its data may still change: archive it "
            f"(bluemeld archive --org {slug}) and build the package again, so it is final."
        )
    return f"The incident was archived {archived_at}: the package is final."


def _close_out_summary(slug: str, c: CloseoutCounts, max_tlp: str | None) -> str:
    """What the package holds and how to handle it, for standard error, with a warning when evidence
    files are missing, unreadable or changed."""
    left_out = f"; {plural(c.above_max_tlp, 'version')} above TLP:{max_tlp} left out" if max_tlp else ""
    lines = [
        f"Built the close-out package of {slug}: {plural(c.versions, 'version')} ({c.pdf_only} as PDF only"
        f"{left_out}), {plural(c.events, 'event')}, {plural(c.evidence, 'evidence item')}, "
        f"{plural(c.action_requests, 'action request')} and {plural(c.audit_entries, 'audit entry', 'audit entries')}.",
        handling_note(c.marking),
        _archived_line(slug, c.archived_at),
    ]
    problems = c.evidence_missing + c.evidence_unreadable + c.evidence_hash_mismatch
    if problems:
        lines.append(
            f"Check evidence-index.csv: {plural(problems, 'evidence file')} {'is' if problems == 1 else 'are'} "
            f"missing, unreadable or changed (missing {c.evidence_missing}, unreadable {c.evidence_unreadable}, "
            f"hash mismatch {c.evidence_hash_mismatch})."
        )
    return "\n".join(lines)


def _close_out(db: Session, a: argparse.Namespace) -> None:
    """Write the close-out package to standard output (SPEC 4.17), audited as BlueMeld's own action.
    It is built in a temporary file first and copied out only once it is whole, so a failure leaves
    nothing on standard output."""
    org = org_by_slug(db, "close-out", a.org)
    with tempfile.TemporaryFile() as package:
        try:
            counts = build_closeout(db, None, org, package, max_tlp=a.max_tlp)
        except PlayerMissingError as exc:
            refuse("close-out", f"{_clause(str(exc))}.")
        package.seek(0)
        out = binary_stdout()
        shutil.copyfileobj(package, out)
        out.flush()
    db.commit()
    print(_close_out_summary(org.slug, counts, a.max_tlp), file=sys.stderr)


COMMANDS: Final[Mapping[str, OperatorCommand]] = {
    "close-out": OperatorCommand(
        "write the incident's close-out package (a zip) to standard output", _close_out_arguments, _close_out
    ),
}
