"""What the close-out package's tests share (`test_closeout.py`, `test_closeout_cli.py`): reading a
package, its files and its audit entry."""

from __future__ import annotations

import csv
import hashlib
import io
import zipfile
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.core.models import AuditLog

CSV_ENCODING: Final = "utf-8-sig"
PLAYER_MISSING: Final = "The standalone replay player is not built; run the frontend build"


def unzip(data: bytes) -> zipfile.ZipFile:
    """The package in `data`."""
    return zipfile.ZipFile(io.BytesIO(data))


def csv_rows(z: zipfile.ZipFile, name: str) -> list[dict[str, str]]:
    """A CSV file of the package, row by row, keyed by its header."""
    return list(csv.DictReader(io.StringIO(z.read(name).decode(CSV_ENCODING))))


def reports(z: zipfile.ZipFile) -> set[str]:
    """The names of the files in the package's reports/ folder."""
    return {n.removeprefix("reports/") for n in z.namelist() if n.startswith("reports/")}


def sums_check_out(z: zipfile.ZipFile) -> bool:
    """Whether SHA256SUMS names every other file, each with its SHA-256, as `sha256sum -c` checks."""
    lines = [line.split("  ", 1) for line in z.read("SHA256SUMS").decode().splitlines()]
    sums = {name: digest for digest, name in lines}
    return set(sums) == set(z.namelist()) - {"SHA256SUMS"} and all(
        hashlib.sha256(z.read(name)).hexdigest() == digest for name, digest in sums.items()
    )


def closed_out(db: Session) -> AuditLog:
    """The newest `organization.closed_out` entry, freshly read."""
    db.expire_all()
    entry = db.scalar(
        select(AuditLog).where(AuditLog.action == "organization.closed_out").order_by(AuditLog.id.desc()).limit(1)
    )
    assert entry is not None  # nosec B101  # a test helper: the package was built
    return entry
