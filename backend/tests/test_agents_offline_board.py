"""The offline coach reads the question and the board (SPEC 5): the question's words and values come first, then
what is missing on the board (the gap checks, at most two), the hunt's next step, and the board's newest
records; each question's placeholders are filled from the board, and a question it can't fill is passed over.
Why it asked each question is logged, and shown to the team only when the organization says so. On a small
organization whose model policy is off, with the default question bank."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.agents.models import AgentMessage
from bluemeld.agents.offline import MAX_ASKED, MAX_GAPS
from bluemeld.agents.placeholders import event_words, fill, placeholders_in, time_words, unknown_placeholders
from bluemeld.db import utcnow
from bluemeld.ttp.models import TTPReport

from agents_testkit import Team, coach_asked, coach_cards, offline_board, other_team

HOST = "WKS-OPS-11"
IP = "198.51.100.99"
NO_EVIDENCE = f"Which record shows the connection event on {HOST} at 20 Sep 10:00? It has no evidence yet."
NO_EVIDENCE_OR_TIME = f"Which record shows the connection event on {HOST}? It has no evidence yet."
NO_TIME = f"When did the connection event on {HOST} happen, and which record sets that time?"
NO_ROLE = f"What is {HOST} for? Its role on the Environment page tells you what normal looks like for it."
NO_HYPOTHESIS = (
    "What do you think is happening, in one sentence? Record it as your hypothesis, with what would prove you wrong."
)
COLLECT = "What raw record backs what you have so far? Paste or attach it, so the board has evidence to build on."
TAG = "Which hosts, accounts and addresses in your evidence matter here? Tag them so the board can link them."


@pytest.fixture
def team(app, db) -> Team:
    return other_team(app, db)


@pytest.fixture
def board(team) -> str:
    """A new board, its opening question asked."""
    return offline_board(team)


def _ask(team: Team, inv_id: str, message: str = "@coach What should I look at next?") -> list[str]:
    return coach_asked(team, inv_id, message)


def _evidence(team: Team, inv_id: str) -> str:
    card = team.lead.ok(
        "post",
        f"/v1/investigations/{inv_id}/cards",
        json={"body": f"2026-09-20T10:00:00Z proxy src={HOST} dst={IP} method=POST uri=/beacon", "kind": "excerpt"},
    )
    evidence_id: str = team.lead.ok("post", f"/v1/cards/{card['id']}/promote-evidence", json={"caption": "proxy"})["id"]
    return evidence_id


def _event(
    team: Team, inv_id: str, *, at: str | None = "2026-09-20T10:00:00Z", evidence: list[str] | None = None
) -> None:
    body: dict[str, Any] = {
        "kind": "connection",
        "source": {"type": "host", "value": HOST},
        "target": {"type": "ip", "value": IP},
        "description_analyst": f"{HOST} beacons to {IP}",
        "evidence_ids": evidence or [],
    }
    if at:
        body["occurred_at"] = at
    team.lead.ok("post", f"/v1/investigations/{inv_id}/events", json=body)


def _tag(team: Team, inv_id: str, type_: str, value: str) -> None:
    team.lead.ok("post", f"/v1/investigations/{inv_id}/observables", json={"type": type_, "value": value})


# ---- the question ---------------------------------------------------------------------------------


def test_the_words_of_the_question_decide_the_first_question(team, board):
    _tag(team, board, "ip", IP)

    asked = _ask(team, board, "@coach I think something set up persistence on a workstation. What next?")

    assert asked[0] == "Would this survive a reboot? What triggers it, and who created it?"


def test_a_value_the_question_names_fills_the_question_about_it(team, board):
    asked = _ask(team, board, "@coach What about 203.0.113.44?")

    assert asked[0] == "When did the host first talk to 203.0.113.44, and how often since? Is there a regular interval?"


def test_the_same_question_about_another_value_is_a_new_question(team, board):
    first = _ask(team, board, "@coach What about 203.0.113.44?")[0]
    second = _ask(team, board, "@coach And 203.0.113.45?")[0]

    assert second == first.replace("203.0.113.44", "203.0.113.45")


def test_a_question_with_a_placeholder_the_board_cannot_fill_is_passed_over(team, board):
    _tag(team, board, "ip", IP)  # an IP, but no host on the board

    asked = _ask(team, board, f"@coach Is {IP} C2?")

    assert "{host}" not in " ".join(asked)
    assert asked[0] == f"When did the host first talk to {IP}, and how often since? Is there a regular interval?"


def test_the_question_takes_two_questions_at_most_so_the_board_gets_a_turn(team, board):
    _evidence(team, board)  # evidence and no hypothesis: a gap

    asked = _ask(team, board, "@coach Persistence, lateral movement or exfiltration: which should I chase?")

    assert len(asked) == MAX_ASKED
    assert asked[-1] == NO_HYPOTHESIS


def test_the_coachs_own_cards_do_not_make_a_board_ready_for_a_hypothesis(team, board):
    _ask(team, board, "@coach Where do I start?")

    assert NO_HYPOTHESIS not in _ask(team, board, "@coach And now?")


# ---- the board's gaps -----------------------------------------------------------------------------


def test_an_event_without_evidence_is_asked_about(team, board):
    _tag(team, board, "host", HOST)
    _event(team, board)

    assert NO_EVIDENCE in _ask(team, board)


def test_an_event_without_a_time_is_asked_about(team, board):
    _event(team, board, at=None, evidence=[_evidence(team, board)])

    assert NO_TIME in _ask(team, board)


def test_an_event_without_a_time_never_takes_another_events_time(team, board):
    _event(team, board, evidence=[_evidence(team, board)])  # this one has a time, 20 Sep 10:00
    _event(team, board, at=None)  # this one has neither a time nor evidence

    asked = _ask(team, board)

    assert NO_EVIDENCE_OR_TIME in asked
    assert not any("at 20 Sep 10:00? It has no evidence" in q for q in asked)


def test_a_host_without_a_role_is_asked_about(team, board):
    _evidence(team, board)
    _tag(team, board, "host", HOST)

    assert NO_ROLE in _ask(team, board)


def test_a_check_that_could_not_be_run_is_asked_about(team, board):
    team.lead.ok(
        "post",
        f"/v1/investigations/{board}/checks",
        json={
            "what": "DNS lookups of the beacon domain",
            "platform": "Splunk",
            "data_source": "DNS server logs",
            "outcome": "could_not_check",
            "reason": "no_data",
        },
    )

    asked = _ask(team, board)

    assert (
        "You couldn't check Splunk DNS server logs. Which other source in the data-source catalog could answer "
        "the same question?" in asked
    )


def test_a_board_with_evidence_and_no_hypothesis_is_asked_for_one(team, board):
    _evidence(team, board)

    assert NO_HYPOTHESIS in _ask(team, board)


def test_a_draft_report_with_open_items_is_asked_about(team, board, db):
    ttp = team.lead.ok("post", f"/v1/investigations/{board}/ttp-reports", json={"attack_id": "T1071.001"})

    asked = _ask(team, board)

    assert any(q.startswith(f"{ttp['key']} still has ") and q.endswith("Which can your evidence close?") for q in asked)


def test_a_report_with_management_and_no_management_summary_is_asked_about(team, board, db: Session):
    ttp = team.lead.ok("post", f"/v1/investigations/{board}/ttp-reports", json={"attack_id": "T1071.001"})
    report = db.get(TTPReport, ttp["id"])
    assert report is not None
    report.status = "with_management"
    db.commit()

    asked = _ask(team, board)

    assert (
        "How would you tell a manager what happened, in three plain sentences? The management summary is still "
        "empty." in asked
    )


def test_no_more_than_two_questions_are_about_gaps(team, board):
    _tag(team, board, "host", HOST)
    _event(team, board)  # no evidence, and the host has no role
    _event(team, board, at=None)  # no time, no evidence

    asked = _ask(team, board)

    gaps = [q for q in asked if q in (NO_EVIDENCE, NO_EVIDENCE_OR_TIME, NO_TIME, NO_ROLE, NO_HYPOTHESIS)]
    assert len(gaps) == MAX_GAPS


# ---- the hunt's next step -------------------------------------------------------------------------


def test_a_new_board_is_asked_first_for_the_record_behind_it(team, board):
    assert coach_cards(team, board)[0]["body"].splitlines()[0] == f"- {COLLECT}"


def test_a_board_with_evidence_but_nothing_tagged_is_asked_to_tag(team, board):
    _evidence(team, board)

    assert TAG in _ask(team, board)


# ---- why it asked ---------------------------------------------------------------------------------


def test_why_it_asked_is_logged_and_kept_off_the_card(team, board, db: Session):
    _evidence(team, board)

    asked = _ask(team, board)

    db.expire_all()
    logged = db.scalars(
        select(AgentMessage).where(AgentMessage.investigation_id == board).order_by(AgentMessage.id.desc())
    ).first()
    assert logged is not None and logged.reasons is not None
    assert len(logged.reasons) == len(asked)
    assert "the board has findings but no hypothesis" in logged.reasons
    assert coach_cards(team, board)[-1]["meta"]["reasons"] is None
    entry = team.admin.ok("get", "/v1/admin/agent-log?agent=coach&limit=1")[0]
    assert entry["reasons"] == logged.reasons


def test_the_card_says_why_when_the_organization_shows_it(team, board):
    team.set_policy(settings={"coach_show_reasons": True})
    _evidence(team, board)

    asked = _ask(team, board)

    reasons = coach_cards(team, board)[-1]["meta"]["reasons"]
    assert len(reasons) == len(asked)


def test_the_reasons_setting_must_be_true_or_false(team):
    r = team.admin.put("/v1/admin/organization", json={"settings": {"coach_show_reasons": "yes"}})

    assert (r.status_code, r.json()["detail"]) == (
        422,
        "The setting that shows why the coach asked must be true or false",
    )


# ---- the bank's placeholders ----------------------------------------------------------------------


def test_the_bank_refuses_a_placeholder_the_coach_cannot_fill(team):
    items = [{"trigger_kind": "host", "question": "What does {hostname} do?", "enabled": True}]

    r = team.intel.put("/v1/intel/question-bank", json={"items": items})

    assert r.status_code == 422
    assert r.json()["detail"].startswith(
        'The coach can\'t fill {hostname} in "What does {hostname} do?". It fills {host}'
    )


@pytest.mark.parametrize(
    ("question", "values", "filled"),
    [
        ("What else ran on {host}?", {"host": HOST}, f"What else ran on {HOST}?"),
        ("Is {host} talking to {ip}?", {"host": HOST}, None),
        ("Is {host} talking to {ip}?", {"host": HOST, "ip": ""}, None),
        ("What happened next?", {}, "What happened next?"),
    ],
    ids=["filled", "one missing", "one empty", "none to fill"],
)
def test_fill(question, values, filled):
    assert fill(question, values) == filled


def test_placeholders_in_and_unknown_placeholders():
    assert placeholders_in("{host} and {ip}, then {host} again") == ["host", "ip"]
    assert unknown_placeholders("{host} on {hostname} at {when}") == ["hostname", "when"]


def test_events_and_times_as_a_question_names_them():
    at = utcnow().replace(month=9, day=21, hour=14, minute=3)

    assert time_words(at) == "21 Sep 14:03"
    assert event_words("persistence", HOST) == f"the persistence event on {HOST}"
    assert event_words("other", None) == "the event"
