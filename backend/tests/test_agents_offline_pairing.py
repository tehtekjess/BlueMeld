"""The offline coach never pairs values that don't belong together (SPEC 5): a question about a host takes that
host's own event time, never another's, and never an address it didn't talk to; a question about an event takes
only that event's values. Also: a misspelt placeholder is refused, a multi-line bank question isn't asked twice,
and the board's hosts are looked up in a fixed number of queries however many there are."""

from __future__ import annotations

import pytest
from sqlalchemy.orm import Session

from bluemeld.agents.models import CoachTrigger
from bluemeld.agents.offline import NOTHING_MISSING, NOTHING_MISSING_REASON, offline_questions
from bluemeld.agents.placeholders import fill_from
from bluemeld.boards.models import Investigation

from agents_testkit import Team, coach_asked, coach_cards, offline_board, other_team
from helpers import count_queries

HOST = "WKS-OPS-11"
OTHER_HOST = "WKS-OPS-12"
IP = "198.51.100.99"
EVENT_TIME = "20 Sep 10:00"
ASKS = 4


@pytest.fixture
def team(app, db) -> Team:
    return other_team(app, db)


def _asked_many(team: Team, inv_id: str, message: str) -> list[str]:
    """Every question the coach asks over a few answers (each asks new ones)."""
    return [q for _ in range(ASKS) for q in coach_asked(team, inv_id, message)]


def _tag(team: Team, inv_id: str, type_: str, value: str) -> None:
    team.lead.ok("post", f"/v1/investigations/{inv_id}/observables", json={"type": type_, "value": value})


def _connection(team: Team, inv_id: str) -> None:
    """HOST connected to IP at 20 Sep 10:00, with evidence."""
    card = team.lead.ok(
        "post",
        f"/v1/investigations/{inv_id}/cards",
        json={"body": f"2026-09-20T10:00:00Z proxy src={HOST} dst={IP} uri=/beacon", "kind": "excerpt"},
    )
    evidence = team.lead.ok("post", f"/v1/cards/{card['id']}/promote-evidence", json={"caption": "proxy"})["id"]
    team.lead.ok(
        "post",
        f"/v1/investigations/{inv_id}/events",
        json={
            "kind": "connection",
            "source": {"type": "host", "value": HOST},
            "target": {"type": "ip", "value": IP},
            "occurred_at": "2026-09-20T10:00:00Z",
            "evidence_ids": [evidence],
        },
    )
    team.lead.ok(
        "post", f"/v1/investigations/{inv_id}/hypotheses", json={"text": f"{HOST} beacons to a C2 server at {IP}"}
    )


def _pairs_wrongly(question: str) -> bool:
    """Whether a question pairs the other host with the connection's time or address."""
    return OTHER_HOST in question and (EVENT_TIME in question or IP in question)


def test_a_host_on_the_board_never_takes_another_hosts_event_time_or_address(team):
    board = offline_board(team)
    _connection(team, board)
    _tag(team, board, "host", OTHER_HOST)

    asked = _asked_many(team, board, "@coach What should I look at next?")

    assert asked
    assert not [q for q in asked if _pairs_wrongly(q)]


def test_a_host_the_question_names_never_takes_another_hosts_event_time(team):
    board = offline_board(team)
    _connection(team, board)

    asked = _asked_many(team, board, f"@coach What about {OTHER_HOST}?")

    assert any(OTHER_HOST in q for q in asked)
    assert not [q for q in asked if _pairs_wrongly(q)]


def test_a_host_takes_the_time_of_its_own_newest_event(team):
    board = offline_board(team)
    team.lead.ok(
        "post",
        f"/v1/workspaces/{team.ws_id}/systems",
        json={"identifiers": [{"type": "host", "value": HOST}], "role": "Finance workstation"},
    )
    _connection(team, board)

    asked = coach_asked(team, board, f"@coach What about {HOST}?")

    assert f"What else happened on {HOST} in the 30 minutes either side of {EVENT_TIME}?" in asked


