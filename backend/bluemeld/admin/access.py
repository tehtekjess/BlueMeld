"""What the admin routes share: the admin-only dependency, slugs, and reading CSV uploads."""

from __future__ import annotations

import csv
import io
import re
from collections.abc import Iterator
from typing import Final

from fastapi import Depends, UploadFile

from ..core.principal import Principal, current_principal
from ..core.scoping import require

MAX_SLUG_CHARS: Final = 80
# Spreadsheets often save CSV with a byte-order mark.
BOM: Final = "\ufeff"
# CSV line numbers count the header as line 1, so errors name the row a spreadsheet shows.
FIRST_DATA_LINE: Final = 2


def admin(p: Principal = Depends(current_principal)) -> Principal:
    """FastAPI dependency: the caller, who must be an organization admin (403 otherwise)."""
    require(p.is_admin, "Only an administrator can do this")
    return p


def slugify(s: str) -> str:
    """A URL slug: lower-case letters and digits joined by hyphens ("x" when nothing is left)."""
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:MAX_SLUG_CHARS] or "x"


def csv_text(file: UploadFile) -> str:
    """An uploaded CSV file as text (`decoded_csv`)."""
    return decoded_csv(file.file.read())


def decoded_csv(raw: bytes) -> str:
    """A CSV file's bytes as text, without a byte-order mark.

    Raises:
        UnicodeDecodeError: the file is not UTF-8 (a spreadsheet's "CSV" saved in a Windows code
            page, say). Its bytes are refused, not replaced, because a replaced character in a
            password cell would set a password nobody can type (`value_error_detail` words it).
    """
    return raw.decode("utf-8").lstrip(BOM)


def csv_rows(text: str) -> Iterator[tuple[int, dict[str, str]]]:
    """Each data row of a CSV, with its line number (`FIRST_DATA_LINE` first) and its cells by header
    name, names and cells trimmed: a header copied with spaces after the commas ("email, roles") reads
    as it would without them. A cell past the header's columns is dropped; a missing one is ""."""
    for line, row in enumerate(csv.DictReader(io.StringIO(text)), start=FIRST_DATA_LINE):
        yield line, {name.strip(): (cell or "").strip() for name, cell in row.items() if name is not None}
