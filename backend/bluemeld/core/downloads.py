"""Headers for files BlueMeld hands to a browser: evidence downloads and exports.

A download's name comes from people (an uploaded file's name, a report's title), so it may hold
characters a header can't carry. `content_disposition` gives every name in two forms: a quoted
ASCII fallback (RFC 6266) and the exact name, percent-encoded as UTF-8 (RFC 5987 `filename*`).
"""

from __future__ import annotations

import re
from typing import Final
from urllib.parse import quote

# The name used when nothing printable is left of the one given.
FALLBACK_FILENAME: Final = "download"
# Characters the quoted ASCII fallback keeps; anything else becomes "_". Quotes, backslashes,
# "%" and ";" are left out because browsers disagree on how to read them inside `filename=`.
_UNSAFE_ASCII: Final = re.compile(r"[^A-Za-z0-9 ._()+,=@-]")
# C0 controls and DEL: never part of a name, and never allowed in a header.
_CONTROL: Final = re.compile(r"[\x00-\x1f\x7f]")


def content_disposition(disposition: str, filename: str) -> str:
    """A `Content-Disposition` value naming `filename`, safe to send whatever the name holds.

    Control characters become "_" in both forms; a name with nothing else in it is "download".

    Args:
        disposition: "attachment" or "inline".
        filename: The name as people wrote it.
    """
    name = _CONTROL.sub("_", filename) if _CONTROL.sub("", filename).strip() else FALLBACK_FILENAME
    fallback = _UNSAFE_ASCII.sub("_", name)
    return f"{disposition}; filename=\"{fallback}\"; filename*=UTF-8''{quote(name, safe='')}"
