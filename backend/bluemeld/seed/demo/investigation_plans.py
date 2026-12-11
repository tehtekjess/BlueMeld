"""The investigation plans of Blue team 1's questions (SPEC 2.21): the one about other archives has four technical
questions, with a source whose data is missing, every outcome and an answer; five questions have one or two; and the
rest none yet."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import timedelta
from typing import Final

from sqlalchemy.orm import Session

from ...db import utcnow
from ...plan import question_order, row_results
from ...plan import rows as plan
from ...plan.models import PlanQuestion
from ...plan.row_content import RowContent, SourceContent, StepContent
from ...plan.row_models import PlanRow, PlanStep, StepOutcome
from ...plan.suggested import shown
from .common import Demo, found
from .questions import ARCHIVES, TASKS_CREATED


@dataclass(frozen=True)
class _Result:
    """What came of a query or an action: who recorded it and how many hours ago."""

    who: str
    hours: float
    outcome: str
    note: str = ""


@dataclass(frozen=True)
class _Step:
    """A query or an action to seed, and what came of it, when anything has."""

    what: str
    looking_for: str
    result: _Result | None = None


@dataclass(frozen=True)
class _Source:
    """A source to seed, with what is missing from it."""

    name: str
    steps: Sequence[_Step]
    gap: str = ""


@dataclass(frozen=True)
class _Answer:
    """The answer to a technical question: who gave it and how many hours ago."""

    who: str
    hours: float
    text: str


@dataclass(frozen=True)
class _Row:
    """A technical question to seed: who wrote it, and its answer, when it has one."""

    who: str
    text: str
    sources: Sequence[_Source]
    why: str = ""
    ttps: Sequence[str] = ()
    answer: _Answer | None = None


_ARCHIVES: Final[Sequence[_Row]] = (
    _Row(
        "lee",
        "Which shares can every domain user write to?",
        [
            _Source(
                "File servers, hands on",
                [
                    _Step(
                        "Get-SmbShare | Get-SmbShareAccess   # run on FS-01 and FS-02",
                        "Shares where Everyone or Domain Users can change files",
                        _Result("lee", 4.5, StepOutcome.DONE, "14 shares listed"),
                    )
                ],
            )
        ],
        why="Staging needs a place the actor's account can write to.",
        answer=_Answer("lee", 4.4, "14 shares. Every user can write to three of them."),
    ),
    _Row(
        "lee",
        "Were archives or large folders created on those shares since 21 September?",
        [
            _Source(
                "EDR, file events",
                [
                    _Step(
                        'file_create path:"\\\\FS-0*\\*" ext:(rar OR 7z OR zip) since:2026-09-21',
                        "Archives in folders that users do not normally write to",
                        _Result(
                            "lee", 3.5, StepOutcome.FOUND, "3 archives in \\\\FS-01\\Finance\\tmp, written by j.moreno"
                        ),
                    ),
                    _Step(
                        'file_create path:"\\\\FS-02\\*" since:2026-09-21\n'
                        "| stats count by folder, day\n"
                        "| where count > 200",
                        "A folder that gained more than 200 files in one day",
                        _Result("lee", 0.4, StepOutcome.RUNNING),
                    ),
                ],
            ),
            _Source(
                "Windows Security log, FS-02",
                [
                    _Step(
                        'EventCode=5145 ShareName="\\\\*\\Payroll" AccessMask=0x2',
                        "Writes to the payroll share by j.moreno",
                        _Result("lee", 0.8, StepOutcome.CANT, "Nothing is logged: the client's IT will turn it on"),
                    )
                ],
                gap="File-share auditing is off",
            ),
        ],
        why="Actors usually pack files into archives before they move them.",
        ttps=["T1074.002", "T1560.001"],
    ),
    _Row(
        "alice",
        "Did one account read far more files than usual?",
        [
            _Source(
                "EDR, file events",
                [
                    _Step(
                        "file_read since:2026-09-21\n| stats count by user, hour\n| compare with the 30-day baseline",
                        "An account reading ten times its usual number of files",
                    )
                ],
            )
        ],
        ttps=["T1039"],
    ),
    _Row(
        "ian",
        "Who else ran 7z.exe on a server since 21 September?",
        [
            _Source(
                "EDR, process events",
                [
                    _Step(
                        "process image:7z.exe host:FS-02 since:2026-09-21",
                        "7z.exe run by anyone but the backup service",
                        _Result("ian", 0.6, StepOutcome.NOTHING, "FS-02 only: the backup service, at its usual times"),
                    ),
                    _Step(
                        "process image:7z.exe host:SRV-* since:2026-09-21 | stats count by host, user",
                        "7z.exe run by anyone but the backup service",
                    ),
                ],
            )
        ],
        why="The archives on FS-01 were made with a copy of 7z.exe in ProgramData.",
        ttps=["T1560.001"],
    ),
)

_BEACONING: Final[Sequence[_Row]] = (
    _Row(
        "alice",
        "Which hosts connect out at a fixed interval?",
        [
            _Source(
                "Proxy logs",
                [
                    _Step(
                        "stats count, stdev(gap) by src, dest\n| where count > 500 and stdev < 5",
                        "A source and destination with very regular gaps between calls",
                        _Result("alice", 25.6, StepOutcome.FOUND, "One pair stands out, now investigation #1"),
                    )
                ],
            )
        ],
        ttps=["T1071.001"],
        answer=_Answer("alice", 25.5, "WKS-FIN-07 to 203.0.113.44, every 60 seconds, around the clock."),
    ),
    _Row(
        "alice",
        "Does anything else talk to 203.0.113.44?",
        [
            _Source(
                "Firewall logs",
                [
                    _Step(
                        "dest=203.0.113.44 earliest=-30d | stats count by src",
                        "Any host but WKS-FIN-07",
                        _Result("alice", 25.3, StepOutcome.NOTHING, "30 days searched"),
                    )
                ],
            )
        ],
        answer=_Answer("alice", 25.2, "No other host in 30 days of firewall logs."),
    ),
)

_SIGN_INS: Final[Sequence[_Row]] = (
    _Row(
        "alice",
        "Which machines has j.moreno signed in to since 21 September?",
        [
            _Source(
                "Windows Security log, domain controllers",
                [
                    _Step(
                        "EventCode=4624 TargetUserName=j.moreno earliest=2026-09-21\n"
                        "| stats count by Workstation, LogonType",
                        "Logons to anything but WKS-FIN-07",
                        _Result("alice", 0.2, StepOutcome.RUNNING),
                    )
                ],
            )
        ],
        ttps=["T1078.002"],
    ),
    _Row(
        "lee",
        "Did j.moreno ever sign in from outside the finance network?",
        [
            _Source(
                "VPN logs",
                [
                    _Step(
                        "user=j.moreno | stats values(src_ip) by day",
                        "A source address outside 10.4.2.0/24",
                        _Result("alice", 1.2, StepOutcome.CANT, "The logs before 2 October are gone"),
                    )
                ],
                gap="Kept for 7 days only",
            )
        ],
        ttps=["T1133"],
    ),
)

_TASKS: Final[Sequence[_Row]] = (
    _Row(
        "lee",
        "Which scheduled tasks were created on workstations since 21 September?",
        [
            _Source(
                "Windows Security log, workstations",
                [
                    _Step(
                        "EventCode=4698 earliest=2026-09-21\n| stats count by host, TaskName, SubjectUserName",
                        "Tasks named like system tasks but created by a person",
                        _Result("lee", 0.3, StepOutcome.RUNNING),
                    )
                ],
            )
        ],
        ttps=["T1053.005"],
    ),
    _Row(
        "lee",
        "Does any task start a program from a folder users can write to?",
        [
            _Source(
                "EDR, process events",
                [
                    _Step(
                        "process parent:svchost.exe image:(*\\AppData\\* OR *\\ProgramData\\*) since:2026-09-21",
                        "A task that launches something from AppData or ProgramData",
                    )
                ],
            )
        ],
        ttps=["T1053.005"],
    ),
)

_EXFILTRATION: Final[Sequence[_Row]] = (
    _Row(
        "lee",
        "Which internal hosts sent more than 100 MB out in a day since 21 September?",
        [
            _Source(
                "Firewall logs",
                [
                    _Step(
                        "bytes_out > 100MB | stats sum(bytes_out) by src, dest, day",
                        "Large transfers to addresses not seen before",
                        _Result("lee", 0.6, StepOutcome.CANT, "Asked the client's IT for the archive"),
                    )
                ],
                gap="Logs older than 7 days are in cold storage",
            )
        ],
        ttps=["T1048"],
    ),
)

_MAILBOXES: Final[Sequence[_Row]] = (
    _Row(
        "alice",
        "Which mailboxes received mail from invoices-portal.example since 1 September?",
        [
            _Source(
                "Mail gateway",
                [
                    _Step(
                        "sender_domain=invoices-portal.example earliest=2026-09-01 | stats count by recipient",
                        "Recipients other than j.moreno",
                        _Result("alice", 0.5, StepOutcome.RUNNING),
                    )
                ],
            )
        ],
        ttps=["T1566.001"],
    ),
)

# The investigation plans, by words only their question has.
PLANS: Final[Mapping[str, Sequence[_Row]]] = {
    "Which other mailboxes received mail": _MAILBOXES,
    TASKS_CREATED: _TASKS,
    "Where else has j.moreno's account signed in": _SIGN_INS,
    ARCHIVES: _ARCHIVES,
    "Is any machine calling out": _BEACONING,
    "Did anything else leave for": _EXFILTRATION,
}


def seed_investigation_plans(db: Session, demo: Demo) -> None:
    """The technical questions of Blue team 1's questions, with what came of them so far."""
    questions = question_order.listed(shown(db, PlanQuestion, demo.ws["blue-1"].id))
    for words, rows in PLANS.items():
        q = found(next((q for q in questions if words in q.text), None), f"the question “{words}”")
        for row in rows:
            _seed_row(db, demo, q, row)


