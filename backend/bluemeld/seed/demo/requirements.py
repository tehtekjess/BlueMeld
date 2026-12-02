"""What Management needs to know about the intrusion: four requirements Mara set, two of them answered by
Ian for the incident and one for Blue team 1; and one Lee suggested, waiting for Mara's approval."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final

from sqlalchemy.orm import Session

from ...requirements import service as requirements
from ...requirements import suggestions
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


# Ian's answer for Blue team 1 alone, to the second requirement: what that team's hunt has shown so far.
TEAM_ANSWER: Final = (
    "On Blue team 1's hosts, yes: WKS-FIN-07 still calls 203.0.113.44 every 60 seconds. The other hosts it checked "
    "are quiet.",
    "medium",
)
# Lee's suggestion, waiting for Mara.
SUGGESTED: Final = (
    "Did the actor reach the backup server?",
    "Whether the backups can be trusted to restore the finance share.",
)


def seed_requirements(db: Session, demo: Demo) -> None:
    """Mara sets the requirements, Ian answers two for the incident and one for Blue team 1, and Lee suggests
    another."""
    mara, ian = demo.people["mara"], demo.people["ian"]
    made = []
    for text, why, answered in REQUIREMENTS:
        r = requirements.create(db, mara, text, why)
        made.append(r)
        if answered:
            requirements.answer(db, ian, r, requirements.Answer(*answered))
    team = requirements.Answer(*TEAM_ANSWER, workspace_id=demo.ws["blue-1"].id)
    requirements.answer(db, ian, made[1], team)
    suggestions.suggest(db, demo.people["lee"], *SUGGESTED)
