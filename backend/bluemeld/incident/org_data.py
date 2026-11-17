"""An organization's data as open files (SPEC 4.17): one JSON file per table, every stored file under a
readable name (`org_files.py`), a manifest, a README, and `SHA256SUMS`, in one zip.

The Admin organization export writes it on its own (`write_org_export`); the customer's handover
(`handover.py`) writes the same files and adds the close-out package. Every table an organization's
rows are in is reached through `org_rows.py`; credentials never are (`credentials.py`). Every stored
file is read back against its hash, and one that is missing or changed is listed in the manifest,
never skipped. It is written as it is read, one table or file in memory at a time.
"""

from __future__ import annotations

import json
import zipfile
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, BinaryIO, Final

from sqlalchemy import Table
from sqlalchemy.orm import Session

from .. import __version__
from ..core.models import Organization
from ..db import utcnow
from ..models import METADATA
from ..serialize import iso
from .archive import ArchiveState, archive_state
from .closeout import COMMAND_LINE_ARCHIVER
from .closeout_files import FileCheck
from .credentials import CREDENTIAL_COLUMNS, LEFT_OUT_TABLES, without_credentials
from .org_files import StoredFile, read_back, stored_files
from .org_rows import SERVER_TABLES, SHARED_TABLES, org_tables, rows_of
from .package import ZipPackage

TABLES_FOLDER: Final = "tables"
MANIFEST_FILE: Final = "manifest.json"
README_FILE: Final = "README.txt"
# What reading a file back may find that puts it in the copy.
READ: Final = frozenset({FileCheck.VERIFIED, FileCheck.HASH_MISMATCH})
# Rows read from the database at a time while a table is written.
ROWS_PER_BATCH: Final = 500
# The README's account of each part of a copy, in its columns; a copy lists the parts it holds.
README_TABLES: Final = """\
tables/<table>.json   One file per table: a list of rows, each an object of column and value. Times
                      are ISO 8601, in UTC. Ids tie rows together: a row's workspace_id is the id of
                      a row in tables/workspaces.json, its investigation_id one in
                      tables/investigations.json, and so on. A board is an investigation."""
README_FILES: Final = """\
files/                Every stored file: files/<team>/board-<n>/<evidence id>-<name> is evidence of
                      board n of a team (its row is in tables/evidence.json, with its SHA-256);
                      files/<team>/uploads/<upload id>-<name> is an asset list or network diagram a
                      team uploaded (tables/env_uploads.json), and files/_organization/uploads/ holds
                      the organization's own."""
README_MANIFEST_WITH_FILES: Final = """\
manifest.json         Every table with its number of rows; every file in files/ with its size,
                      SHA-256 and what reading it back found ("verified", or "hash mismatch": the
                      stored file differs from the hash taken when it arrived, and found_sha256 is
                      what it is now); and every file not here, with why ("missing": no file is
                      stored, "unreadable": the store failed to return it, so building the copy again
                      may read it, "tombstoned": deliberately removed)."""
README_MANIFEST_WITHOUT_FILES: Final = """\
manifest.json         Every table with its number of rows. This export holds no files: the rows of
                      tables/evidence.json and tables/env_uploads.json name them, with their SHA-256."""
README_HEADING: Final = "What each part is\n-----------------"
README_LEFT_OUT: Final = """\
SHA256SUMS            The SHA-256 of every other file. Check them with: sha256sum -c SHA256SUMS

Left out
--------
Credentials: password hashes, service accounts' secrets, and webhooks' secrets and URLs. Sessions,
sign-ins in progress and the server's job queue. People's profile pictures. And the MITRE ATT&CK
catalog (techniques, tactics), which every organization on the server shares and which is public at
https://attack.mitre.org.
"""


@dataclass(frozen=True)
class DataCounts:
    """What a copy holds: tables and rows, files, and the files it could not take as they arrived."""

    tables: int
    rows: int
    files: int
    files_missing: int
    files_unreadable: int
    files_hash_mismatch: int


@dataclass
class _Manifest:
    """The manifest as it is built: row counts, the files in the copy, and those not in it."""

    tables: dict[str, int] = field(default_factory=dict)
    files: list[dict[str, Any]] = field(default_factory=list)
    not_included: list[dict[str, Any]] = field(default_factory=list)

    def count(self, check: FileCheck) -> int:
        """How many files reading back found `check` for."""
        return sum(1 for f in [*self.files, *self.not_included] if f["status"] == check)


def _json_value(value: object) -> str:
    """A column value JSON has no type for: a time as the API writes it, anything else as text."""
    return iso(value) if isinstance(value, datetime) else str(value)


def copied_tables() -> list[Table]:
    """The tables a copy holds, by name: every table an organization's rows are in but those holding
    credentials or the server's own state."""
    return sorted((t for t in org_tables() if t.name not in LEFT_OUT_TABLES), key=lambda t: t.name)