@pytest.mark.parametrize(
    ("question", "own", "records", "filled"),
    [
        ("What ran on {host}?", {"host": "A"}, [{"host": "B"}], "What ran on A?"),
        ("What ran on {host} at {time}?", {"host": "A"}, [{"host": "B", "time": "10:00"}], None),
        (
            "What ran on {host} at {time}?",
            {},
            [{"host": "B"}, {"host": "C", "time": "10:00"}],
            "What ran on C at 10:00?",
        ),
        ("What ran on {host} at {time}?", {}, [{"host": "B"}, {"time": "10:00"}], None),
        ("Is {report} done?", {"host": "A"}, [], None),
    ],
    ids=["own value", "own value never paired", "one record whole", "never two records", "general value missing"],
)
def test_fill_from(question, own, records, filled):
    assert fill_from(question, own, records, {}) == filled


def test_fill_from_takes_general_values_with_anything():
    assert fill_from("Has {report} got {host}?", {"host": "A"}, [], {"report": "BLUE1-T1"}) == "Has BLUE1-T1 got A?"


def test_a_misspelt_placeholder_is_refused(team):
    for question in ("What else ran on {host2}?", "Which {data-source} holds it?", "Is {ip.addr} known?"):
        items = [{"trigger_kind": "host", "question": question, "enabled": True}]

        r = team.intel.put("/v1/intel/question-bank", json={"items": items})

        assert r.status_code == 422, question


def test_a_question_written_on_two_lines_is_asked_once(team):
    board = offline_board(team)
    items = [{"trigger_kind": "report", "question": "What ran on the host?\nAnd who ran it?", "enabled": True}]
    team.intel.ok("put", "/v1/intel/question-bank", json={"items": items})

    asked = _asked_many(team, board, "@coach What should I look at next?")

    assert asked.count("What ran on the host? And who ran it?") == 1


def test_an_untimed_event_without_evidence_is_logged_without_a_time(team):
    board = offline_board(team)
    team.set_policy(settings={"coach_show_reasons": True})
    team.lead.ok(
        "post",
        f"/v1/investigations/{board}/events",
        json={"kind": "connection", "source": {"type": "host", "value": HOST}, "target": {"type": "ip", "value": IP}},
    )

    coach_asked(team, board, "@coach What should I look at next?")

    cards = coach_cards(team, board)
    assert "the event has no evidence" in cards[-1]["meta"]["reasons"]


def test_a_review_with_nothing_missing_says_so_in_its_reason(team, db: Session):
    board = offline_board(team)
    inv = db.get(Investigation, board)
    assert inv is not None

    answer = offline_questions(db, inv, CoachTrigger.REVIEW)

    assert (answer.text, answer.reasons) == (NOTHING_MISSING, [NOTHING_MISSING_REASON])


def _hosts_with_roles(team: Team, inv_id: str, names: list[str]) -> None:
    for name in names:
        team.lead.ok(
            "post",
            f"/v1/workspaces/{team.ws_id}/systems",
            json={"identifiers": [{"type": "host", "value": name}], "role": "Workstation"},
        )
        _tag(team, inv_id, "host", name)


def test_the_boards_hosts_are_looked_up_in_a_fixed_number_of_queries(team, db: Session):
    counts = []
    for n in (2, 10):
        made = team.lead.ok("post", f"/v1/workspaces/{team.ws_id}/investigations", json={"title": f"{n} hosts"})
        inv_id = made["investigation"]["id"]
        _hosts_with_roles(team, inv_id, [f"WKS-Q{n}-{i:02}" for i in range(n)])
        inv = db.get(Investigation, inv_id)
        assert inv is not None

        with count_queries() as q:
            offline_questions(db, inv, CoachTrigger.ON_DEMAND)
        counts.append(q.n)

    assert counts[0] == counts[1]
