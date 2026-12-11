"""Which of Blue team 1's investigations work its questions (SPEC 2.21): four of them do, one of its questions is worked
in two, and the RDP logon, which nobody has linked, is left for someone to."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ...boards.models import Investigation
from ...core.models import Workspace
from ...plan import links
from ...plan.models import PlanQuestion
from ...plan.suggested import shown
from .common import Demo, found

# The investigations, by words only their titles have.
BEACONING: Final = "Finance workstation beaconing"
TASK: Final = "Suspicious scheduled task"
SPRAYING: Final = "Password spraying"
KERBEROASTING: Final = "Kerberoasting from"

# (who linked them, the question, the investigations that work it)
LINKS: Final[Sequence[tuple[str, str, Sequence[str]]]] = (
    ("alice", "Is any machine calling out at regular intervals?", (BEACONING,)),
    ("alice", "Where else has j.moreno's account signed in since 21 September?", (BEACONING,)),
    ("lee", "Are there other archives on the file servers since 21 September?", (BEACONING,)),
    ("lee", "Did anything else leave for 198.51.100.23, or for addresses like it?", (BEACONING,)),
    ("lee", "Did any VPN sign-in succeed from the spraying addresses?", (SPRAYING,)),
    ("alice", "Were scheduled tasks created on other workstations since 21 September?", (TASK,)),
    ("alice", "Does upd.exe on WKS-HR-02 match the loader on WKS-FIN-07?", (BEACONING, TASK)),
    ("ian", "Which accounts requested RC4 service tickets since 21 September?", (KERBEROASTING,)),
)


def seed_plan_links(db: Session, demo: Demo) -> None:
    """Link Blue team 1's questions to the investigations that work them."""
    ws = demo.ws["blue-1"]
    questions = {q.text: q for q in shown(db, PlanQuestion, ws.id)}
    for who, text, titles in LINKS:
        question = found(questions.get(text), f"the question “{text}”")
        change = links.Change.of(add=[_titled(db, ws, title).id for title in titles])
        links.change_for_question(db, demo.people[who], ws, question, change=change)


def _titled(db: Session, ws: Workspace, title: str) -> Investigation:
    """The team's investigation whose title starts so."""
    named = select(Investigation).where(
        Investigation.workspace_id == ws.id, Investigation.title.startswith(title, autoescape=True)
    )
    return found(db.scalars(named).first(), f"the investigation “{title}”")
