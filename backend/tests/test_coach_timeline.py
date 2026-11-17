"""The coach reads the board's summary and timeline (SPEC 5): every event in order, with its id, time, hosts,
account and the evidence it cites, so it can tell which events have evidence behind them; the team's words in
both are wrapped in <untrusted>, and an event's description counts as the team's words for the training guard."""

from __future__ import annotations

import re
from typing import Any

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from bluemeld.agents.context import coach_context
from bluemeld.agents.context_timeline import MAX_TIMELINE_CHARS, MAX_TIMELINE_EVENTS, NO_EVIDENCE
from bluemeld.boards.models import Event, Investigation

from agents_testkit import Team, other_team
from conftest import run_jobs
from helpers import Board, new_board

HOST = "WKS-OPS-11"


@pytest.fixture
def team(app, db) -> Team:
    return other_team(app, db)


@pytest.fixture
def board(team) -> Board:
    """A complete board: an event with evidence, a summary and an assessment."""
    made = new_board(team.lead, team.ws_id)
    run_jobs()
    return made


def _context(db: Session, board: Board, mode: str = "operational") -> Any:
    db.expire_all()
    inv = db.get(Investigation, board["id"])
    assert inv is not None
    return coach_context(db, inv, "on_demand", mode)


def _section(prompt: str, title: str) -> str:
    return prompt.split(title, 1)[1].split("\n\n", 1)[0]


def _event(team: Team, board: Board, **body: Any) -> Any:
    return team.lead.ok("post", f"/v1/investigations/{board['id']}/events", json={"kind": "execution", **body})


def test_the_timeline_lists_each_event_with_the_evidence_it_cites(team, board, db):
    timeline = _section(_context(db, board)["prompt"], "TIMELINE")

    event, evidence = board["event"], board["evidence"]
    assert (
        f"- [{event['id']}] 2026-09-20 10:00Z connection from={HOST} to=198.51.100.99 by=- | "
        f"evidence: {evidence['id']} | {HOST} beacons to 198.51.100.99"
    ) in timeline
    assert "<untrusted>" in timeline


def test_an_event_without_evidence_or_a_time_says_so_and_comes_last(team, board, db):
    later = _event(team, board, description_analyst="PowerShell ran", source={"type": "host", "value": HOST})

    lines = [ln for ln in _section(_context(db, board)["prompt"], "TIMELINE").splitlines() if ln.startswith("- [")]

    assert (
        lines[-1]
        == f"- [{later['id']}] time unknown execution from={HOST} to=- by=- | evidence: {NO_EVIDENCE} | PowerShell ran"
    )


def test_the_summary_and_assessment_reach_the_coach(board, db):
    summary = _section(_context(db, board)["prompt"], "SUMMARY AND ASSESSMENT")

    assert f"Summary: {HOST} beacons to 198.51.100.99 every minute over HTTPS." in summary
    assert "Assessment (confidence medium): Likely C2." in summary
    assert "<untrusted>" in summary


def test_an_events_description_is_the_teams_words_for_the_guard(team, board, db):
    _event(team, board, description_analyst="Looks like T1059.001 via a macro")

    assert "Looks like T1059.001 via a macro" in _context(db, board, "training")["player_text"]


def test_a_long_timeline_keeps_the_newest_events_and_says_how_many_it_left_out(team, board, db):
    for n in range(MAX_TIMELINE_CHARS // 150):
        _event(team, board, occurred_at=f"2026-09-21T10:{n % 60:02d}:00Z", description_analyst="x" * 150)

    timeline = _section(_context(db, board)["prompt"], "TIMELINE")

    assert "earlier events omitted …" in timeline
    assert len(timeline) < MAX_TIMELINE_CHARS + 1_000


def test_regression_the_count_left_out_includes_the_events_past_the_newest_hundred(team, board, db):
    for n in range(MAX_TIMELINE_EVENTS + 5):
        _event(team, board, occurred_at=f"2026-09-22T{n // 60:02d}:{n % 60:02d}:00Z")

    timeline = _section(_context(db, board)["prompt"], "TIMELINE")
    total = db.scalar(select(func.count()).select_from(Event).where(Event.investigation_id == board["id"]))
    omitted = re.search(r"… (\d+) earlier events omitted …", timeline)

    assert omitted is not None
    assert int(omitted.group(1)) + len(re.findall(r"^- \[", timeline, re.M)) == total
