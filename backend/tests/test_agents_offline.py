"""The offline coach: without a model, it asks questions from the Intel cell's question
bank that fit what is on the board, never repeating one; for a TTP review, the report's open
template items. On a small organization whose model policy is off."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest

from bluemeld.agents import offline_signals
from bluemeld.agents.offline import LAST_RESORT, NOTHING_MISSING
from bluemeld.db import utcnow

from agents_testkit import Team, other_team
from conftest import run_jobs
from helpers import new_board

HOST = "What else ran on this host that hour?"
DOMAIN = "When was the domain registered?"
IP_INTERNAL = "Should these two hosts talk to each other at all?"
IP_EXTERNAL = "Who else talks to this address?"
URL = "What did the URL serve?"
PERSISTENCE = "What starts this at boot?"
DISCOVERY = "Which technique fits what you see?"
VERIFY = "Does your evidence show each part the technique requires?"
CHANGE = "What made you change your hypothesis?"
REPORT = "What would a reader need to follow your report?"
BANK = {
    "host": HOST,
    "domain": DOMAIN,
    "ip (internal)": IP_INTERNAL,
    "ip (external)": IP_EXTERNAL,
    "url": URL,
    "behavior: persistence-like": PERSISTENCE,
    "behavior: lateral-like": "Which account moved between the hosts?",
    "behavior: execution-like": "What was the parent process?",
    "behavior: exfil-like": "How much data left, and to where?",
    "hypothesis-change": CHANGE,
    "ttp-discovery": DISCOVERY,
    "ttp-verify": VERIFY,
    "report": REPORT,
}


@pytest.fixture
def team(app, db):
    return other_team(app, db)


@pytest.fixture
def board(team):
    """A new board, its opening question asked from the default bank, then the test's bank set."""
    inv = team.lead.ok("post", f"/v1/workspaces/{team.ws_id}/investigations", json={"title": "Odd outbound traffic"})
    run_jobs()
    _set_bank(team, BANK)
    inv_id: str = inv["investigation"]["id"]
    return inv_id


def _set_bank(team: Team, questions: dict[str, str], disabled: tuple[str, ...] = ()) -> None:
    items = [{"trigger_kind": k, "question": q, "enabled": q not in disabled} for k, q in questions.items()]
    team.intel.ok("put", "/v1/intel/question-bank", json={"items": items})


def _coach_says(team: Team, inv_id: str) -> str:
    """Ask the coach on the board and return its answer."""
    team.lead.ok("post", f"/v1/investigations/{inv_id}/coach", json={"message": "What should I look at next?"})
    run_jobs()
    cards = [c for c in team.lead.ok("get", f"/v1/investigations/{inv_id}/cards") if c["kind"] == "coach"]
    body: str = cards[-1]["body"]
    return body


def _tag(team: Team, inv_id: str, type_: str, value: str) -> Any:
    return team.lead.ok("post", f"/v1/investigations/{inv_id}/observables", json={"type": type_, "value": value})


def _bullets(*questions: str) -> str:
    return "\n".join(f"- {q}" for q in questions)


# ---- what fits the board --------------------------------------------------------------------


def test_new_board_with_nothing_tagged_is_asked_about_hosts_and_techniques(team):
    _set_bank(team, BANK)

    inv = team.lead.ok("post", f"/v1/workspaces/{team.ws_id}/investigations", json={"title": "Odd outbound traffic"})
    run_jobs()

    cards = team.lead.ok("get", f"/v1/investigations/{inv['investigation']['id']}/cards")
    assert [c["body"] for c in cards if c["kind"] == "coach"] == [_bullets(HOST, DISCOVERY)]


@pytest.mark.parametrize(
    ("type_", "value", "question"),
    [
        ("host", "WKS-HR-02", HOST),
        ("domain", "tx.example-cdn.net", DOMAIN),
        ("ip", "10.4.2.17", IP_INTERNAL),
        ("ip", "203.0.113.80", IP_EXTERNAL),
        ("ip", "2001:db8::80", IP_EXTERNAL),
        ("ip", "fd00::17", IP_INTERNAL),
    ],
    ids=["host", "domain", "internal-ip", "external-ip", "external-ipv6", "internal-ipv6"],
)
def test_tagged_observable_decides_the_question(team, board, type_, value, question):
    _tag(team, board, type_, value)

    assert _coach_says(team, board) == _bullets(question, DISCOVERY)


@pytest.mark.regression
@pytest.mark.parametrize(
    ("value", "question"),
    [
        ("10.4.2.0/24", IP_INTERNAL),
        ("fd00:4::/64", IP_INTERNAL),
        ("203.0.113.0/24", IP_EXTERNAL),
        ("10.0.0.0/7", IP_EXTERNAL),  # runs past 10.255.255.255 into outside space
    ],
    ids=["internal-range", "internal-ipv6-range", "external-range", "range-leaving-internal-space"],
)
def test_a_tagged_range_is_asked_about_by_where_it_lies(team, board, value, question):
    """Regression for KD-6: an internal range tagged as an IP (10.4.2.0/24) was asked about as an
    outside address."""
    _tag(team, board, "ip", value)

    assert _coach_says(team, board) == _bullets(question, DISCOVERY)


def test_only_the_four_latest_observables_count(team, board):
    _set_bank(team, {"url": URL, "domain": DOMAIN, "ttp-discovery": DISCOVERY})
    _tag(team, board, "url", "https://tx.example-cdn.net/a.js")  # the fifth latest
    _tag(team, board, "domain", "tx.example-cdn.net")  # the fourth latest
    _tag(team, board, "host", "WKS-HR-02")
    _tag(team, board, "ip", "10.4.2.17")
    _tag(team, board, "ip", "203.0.113.80")

    assert _coach_says(team, board) == _bullets(DOMAIN, DISCOVERY)


