"""Counts in plain words, for the sentences people read: chat messages and command summaries."""

from __future__ import annotations


def plural(n: int, one: str, many: str | None = None) -> str:
    """`n` and the noun it counts: "1 event", "2 events", or with `many`, "3 audit entries"."""
    return f"{n} {one if n == 1 else (many or one + 's')}"
