"""Optional regex-based PII redaction before any model call; the mapping stays server-side so
coach output can be un-redacted before it is posted."""

from __future__ import annotations

import re
from collections.abc import Callable

PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("EMAIL", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")),
    ("PHONE", re.compile(r"(?<!\d)(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}(?!\d)")),
    ("SSN", re.compile(r"\b\d{3}-\d{2}-\d{4}\b")),
    ("CARD", re.compile(r"\b(?:\d[ -]?){13,16}\b")),
]


class Redactor:
    """Swaps personal data for tokens (`<EMAIL_1>`) on the way to a model and back on the way out.

    One redactor serves one conversation: the same value always gets the same token. Disabled,
    it passes text through unchanged."""

    def __init__(self, enabled: bool) -> None:
        self.enabled = enabled
        self.mapping: dict[str, str] = {}
        self._reverse: dict[str, str] = {}

    def redact(self, text: str) -> str:
        """Replace every email, phone, SSN and card number with its token."""
        if not self.enabled or not text:
            return text

        def sub(kind: str) -> Callable[[re.Match[str]], str]:
            def f(m: re.Match[str]) -> str:
                v = m.group(0)
                if v not in self._reverse:
                    token = f"<{kind}_{len(self.mapping) + 1}>"
                    self.mapping[token] = v
                    self._reverse[v] = token
                return self._reverse[v]

            return f

        for kind, rx in PATTERNS:
            text = rx.sub(sub(kind), text)
        return text

    def restore(self, text: str) -> str:
        """Put the original values back in place of their tokens."""
        if not self.enabled:
            return text
        for token, v in self.mapping.items():
            text = text.replace(token, v)
        return text
