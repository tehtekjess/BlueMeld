"""An organization's stored files, for a copy of its data (`org_data.py`): every piece of evidence and
every environment upload (asset lists and network diagrams), under a readable name, read back against
the SHA-256 taken when it arrived.

A file's name in the copy is built from its team's slug, its board's number and its own id and
original name, each part cut down to letters, digits and a few safe marks (`safe_part`), so no name
can leave its folder or trip a file system when the customer unzips it: `files/<team>/board-<n>/
<evidence id>-<name>` for evidence, `files/<team>/uploads/<upload id>-<name>` for a team's upload,
and `files/_organization/uploads/...` for the organization's own (a COP build's).
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Evidence, Investigation
from ..core.models import Workspace
from ..environment.models import EnvUpload
from ..models import METADATA
from ..storage import get_storage, missing_object, sha256_hex
from .closeout_files import FileCheck
from .org_rows import org_clause

FILES_FOLDER: Final = "files"
UPLOADS_FOLDER: Final = "uploads"
# Where the organization's own uploads go, those of no team (a COP build's). Team slugs are lower-case
# letters, digits and hyphens, so no team's folder can take this name.
ORGANIZATION_FOLDER: Final = "_organization"
# A name part keeps letters, digits (of any script) and these; anything else becomes `_`.
SAFE_MARKS: Final = "._-"
# A name part's most bytes of UTF-8: with the id before it, a file's name stays well under the 255
# bytes ext4, APFS and NTFS allow, whatever its script (a CJK character takes three).
NAME_PART_MAX_BYTES: Final = 150
# Names Windows keeps for devices, with or without an extension (`con`, `nul.txt`).
WINDOWS_RESERVED: Final = frozenset(
    {"con", "prn", "aux", "nul", *(f"com{n}" for n in range(1, 10)), *(f"lpt{n}" for n in range(1, 10))}
)
# The name a file without one goes by.
UNNAMED: Final = "file"


class FileKind(StrEnum):
    """What a stored file is."""

    EVIDENCE = "evidence"
    UPLOAD = "upload"


@dataclass(frozen=True)
class StoredFile:
    """One stored file: what it is, where it goes in the copy, and the hash taken on arrival."""

    kind: FileKind
    id: str
    path: str  # its name in the copy
    original_name: str
    storage_key: str | None
    sha256: str
    tombstoned: bool = False


@dataclass(frozen=True)
class ReadBack:
    """What reading a stored file back found: the check, and its bytes when it could be read (a
    changed file's too, so the customer gets everything the deployment holds)."""

    check: FileCheck
    data: bytes | None = None
    found_sha256: str | None = None


def safe_part(text: str | None) -> str:
    """A name part that stays inside its folder on any file system: letters, digits and `SAFE_MARKS`
    (anything else, a slash or a NUL included, becomes `_`), no dot at either end, at most
    `NAME_PART_MAX_BYTES` bytes of UTF-8 (cut between characters), and a Windows device name
    (`WINDOWS_RESERVED`) led by `_`; `UNNAMED` when nothing is left."""
    kept = "".join(c if c.isalnum() or c in SAFE_MARKS else "_" for c in (text or ""))
    kept = re.sub(r"_+", "_", kept).strip(".")
    kept = kept.encode()[:NAME_PART_MAX_BYTES].decode(errors="ignore").rstrip(".")
    if kept.split(".", 1)[0].lower() in WINDOWS_RESERVED:
        kept = f"_{kept}"
    return kept or UNNAMED


def stored_files(db: Session, org_id: str) -> Iterator[StoredFile]:
    """The organization's evidence, by board, then its uploads; tombstoned evidence included, so a
    copy can say its file was deliberately removed."""
    teams = {w.id: w.slug for w in db.scalars(select(Workspace).where(Workspace.org_id == org_id)).all()}
    boards = {
        inv_id: (teams.get(ws_id, ""), number)
        for inv_id, ws_id, number in db.execute(
            select(Investigation.id, Investigation.workspace_id, Investigation.number).where(
                Investigation.org_id == org_id
            )
        ).all()
    }
    evidence = db.scalars(
        select(Evidence)
        .where(org_clause(METADATA.tables["evidence"], org_id))
        .order_by(Evidence.investigation_id, Evidence.created_at, Evidence.id)
    )
    for ev in evidence:
        team, number = boards[ev.investigation_id]
        folder = f"{FILES_FOLDER}/{safe_part(team)}/board-{number}"
        yield StoredFile(
            kind=FileKind.EVIDENCE,
            id=ev.id,
            path=f"{folder}/{ev.id}-{safe_part(ev.filename)}",
            original_name=ev.filename or "",
            storage_key=ev.storage_key,
            sha256=ev.sha256,
            tombstoned=ev.tombstoned_at is not None,
        )
    uploads = db.scalars(
        select(EnvUpload)
        .where(org_clause(METADATA.tables["env_uploads"], org_id))
        .order_by(EnvUpload.created_at, EnvUpload.id)
    )
    for u in uploads:
        team = teams.get(u.workspace_id, ORGANIZATION_FOLDER) if u.workspace_id else ORGANIZATION_FOLDER
        yield StoredFile(
            kind=FileKind.UPLOAD,
            id=u.id,
            path=f"{FILES_FOLDER}/{safe_part(team)}/{UPLOADS_FOLDER}/{u.id}-{safe_part(u.filename)}",
            original_name=u.filename,
            storage_key=u.storage_key,
            sha256=u.sha256,
        )


def read_back(f: StoredFile) -> ReadBack:
    """Read a stored file back against the hash taken on arrival, as the close-out's evidence index
    does (`closeout_files.check_file`)."""
    if f.tombstoned:
        return ReadBack(FileCheck.TOMBSTONED)
    if not f.storage_key:
        return ReadBack(FileCheck.MISSING)
    try:
        data = get_storage().get(f.storage_key)
    except ValueError:  # a key outside the store: no file can be there
        return ReadBack(FileCheck.MISSING)
    except OSError as exc:
        return ReadBack(FileCheck.MISSING if missing_object(exc) else FileCheck.UNREADABLE)
    found = sha256_hex(data)
    if found != f.sha256:
        return ReadBack(FileCheck.HASH_MISMATCH, data, found)
    return ReadBack(FileCheck.VERIFIED, data, found)
