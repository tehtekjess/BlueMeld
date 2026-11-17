"""MAC observables: the forms a `mac` value takes, and the form it is stored in.

A MAC address is written in pairs (`00:1A:2B:3C:4D:5E`, `00-1A-2B-3C-4D-5E`), in Cisco's dotted
quads (`001A.2B3C.4D5E`) or as bare hex (`001A2B3C4D5E`); `taxonomy.normalize` stores every form
with `mac_text`, in lower case with colons. `frontend/src/shared/observables/normalize.ts` applies
the same rule; the parity corpus (`parity_vectors.json`) checks that the two agree.
"""

from __future__ import annotations

import re
from typing import Final

MAC_FORMS: Final = re.compile(
    r"[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}|[0-9A-Fa-f]{4}(?:\.[0-9A-Fa-f]{4}){2}|[0-9A-Fa-f]{12}"
)
SEPARATORS: Final = re.compile(r"[:.-]")
PAIR_CHARS: Final = 2
PAIR_SEP: Final = ":"


def mac_text(v: str) -> str:
    """A MAC address in lower case with colons, however it was written; any other value (which
    is no MAC) in lower case, with dashes as colons."""
    if not MAC_FORMS.fullmatch(v):
        return v.lower().replace("-", PAIR_SEP)
    digits = SEPARATORS.sub("", v).lower()
    return PAIR_SEP.join(digits[i : i + PAIR_CHARS] for i in range(0, len(digits), PAIR_CHARS))
