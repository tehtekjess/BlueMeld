"""A zip being written for the customer, file by file, with a `SHA256SUMS` over everything in it: the
close-out package (`closeout.py`), the organization's data (`org_data.py`) and the handover
(`handover.py`) are written with it.

Each file is written into the zip as it is built and hashed on the way, so a large one never sits
whole in memory.
"""

from __future__ import annotations

import codecs
import hashlib
import io
import zipfile
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import IO, Final

SUMS_FILE: Final = "SHA256SUMS"
TEXT_ENCODING: Final = "utf-8"


class Entry:
    """One file being written into the zip: text is encoded as it comes (a CSV's byte-order mark
    once, at the start), and every byte is hashed on the way, for `SHA256SUMS`."""

    def __init__(self, raw: IO[bytes], encoding: str = TEXT_ENCODING) -> None:
        self._raw = raw
        self._encoder = codecs.getincrementalencoder(encoding)()
        self._digest = hashlib.sha256()

    def write_bytes(self, data: bytes) -> None:
        """Write bytes as they are."""
        self._raw.write(data)
        self._digest.update(data)

    def write(self, text: str, /) -> int:
        """Write text, encoded."""
        self.write_bytes(self._encoder.encode(text))
        return len(text)

    def sha256(self) -> str:
        """The SHA-256 of everything written so far, as lowercase hex."""
        return self._digest.hexdigest()


@dataclass
class ZipPackage:
    """The zip being written, with the SHA-256 of each file put in it, for `SHA256SUMS`."""

    zip: zipfile.ZipFile
    sums: list[str] = field(default_factory=list)

    @contextmanager
    def entry(self, name: str, encoding: str = TEXT_ENCODING) -> Iterator[Entry]:
        """Write one file as it is built, and note its hash once it is whole."""
        with self.zip.open(name, "w") as raw:
            entry = Entry(raw, encoding)
            yield entry
        self.sums.append(f"{entry.sha256()}  {name}\n")

    def add(self, name: str, data: bytes) -> None:
        """Write one file that is already built."""
        with self.entry(name) as entry:
            entry.write_bytes(data)

    def add_sums(self) -> None:
        """Write `SHA256SUMS`, which `sha256sum -c` reads, over every file written before it."""
        self.zip.writestr(SUMS_FILE, "".join(self.sums))


class DigestingWriter(io.RawIOBase):
    """A write-only stream that passes what is written on to `out` and keeps its SHA-256 and size.

    It can't seek, so zipfile writes the archive in one pass, as it does to a pipe, and the digest
    is the archive's own: the receipt the operator gives the customer."""

    def __init__(self, out: IO[bytes]) -> None:
        super().__init__()
        self._out = out
        self._sha = hashlib.sha256()
        self.size = 0

    def writable(self) -> bool:
        """It is written to."""
        return True

    def write(self, data: bytes | bytearray | memoryview, /) -> int:  # type: ignore[override]  # bytes-like only
        """Pass the bytes on, counting and hashing them."""
        chunk = bytes(data)
        self._sha.update(chunk)
        self._out.write(chunk)
        self.size += len(chunk)
        return len(chunk)

    def flush(self) -> None:
        """Flush the stream the bytes go to."""
        self._out.flush()

    def hexdigest(self) -> str:
        """The SHA-256 of everything written so far, in hex."""
        return self._sha.hexdigest()
