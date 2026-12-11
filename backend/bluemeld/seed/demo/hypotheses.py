"""Blue team 1's hypotheses by tactic (SPEC 2.21): eight on its plan, one of them refuted; one Lee suggested; a change
Alice suggested to another; and a tactic marked as not expected."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import timedelta
from typing import Final

from sqlalchemy.orm import Session

from ...db import utcnow
from ...plan import hypotheses as plan
from ...plan import tactics
from ...plan.models import PlanHypothesis, Verdict
from ...plan.suggested import waiting_changes
from ...requirements import service as requirements
from .common import Demo


@dataclass(frozen=True)
class _Hypothesis:
    """A hypothesis to seed: who wrote it and how many hours ago, what it says, what testing has shown, and the
    requirements it supports, by their places on the list (from 1)."""

    who: str
    hours: float
    tactic: str
    text: str
    why: str
    supports: Sequence[int]
    verdict: str = Verdict.TESTING


# The hypothesis Alice suggested a change to, and the words she would give it.
MOVES: Final = "The actor moves with j.moreno's account over SMB and RDP"
MOVES_SUGGESTED: Final = "The actor moves with j.moreno's account over SMB, and over RDP from WKS-OPS-11"

# Oldest first.
HYPOTHESES: Final[Sequence[_Hypothesis]] = (
    _Hypothesis(
        "ian",
        29,
        "initial-access",
        "The actor got in through a phishing attachment opened in finance",
        "WINWORD.EXE started PowerShell on WKS-FIN-07 three minutes after the email arrived.",
        [3],
        Verdict.SUPPORTED,
    ),
    _Hypothesis(
        "ian",
        28,
        "initial-access",
        "The actor got in through the VPN with sprayed passwords",
        "Investigation\u00a0#3 found password spraying against the VPN gateway the week before.",
        [3],
        Verdict.REFUTED,
    ),
    _Hypothesis(
        "mara",
        20,
        "persistence",
        "The actor keeps a way back in through scheduled tasks",
        "The task on WKS-HR-02 starts upd.exe, which calls 203.0.113.80 every 15 minutes.",
        [2],
    ),
    _Hypothesis(
        "mara",
        18,
        "lateral-movement",
        MOVES,
        "j.moreno signed in to FS-01 over SMB; WKS-HR-02 had an RDP logon from WKS-OPS-11 before the task appeared.",
        [2, 4],
    ),
    _Hypothesis(
        "ian",
        17,
        "collection",
        "The actor stages finance documents on the file servers before taking them",
        "",
        [1],
        Verdict.SUPPORTED,
    ),
    _Hypothesis(
        "ian",
        16,
        "command-and-control",
        "The actor still controls WKS-FIN-07 from outside",
        "",
        [2],
        Verdict.SUPPORTED,
    ),
    _Hypothesis(
        "mara",
        15,
        "exfiltration",
        "The actor takes data out over HTTPS to 198.51.100.23",
        "",
        [1],
        Verdict.SUPPORTED,
    ),
    _Hypothesis(
        "ian",
        6,
        "credential-access",
        "The actor is stealing service-account passwords by Kerberoasting",
        "Investigation\u00a0#4 found RC4 service-ticket requests from WKS-FIN-03.",
        [4],
    ),
    # Lee is on the team, so it is a suggestion
    _Hypothesis(
        "lee",
        0.5,
        "discovery",
        "The actor mapped the domain from WKS-FIN-07 before moving on",
        "net group and nltest ran on WKS-FIN-07 at 15:12 on 21 September.",
        [4],
    ),
)
# How long ago Alice suggested her change.
CHANGE_MINUTES: Final = 20

# The tactic Ian marked as not expected, why, and how many hours ago.
NOT_EXPECTED: Final = "resource-development"
NOT_EXPECTED_WHY: Final = "The actor set up its servers and tools outside our network, where we have no logs."
NOT_EXPECTED_HOURS: Final = 15


def seed_hypotheses(db: Session, demo: Demo) -> None:
    """Blue team 1's hypotheses, Lee's suggestion, Alice's suggested change and the tactic that is not expected."""
    ws, now = demo.ws["blue-1"], utcnow()
    listed = [r.id for r in requirements.on_list(db, demo.org.id)]
    for each in HYPOTHESES:
        new = plan.NewHypothesis(each.tactic, each.text, each.why, [listed[n - 1] for n in each.supports])
        h = plan.add(db, demo.people[each.who], ws, new)
        if each.verdict != Verdict.TESTING:
            plan.edit(db, demo.people["ian"], ws, h, wanted=plan.Edit(verdict=each.verdict))
        if each.text == MOVES:
            _suggest_change(db, demo, h)
        h.created_at = h.updated_at = now - timedelta(hours=each.hours)
    tactics.mark_not_expected(db, demo.people["ian"], ws, NOT_EXPECTED, reason=NOT_EXPECTED_WHY)
    tactics.not_expected(db, ws.id)[NOT_EXPECTED].marked_at = now - timedelta(hours=NOT_EXPECTED_HOURS)


def _suggest_change(db: Session, demo: Demo, h: PlanHypothesis) -> None:
    """Alice suggests other words for a hypothesis."""
    plan.edit(db, demo.people["alice"], demo.ws["blue-1"], h, wanted=plan.Edit(text=MOVES_SUGGESTED))
    waiting_changes(db, PlanHypothesis, [h.id])[h.id].created_at = utcnow() - timedelta(minutes=CHANGE_MINUTES)
