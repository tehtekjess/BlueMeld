"""Blue team 1's questions (SPEC 2.21): thirteen on its plan, at every priority, four of them answered and one that
Mara says is not actually answered; one that tests an assumption; one Alice suggested; and a change Lee suggested to
another."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Final

from sqlalchemy.orm import Session

from ...db import utcnow
from ...plan import question_answers, question_owners
from ...plan import questions as plan
from ...plan import service as plan_top
from ...plan.models import PlanHypothesis, PlanLevel, PlanQuestion
from ...plan.question_parents import Parent
from ...plan.suggested import shown, waiting_changes
from ...requirements import service as requirements
from .common import Demo, found
from .plan import ONE_ACTOR

# The hypotheses the questions sit under, by words only that one has; and the place on the list of the requirement
# that one sits straight under.
PHISHING: Final = "a phishing attachment"
VPN: Final = "through the VPN"
TASKS: Final = "through scheduled tasks"
MOVES: Final = "with j.moreno's account"
STAGES: Final = "stages finance documents"
CONTROLS: Final = "still controls WKS-FIN-07"
TAKES: Final = "data out over HTTPS"
KERBEROASTING: Final = "by Kerberoasting"
AFFECTED: Final = 4


@dataclass(frozen=True)
class _Question:
    """A question to seed: who added it and how many hours ago, its priority and its words, what it sits under, who
    owns it, how many hours ago it last changed, Ian's answer, given then, and the assumption it was made from."""

    who: str
    hours: float
    level: str
    text: str
    under: str | int
    owner: str | None = None
    updated: float | None = None
    answer: str = ""
    tests: str | None = None


# The question whose answer Mara says doesn't answer it, why, and how many hours ago.
ARCHIVES: Final = "Are there other archives on the file servers since 21 September?"
ARCHIVES_WHY: Final = "Only FS-01 was searched, and FS-02 holds the payroll share."
ARCHIVES_WHY_HOURS: Final = 1
# The question Lee suggested a change to, the words Lee would give it, and how many hours ago.
TASKS_CREATED: Final = "Were scheduled tasks created on other workstations since 21 September?"
TASKS_SUGGESTED: Final = "Were scheduled tasks created on other workstations or servers since 21 September?"
TASKS_SUGGESTED_HOURS: Final = 0.25

# Oldest first.
QUESTIONS: Final[Sequence[_Question]] = (
    _Question(
        "ian",
        28.5,
        PlanLevel.HIGH,
        "Did anyone else open Invoice_4471.docm, or another attachment from invoices-portal.example?",
        PHISHING,
        "alice",
        24,
        "No. Only j.moreno, at 14:03 on 21 September.",
    ),
    _Question(
        "ian",
        28.25,
        PlanLevel.LOW,
        "Which other mailboxes received mail from invoices-portal.example?",
        PHISHING,
        "alice",
        0.5,
    ),
    _Question(
        "ian",
        27.5,
        PlanLevel.HIGH,
        "Did any VPN sign-in succeed from the spraying addresses?",
        VPN,
        "lee",
        5,
        "No. 1,200 attempts from four addresses, none successful.",
    ),
    # older than its hypothesis, which it was moved under
    _Question(
        "ian",
        26,
        PlanLevel.MEDIUM,
        "Is any machine calling out at regular intervals?",
        CONTROLS,
        "alice",
        25,
        "Yes: WKS-FIN-07 to 203.0.113.44, every 60 seconds.",
    ),
    _Question("mara", 19.5, PlanLevel.HIGH, TASKS_CREATED, TASKS, "lee", 0.3),
    _Question(
        "mara",
        19,
        PlanLevel.HIGH,
        "Does upd.exe on WKS-HR-02 match the loader on WKS-FIN-07?",
        TASKS,
        None,
        2,
        tests=ONE_ACTOR,
    ),
    _Question(
        "mara",
        17.5,
        PlanLevel.HIGH,
        "Where else has j.moreno's account signed in since 21 September?",
        MOVES,
        "alice",
        0.2,
    ),
    _Question(
        "ian", 17, PlanLevel.MEDIUM, "Who opened the RDP session to WKS-HR-02 from WKS-OPS-11?", MOVES, "alice", 0.7
    ),
    _Question("ian", 16.5, PlanLevel.HIGH, ARCHIVES, STAGES, "lee", 3, "No."),
    _Question(
        "mara",
        14.5,
        PlanLevel.HIGH,
        "Did anything else leave for 198.51.100.23, or for addresses like it?",
        TAKES,
        "lee",
        0.6,
    ),
    _Question(
        "ian",
        5.5,
        PlanLevel.HIGH,
        "Which accounts requested RC4 service tickets since 21 September?",
        KERBEROASTING,
        "lee",
        1,
        "WKS-FIN-03, for svc-backup and svc-sql, at 11:02 on 22 September.",
    ),
    _Question("ian", 5, PlanLevel.MEDIUM, "Have svc-backup or svc-sql signed in anywhere new?", KERBEROASTING),
    _Question(
        "mara",
        4,
        PlanLevel.MEDIUM,
        "Has every finance workstation been checked for the loader?",
        AFFECTED,
        "lee",
        0.8,
    ),
    # Alice is on the team, so it is a suggestion
    _Question("alice", 0.35, PlanLevel.LOW, "Is there outbound DNS with high-entropy names?", TAKES),
)