def test_coach_asks_three_questions_at_most(team, board):
    _tag(team, board, "domain", "tx.example-cdn.net")
    _tag(team, board, "host", "WKS-HR-02")
    _tag(team, board, "ip", "203.0.113.80")

    assert _coach_says(team, board) == _bullets(IP_EXTERNAL, HOST, DOMAIN)


@pytest.mark.parametrize(
    ("kind", "question"),
    [
        ("persistence", PERSISTENCE),
        ("movement", BANK["behavior: lateral-like"]),
        ("execution", BANK["behavior: execution-like"]),
        ("exfil", BANK["behavior: exfil-like"]),
    ],
    ids=["persistence", "movement", "execution", "exfil"],
)
def test_event_behaviour_decides_the_question(team, board, kind, question):
    team.lead.ok("post", f"/v1/investigations/{board}/events", json={"kind": kind, "description_analyst": "seen"})

    assert _coach_says(team, board) == _bullets(question, DISCOVERY)


def test_event_without_a_behaviour_asks_nothing_about_it(team, board):
    team.lead.ok(
        "post", f"/v1/investigations/{board}/events", json={"kind": "discovery", "description_analyst": "seen"}
    )

    assert _coach_says(team, board) == _bullets(DISCOVERY)


FIRST_HYPOTHESIS = ("A phishing mail delivered it",)
SECOND_HYPOTHESIS = (*FIRST_HYPOTHESIS, "Someone ran it from a USB stick")


def _hypothesize(team: Team, inv_id: str, texts: tuple[str, ...]) -> None:
    for text in texts:
        team.lead.ok("post", f"/v1/investigations/{inv_id}/hypotheses", json={"text": text})


@pytest.mark.parametrize(
    ("hypotheses", "later", "changed"),
    [
        (SECOND_HYPOTHESIS, timedelta(0), True),
        (FIRST_HYPOTHESIS, timedelta(0), False),
        (SECOND_HYPOTHESIS, timedelta(hours=1, minutes=59), True),
        (SECOND_HYPOTHESIS, timedelta(hours=2, minutes=1), False),
    ],
    ids=["second-just-now", "only-one", "second-just-under-two-hours-ago", "second-over-two-hours-ago"],
)
def test_recent_change_of_hypothesis_is_asked_about_first(monkeypatch, team, board, hypotheses, later, changed):
    _hypothesize(team, board, hypotheses)
    monkeypatch.setattr(offline_signals, "utcnow", lambda: utcnow() + later)

    answer = _coach_says(team, board)

    assert answer.startswith(f"- {CHANGE}") is changed


def test_board_with_a_ttp_report_is_asked_to_verify_it(team, board):
    team.lead.ok("post", f"/v1/investigations/{board}/ttp-reports", json={"attack_id": "T1071.001"})

    assert _coach_says(team, board) == _bullets(VERIFY)


def test_disabled_questions_are_not_asked(team, board):
    _set_bank(team, {"ttp-discovery": DISCOVERY, "report": REPORT}, disabled=(DISCOVERY,))

    assert _coach_says(team, board) == _bullets(REPORT)


# ---- never repeating ------------------------------------------------------------------------


def test_coach_never_repeats_itself_and_falls_back_to_general_questions(team, board):
    _set_bank(team, {"ttp-discovery": DISCOVERY, "report": REPORT, "host": HOST})
    _coach_says(team, board)

    assert _coach_says(team, board) == _bullets(REPORT, HOST)


def test_coach_with_nothing_left_to_ask_asks_about_the_latest_evidence(team, board):
    _set_bank(team, {"ttp-discovery": DISCOVERY, "report": REPORT})
    _coach_says(team, board)
    _coach_says(team, board)

    assert _coach_says(team, board) == LAST_RESORT


# ---- reviewing a TTP report -----------------------------------------------------------------


def _review(team: Team, inv_id: str, ttp_id: str) -> str:
    team.lead.ok("post", f"/v1/ttp-reports/{ttp_id}/coach-review")
    run_jobs()
    cards = [c for c in team.lead.ok("get", f"/v1/investigations/{inv_id}/cards") if c["kind"] == "coach"]
    body: str = cards[-1]["body"]
    return body


def test_review_lists_at_most_eight_open_template_items(team, board):
    ttp = team.lead.ok("post", f"/v1/investigations/{board}/ttp-reports", json={"attack_id": "T1071.001"})

    answer = _review(team, board, ttp["id"])

    lines = answer.splitlines()
    assert lines[0] == "Rubric check (question bank):"
    assert len(lines) == 9 and all(line.startswith("- ") for line in lines[1:])


def test_review_of_a_complete_report_finds_nothing_missing(team):
    b = new_board(team.lead, team.ws_id)
    team.lead.ok("patch", f"/v1/ttp-reports/{b['ttp']['id']}", json={"attack_id": "T1110"})
    team.lead.ok(
        "put",
        f"/v1/ttp-reports/{b['ttp']['id']}/systems",
        json={
            "systems": [
                {"type": "host", "value": "WKS-OPS-11", "role": "source"},
                {"type": "ip", "value": "198.51.100.99", "role": "target"},
                {"type": "host", "value": "DC-01", "role": "affected"},
            ]
        },
    )

    assert _review(team, b["id"], b["ttp"]["id"]) == NOTHING_MISSING
