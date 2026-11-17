"""The customer's handover (SPEC 4.17, docs/user-guide.md section 4): every row and file the deployment
holds of the organization, in open formats, with the close-out package inside, as one zip.

It is the organization's data (`org_data.py`) plus `close-out/`, the close-out package's files
(`closeout.py`), so one delivery holds everything. The close-out package is built first, to a
temporary file, so a deployment that can't build it (no replay player) refuses before a byte goes
out. The archive's own SHA-256 is taken as it is written: the receipt the customer confirms. Its
README says whether the incident was archived when it was built: only then is it final.
"""

from __future__ import annotations

import tempfile
import zipfile
from dataclasses import asdict, dataclass
from typing import IO, Final

from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.models import Organization
from .archive import archive_state
from .closeout import CloseoutCounts, build_closeout
from .org_data import README_FILE, DataCounts, layout, readme, write_org_data
from .package import DigestingWriter, ZipPackage

HANDED_OVER: Final = "organization.handed_over"
CLOSEOUT_FOLDER: Final = "close-out"
README_TITLE: Final = "BlueMeld customer handover"
README_CLOSEOUT: Final = """\
close-out/            The close-out package: every accepted report as a PDF and a standalone replay,
                      the timeline, the evidence index, and the action and audit logs. Its own
                      README.txt says what each file is; check it with: cd close-out && sha256sum -c
                      SHA256SUMS"""
# Who built the close-out package inside (its README says).
HANDOVER_BUILDER: Final = "the bluemeld handover command, on the server"


@dataclass(frozen=True)
class HandoverCounts:
    """What the handover holds (its data, and the close-out package's versions), and the archive's
    SHA-256 and size."""

    data: DataCounts
    closeout_versions: int
    sha256: str
    bytes: int
    archived_at: str | None  # when the incident was archived, as the handover was built; None while live


def _copy_closeout(source: IO[bytes], package: ZipPackage) -> None:
    """Put every file of the close-out package at `source` under `close-out/`, one at a time."""
    with zipfile.ZipFile(source) as closeout:
        for name in closeout.namelist():
            package.add(f"{CLOSEOUT_FOLDER}/{name}", closeout.read(name))


def build_handover(db: Session, org: Organization, out: IO[bytes]) -> HandoverCounts:
    """Write the organization's handover to `out` as a zip, and audit it (with the close-out package
    it holds) as BlueMeld's own action; the caller commits.

    Args:
        db: A session.
        org: The organization.
        out: Where the zip goes: a file, or standard output (it need not be seekable).

    Raises:
        PlayerMissingError: Before anything is written, when the close-out package can't be built.
    """
    archived = archive_state(db, org)
    with tempfile.TemporaryFile() as closeout_zip:
        closeout: CloseoutCounts = build_closeout(db, None, org, closeout_zip, built_by=HANDOVER_BUILDER)
        db.flush()  # the copy's audit log holds the close-out's own entry; only the handover's comes after
        closeout_zip.seek(0)
        digest = DigestingWriter(out)
        with zipfile.ZipFile(digest, "w", zipfile.ZIP_DEFLATED) as z:
            package = ZipPackage(z)
            data = write_org_data(db, org, package, include_files=True)
            _copy_closeout(closeout_zip, package)
            parts = [*layout(files_included=True), README_CLOSEOUT]
            package.add(README_FILE, readme(org, README_TITLE, parts, archived))
            package.add_sums()
        digest.flush()
    counts = HandoverCounts(
        data,
        closeout_versions=closeout.versions,
        sha256=digest.hexdigest(),
        bytes=digest.size,
        archived_at=archived["archived_at"],
    )
    audit(
        db,
        None,
        HANDED_OVER,
        target_type="organization",
        target_id=org.id,
        org_id=org.id,
        **asdict(data),
        closeout_versions=counts.closeout_versions,
        sha256=counts.sha256,
        bytes=counts.bytes,
        archived_at=counts.archived_at,
    )
    return counts