def _seed_row(db: Session, demo: Demo, q: PlanQuestion, new: _Row) -> None:
    ws = demo.ws["blue-1"]
    sources = tuple(
        SourceContent(s.name, s.gap, tuple(StepContent(k.what, k.looking_for) for k in s.steps)) for s in new.sources
    )
    row = plan.add(db, demo.people[new.who], ws, q, sent=RowContent(new.text, new.why, tuple(new.ttps), sources))
    steps = plan.parts_of(db, [row]).all_steps()
    for step, sent in zip(steps, (k for s in new.sources for k in s.steps), strict=True):
        if sent.result:
            _seed_result(db, demo, step, sent.result)
    if new.answer:
        _seed_answer(db, demo, row, new.answer)


def _seed_result(db: Session, demo: Demo, step: PlanStep, result: _Result) -> None:
    p, ws = demo.people[result.who], demo.ws["blue-1"]
    row_results.record(db, p, ws, step, outcome=result.outcome, note=result.note)
    step.done_at = utcnow() - timedelta(hours=result.hours)


def _seed_answer(db: Session, demo: Demo, row: PlanRow, answer: _Answer) -> None:
    row_results.answer(db, demo.people[answer.who], demo.ws["blue-1"], row, text=answer.text)
    row.answered_at = utcnow() - timedelta(hours=answer.hours)