def _write_table(db: Session, org_id: str, table: Table, package: ZipPackage) -> int:
    """Write the organization's rows of one table as a JSON list, a batch of rows at a time (a version's
    snapshot, a COP release's or the audit log can be large); returns how many."""
    stmt = rows_of(table, org_id).order_by(*table.primary_key.columns).execution_options(yield_per=ROWS_PER_BATCH)
    count = 0
    with package.entry(f"{TABLES_FOLDER}/{table.name}.json") as out:
        out.write("[")
        for row in db.execute(stmt).mappings():
            out.write(("," if count else "") + "\n")
            out.write(json.dumps(without_credentials(table.name, dict(row)), default=_json_value, indent=1))
            count += 1
        out.write("\n]\n" if count else "]\n")
    return count


def _write_tables(db: Session, org_id: str, package: ZipPackage, manifest: _Manifest) -> None:
    for table in copied_tables():
        manifest.tables[table.name] = _write_table(db, org_id, table, package)


def _file_entry(f: StoredFile) -> dict[str, Any]:
    return {"kind": f.kind, "id": f.id, "original_name": f.original_name, "sha256": f.sha256}


def _write_files(db: Session, org_id: str, package: ZipPackage, manifest: _Manifest) -> None:
    for f in stored_files(db, org_id):
        found = read_back(f)
        if found.check not in READ or found.data is None:
            manifest.not_included.append({**_file_entry(f), "status": found.check})
            continue
        package.add(f.path, found.data)
        entry = {"path": f.path, **_file_entry(f), "size": len(found.data), "status": found.check}
        if found.check == FileCheck.HASH_MISMATCH:
            entry["found_sha256"] = found.found_sha256
        manifest.files.append(entry)


def write_org_data(db: Session, org: Organization, package: ZipPackage, *, include_files: bool) -> DataCounts:
    """Write the organization's tables, its stored files (unless `include_files` is false) and the
    manifest into `package`; returns what they hold."""
    manifest = _Manifest()
    _write_tables(db, org.id, package, manifest)
    if include_files:
        _write_files(db, org.id, package, manifest)
    document = {
        "organization": {"id": org.id, "name": org.name, "slug": org.slug},
        "built_at": iso(utcnow()),
        "bluemeld_version": __version__,
        "files_included": include_files,
        "tables": manifest.tables,
        "files": manifest.files,
        "not_included": manifest.not_included,
        "left_out": {
            "tables": sorted({*LEFT_OUT_TABLES, *SHARED_TABLES, *SERVER_TABLES} & set(METADATA.tables)),
            "columns": {table: list(columns) for table, columns in CREDENTIAL_COLUMNS.items()},
        },
    }
    package.add(MANIFEST_FILE, json.dumps(document, indent=1, ensure_ascii=False).encode())
    return DataCounts(
        tables=len(manifest.tables),
        rows=sum(manifest.tables.values()),
        files=len(manifest.files),
        files_missing=manifest.count(FileCheck.MISSING),
        files_unreadable=manifest.count(FileCheck.UNREADABLE),
        files_hash_mismatch=manifest.count(FileCheck.HASH_MISMATCH),
    )


def layout(*, files_included: bool) -> list[str]:
    """The README's account of the parts `write_org_data` writes, as the copy holds them."""
    if not files_included:
        return [README_TABLES, README_MANIFEST_WITHOUT_FILES]
    return [README_TABLES, README_FILES, README_MANIFEST_WITH_FILES]


def archived_line(state: ArchiveState) -> str:
    """Whether the incident was archived when a copy was built, and when and by whom: a copy is final
    only if it was (SPEC 2.20)."""
    if state["archived_at"] is None:
        return "no: the incident was live, so its data may have changed since; archive it and build this copy again"
    return f"{state['archived_at']}, by {state['archived_by_name'] or COMMAND_LINE_ARCHIVER}"


def readme(org: Organization, title: str, parts: Sequence[str], archived: ArchiveState) -> bytes:
    """A copy's README: what it is, the incident, when it was built and whether the incident was
    archived then, what each of its parts is (`parts`, from `layout` and any the copy adds, in the same
    columns), and what is left out."""
    lines = [
        title,
        "=" * len(title),
        "",
        f"Incident:            {org.name} ({org.slug})",
        f"Built at:            {iso(utcnow())}",
        f"BlueMeld version:  {__version__}",
        f"Archived:            {archived_line(archived)}",
        "",
        README_HEADING,
        *parts,
        README_LEFT_OUT,
    ]
    return "\n".join(lines).encode()


def write_org_export(db: Session, org: Organization, out: BinaryIO, *, include_files: bool) -> DataCounts:
    """Write the Admin organization export to `out` as a zip: `write_org_data`, a README and
    `SHA256SUMS`. Give it a file, not a buffer: it is written as it is read."""
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        package = ZipPackage(z)
        counts = write_org_data(db, org, package, include_files=include_files)
        parts = layout(files_included=include_files)
        package.add(README_FILE, readme(org, "BlueMeld organization export", parts, archive_state(db, org)))
        package.add_sums()
    return counts
