"""The close-out package's pieces that need no database (`incident/closeout_files.py`, `storage.py`):
CSV cells a spreadsheet would run guarded with an apostrophe, a file encoded and hashed as it is
written (a CSV's byte-order mark once), and a failed read told apart from a missing object."""

from __future__ import annotations

import hashlib
import io

import pytest

from bluemeld.incident.closeout_files import CSV_ENCODING, GuardedCsv
from bluemeld.incident.package import Entry
from bluemeld.storage import StorageReadError, missing_object

pytestmark = pytest.mark.unit

BOM = "﻿"


def _csv(header: tuple[str, ...], *rows: tuple[str | int | None, ...]) -> str:
    out = io.StringIO()
    file = GuardedCsv(out, header)
    for row in rows:
        file.row(row)
    return out.getvalue()


@pytest.mark.parametrize(
    "value",
    ['=HYPERLINK("http://x")', "+1", "-encodedcommand", "@SUM(A1)", "\tcmd", "\rcmd"],
    ids=["equals", "plus", "minus", "at", "tab", "carriage-return"],
)
def test_a_cell_a_spreadsheet_would_run_starts_with_an_apostrophe(value):
    text = _csv(("cell",), (value,))

    assert text.split("\n", 1)[1].strip('"\n').startswith("'")


@pytest.mark.parametrize(
    ("value", "cell"),
    [("plain text", "plain text"), ("a=b", "a=b"), (None, ""), (3, "3")],
    ids=["text", "formula-sign-inside", "none", "number"],
)
def test_other_cells_are_written_as_they_are(value, cell):
    text = _csv(("cell", "next"), (value, "x"))

    assert text == f"cell,next\n{cell},x\n"


def test_an_entry_writes_a_byte_order_mark_once_and_hashes_what_it_writes():
    raw = io.BytesIO()
    entry = Entry(raw, CSV_ENCODING)

    entry.write("a,b\n")
    entry.write("é,x\n")

    assert raw.getvalue() == f"{BOM}a,b\né,x\n".encode()
    assert entry.sha256() == hashlib.sha256(raw.getvalue()).hexdigest()


class _S3Answer(Exception):
    """An S3 client error: the store's answer, with its error code."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.response = {"Error": {"Code": code}}


def _s3_read_error(code: str) -> StorageReadError:
    error = StorageReadError("key")
    error.__cause__ = _S3Answer(code)
    return error


@pytest.mark.parametrize(
    ("error", "missing"),
    [
        (FileNotFoundError("key"), True),
        (_s3_read_error("NoSuchKey"), True),
        (_s3_read_error("SlowDown"), False),
        (_s3_read_error("AccessDenied"), False),
        (StorageReadError("no answer"), False),
        (PermissionError("denied"), False),
    ],
    ids=["no-local-file", "s3-no-such-key", "s3-throttled", "s3-refused", "no-answer", "permission"],
)
def test_only_a_store_that_says_there_is_no_object_counts_as_missing(error, missing):
    assert missing_object(error) is missing