def seed_questions(db: Session, demo: Demo) -> None:
    """Blue team 1's questions, Alice's suggestion and Lee's suggested change."""
    ws, now = demo.ws["blue-1"], utcnow()
    parents = _parents(db, demo)
    known = {item.text: item.id for item in plan_top.known(db, ws.id)}
    for each in QUESTIONS:
        assumption = known[each.tests] if each.tests else None
        new = plan.NewQuestion(each.text, parents[each.under], each.level, assumption)
        q = plan.add(db, demo.people[each.who], ws, new)
        if each.owner:
            question_owners.set_owner(db, demo.people["lee"], ws, q, user_id=demo.users[each.owner].id)
        changed = now - timedelta(hours=each.hours if each.updated is None else each.updated)
        if each.answer:
            _answer(db, demo, q, each.answer, at=changed)
        q.created_at, q.updated_at = now - timedelta(hours=each.hours), changed
        if each.text == ARCHIVES:
            question_answers.reopen(db, demo.people["mara"], ws, q, why=ARCHIVES_WHY)
            q.reopened_at = q.updated_at = now - timedelta(hours=ARCHIVES_WHY_HOURS)
        if each.text == TASKS_CREATED:
            plan.edit(db, demo.people["lee"], ws, q, wanted=plan.Edit(text=TASKS_SUGGESTED))
            change = waiting_changes(db, PlanQuestion, [q.id])[q.id]
            change.created_at = now - timedelta(hours=TASKS_SUGGESTED_HOURS)


def _parents(db: Session, demo: Demo) -> Mapping[str | int, Parent]:
    """What the questions sit under, as QUESTIONS names it."""
    hypotheses = shown(db, PlanHypothesis, demo.ws["blue-1"].id)
    by_words = {
        words: found(next((h for h in hypotheses if words in h.text), None), f"the hypothesis “{words}”")
        for words in (PHISHING, VPN, TASKS, MOVES, STAGES, CONTROLS, TAKES, KERBEROASTING)
    }
    affected = requirements.on_list(db, demo.org.id)[AFFECTED - 1]
    return {
        **{words: Parent(hypothesis_id=h.id) for words, h in by_words.items()},
        AFFECTED: Parent(requirement_id=affected.id),
    }


def _answer(db: Session, demo: Demo, q: PlanQuestion, text: str, *, at: datetime) -> None:
    """Ian's answer to a question, given at that time."""
    given = question_answers.answer(db, demo.people["ian"], q, text)
    given.answered_at = q.answered_at = at
