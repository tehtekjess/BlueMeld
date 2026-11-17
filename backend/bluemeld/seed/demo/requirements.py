"""What Management needs to know about the intrusion: four requirements Mara set, two of them answered by
Ian."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final

from sqlalchemy.orm import Session

from ...requirements import service as requirements
from .common import Demo

# (what Management needs to know, why, the Intel cell's answer and confidence, or none)
REQUIREMENTS: Final[Sequence[tuple[str, str, tuple[str, str] | None]]] = (
    (
        "Is data leaving the network?",
        "Whether the finance director must notify the regulator within 72 hours.",
        (
            "Yes. About 412 MB of the finance share was archived on FS-01 and sent to 198.51.100.23 on 21 September. "
            "Nothing larger has left since the block.",
            "high",
        ),
    ),
    (
        "Is the actor still active?",
        "Whether to keep the finance network isolated over the weekend.",
        None,
    ),
    (
        "How did they get in?",
        "Which control to fix first.",
        ("A phishing email with a macro attachment (Invoice_4471.docm) opened on WKS-FIN-07.", "high"),
    ),
    (
        "Which accounts and hosts are affected?",
        "Which passwords to reset and which machines to rebuild.",
        None,
    ),
)


def seed_requirements(db: Session, demo: Demo) -> None:
    """Mara sets the requirements, and Ian answers two."""
    mara, ian = demo.people["mara"], demo.people["ian"]
    for text, why, answered in REQUIREMENTS:
        r = requirements.create(db, mara, text, why)
        if answered:
            requirements.answer(db, ian, r, text=answered[0], confidence=answered[1])
