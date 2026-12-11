"""A team's plan downloaded as CSV (SPEC 2.21, 4.17): its questions, a row each, and the queries and actions of their
investigation plans, a row each, to whoever reads the plan, written as the close-out package writes its files. What
Management may not open (SPEC 3.12) is blank in them, as on its pages."""

from __future__ import annotations

import csv
import io
from datetime import datetime, timezone
from http import HTTPStatus
from typing import Any, Final

import pytest
from sqlalchemy import event, select

from bluemeld.core.models import ApiScope, AuditLog
from bluemeld.db import engine
from bluemeld.plan import export

from conftest import UserClient
from helpers import new_board, outcomes, to_management
from plan_kit import (
    TEXT,
    add_row,
    added,
    answer,
    answer_row,
    as_sent,
    ask,
    board,
    cite,
    close_requirement,
    done,
    link,
    listed_question,
    live_updates,
    move,
    only_row,
    plan_url,
    post_card,
    record_step,
    reopen,
    requirement,
    save_row,
    set_owner,
    source,
    steps_of,
    work_in,
)
from small_org import SmallOrg

VIEWS: Final = ("reviewed", "live")
FILES: Final = ("questions", "queries")
QUESTIONS_HEADER: Final = (
    "priority,place,question,status,under,hypothesis,tactic,verdict,requirements,owner,answer,technical_questions,"
    "technical_answered,investigations,added,changed"
)
QUERIES_HEADER: Final = (
    "place,question,technical_question,technical_question_text,why,ttps,source,source_gap,query_or_action,looking_for,"
    "outcome,note,cited_cards,worked_in,technical_answer"
)
HEADERS: Final = {"questions": QUESTIONS_HEADER, "queries": QUERIES_HEADER}
PLAN_NOT_FOUND: Final = (HTTPStatus.NOT_FOUND, "The workspace was not found")
BOM: Final = "﻿".encode()
# The cells of the queries file that name an investigation, or what is cited from one.
FROM_INVESTIGATIONS: Final = ("cited_cards", "worked_in")


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def mgmt(org: SmallOrg) -> UserClient:
    """Someone in Management and nothing else, cleared for AMBER."""
    return org.person("chief@other.test", [{"role": "management"}])


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team, who neither leads it nor decides on its plan."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


def _get(c: Any, org: SmallOrg, file: str, **kw: Any) -> Any:
    return c.get(plan_url(org, f"/export/{file}.csv"), **kw)


def _rows(c: UserClient, org: SmallOrg, file: str) -> list[dict[str, str]]:
    """A plan file as `c` downloads it: its rows, by the header's names."""
    r = _get(c, org, file)
    assert r.status_code == HTTPStatus.OK, r.text
    return list(csv.DictReader(io.StringIO(r.content.decode("utf-8-sig"))))


def _view(org: SmallOrg, view: str) -> None:
    org.admin.ok("put", "/v1/admin/organization", json={"settings": {"management_view": view}})


def _question(org: SmallOrg, text: str, **fields: Any) -> str:
    """A question Management put on the team's plan, under a new hypothesis unless `fields` say what; its id."""
    if not {"hypothesis_id", "requirement_id"} & fields.keys():
        fields["hypothesis_id"] = added(org.mgmt, org)["id"]
    return str(done(ask(org.mgmt, org, text, **fields))["id"])


def _worked(org: SmallOrg, q: str, *, title: str, card: str) -> tuple[str, str]:
    """A technical question of `q` worked in a new investigation, its one query's result citing a card of it: the
    investigation's number and the card's words."""
    inv = board(org.lead, org, title)
    done(link(org.lead, org, q, [inv]))
    row = done(add_row(org.lead, org, q, "Which mailboxes opened it?", sources=[source("Mail", "search *.docm")]))
    done(work_in(org.lead, org, row["id"], inv))
    done(cite(org.lead, org, steps_of(row)[0]["id"], [post_card(org.lead, inv, card)]))
    return _number(org, inv), card


def _number(org: SmallOrg, inv: str) -> str:
    """An investigation's number, as its team reads it."""
    return str(org.lead.ok("get", f"/v1/investigations/{inv}")["investigation"]["number"])


# ---- who downloads it ----------------------------------------------------------------------------------------


@pytest.mark.parametrize("file", FILES)
def test_everyone_who_reads_the_plan_downloads_it_as_the_close_out_writes_csv(org, hunter, mgmt, monkeypatch, file):
    """UTF-8 with a byte-order mark, a line feed after each row, and a name that says the team, the file and the day."""
    monkeypatch.setattr(export, "utcnow", lambda: datetime(2026, 12, 11, 23, 59, tzinfo=timezone.utc))
    _question(org, "Did anyone else open it?")
    name = f"plan-other-ws-{file}-2026-12-11.csv"

    for c in (hunter, org.lead, org.intel_lead, org.mgmt, mgmt):
        r = _get(c, org, file)

        assert r.status_code == HTTPStatus.OK, r.text
        assert r.headers["content-type"].startswith("text/csv")
        assert r.headers["content-disposition"] == f"attachment; filename=\"{name}\"; filename*=UTF-8''{name}"
        assert r.content.startswith(BOM + HEADERS[file].encode() + b"\n")
        assert b"\r" not in r.content and r.content.endswith(b"\n")


@pytest.mark.parametrize("file", FILES)
def test_nobody_else_learns_that_the_plan_is_there(org, file):
    """Gold, another team, the admin and a service account with every scope: 404, as for the plan itself."""
    gold = org.person("gold@other.test", [{"role": "gold"}])
    other_team = org.person("other@other.test", [{"role": "lead", "workspace_id": org.workspace("Another team")}])
    every_scope = org.bearer(org.api_client(list(ApiScope)))

    refused = [_get(c, org, file) for c in (gold, other_team, org.admin)] + [
        _get(org.anon, org, file, headers=every_scope)
    ]

    assert outcomes(refused) == [PLAN_NOT_FOUND] * len(refused)
    assert _get(org.anon, org, file).status_code == HTTPStatus.UNAUTHORIZED


@pytest.mark.parametrize("file", FILES)
def test_another_teams_plan_is_not_read_through_this_one(org, file):
    other_ws = org.workspace("Another team")
    other = org.person("other@other.test", [{"role": "lead", "workspace_id": other_ws}])

    theirs = other.get(f"/v1/workspaces/{other_ws}/plan/export/{file}.csv")

    assert outcomes([theirs, _get(other, org, file)]) == [(HTTPStatus.OK, None), PLAN_NOT_FOUND]


@pytest.mark.parametrize("file", FILES)
def test_a_download_is_audited_and_announces_nothing(org, db, monkeypatch, file):
    sent = live_updates(monkeypatch)

    _rows(org.lead, org, file)

    (entry,) = db.scalars(select(AuditLog).where(AuditLog.action == "plan.exported")).all()
    assert (entry.actor_id, entry.target_type, entry.target_id) == (org.lead.me["user"]["id"], "workspace", org.ws_id)
    assert entry.detail == {"file": f"{file}.csv"}
    assert not sent


@pytest.mark.parametrize("file", FILES)
def test_an_archived_incident_still_downloads_its_plans(org, file):
    """Reads, downloads and exports go on while the incident is archived (SPEC 2.20)."""
    q = _question(org, "Did anyone else open it?")
    done(add_row(org.lead, org, q))
    org.admin.ok("post", "/v1/admin/organization/archive")

    assert [row["question"] for row in _rows(org.lead, org, file)] == ["Did anyone else open it?"]


@pytest.mark.parametrize("file", FILES)
def test_an_empty_plan_gives_the_header_row_alone(org, file):
    assert _get(org.lead, org, file).content == BOM + HEADERS[file].encode() + b"\n"


@pytest.mark.parametrize("file", FILES)
def test_a_cell_a_spreadsheet_would_run_is_guarded(org, file):
    """The plan's words are the team's, and some are copied from what the attacker left."""
    q = _question(org, '=HYPERLINK("http://x")', hypothesis_id=added(org.mgmt, org, "@SUM(A1)")["id"])
    sources = [source("+cmd", {"what": "-encodedcommand", "looking_for": "@cmd"})]
    done(add_row(org.lead, org, q, "=1+1", sources=sources))

    (row,) = _rows(org.lead, org, file)

    guarded = {"question": '\'=HYPERLINK("http://x")'}
    if file == "questions":
        guarded |= {"hypothesis": "'@SUM(A1)"}
    else:
        guarded |= {"technical_question_text": "'=1+1", "source": "'+cmd", "query_or_action": "'-encodedcommand"}
        guarded |= {"looking_for": "'@cmd"}
    assert {k: row[k] for k in guarded} == guarded


def test_every_cell_of_the_teams_words_is_guarded(org):
    q = _question(org, "Did anyone else open it?")
    done(answer(org.mgmt, org, q, "=answer"))
    _worked(org, q, title="Beacon from WKS-OPS-11", card="=2+2")
    row = only_row(org.lead, org, q)
    step = steps_of(row)[0]["id"]
    (mail,) = as_sent(row)["sources"]
    done(save_row(org.lead, org, row, why="@why", sources=[{**mail, "gap": "+gap"}]))
    done(record_step(org.lead, org, step, outcome="found", note="@note"))
    done(answer_row(org.lead, org, row["id"], "-answer"))

    (question,), (query,) = _rows(org.lead, org, "questions"), _rows(org.lead, org, "queries")

    assert question["answer"] == "'=answer"
    cells = ("why", "source_gap", "note", "cited_cards", "technical_answer")
    assert {k: query[k] for k in cells} == dict(zip(cells, ("'@why", "'+gap", "'@note", "'=2+2", "'-answer")))


# ---- the questions file -------------------------------------------------------------------------------------


def test_the_questions_are_in_the_order_they_are_worked_and_a_suggestion_is_left_out(org, hunter):
    hyp = added(org.mgmt, org)["id"]
    _question(org, "First medium", hypothesis_id=hyp)
    second = _question(org, "Second medium", hypothesis_id=hyp)
    _question(org, "Asked low", hypothesis_id=hyp, level="low")
    _question(org, "Asked high", hypothesis_id=hyp, level="high")
    done(move(org.mgmt, org, second, "up"))
    assert done(ask(hunter, org, "Only suggested", hypothesis_id=hyp))["state"] == "suggested"

    rows = _rows(org.lead, org, "questions")

    assert [(r["place"], r["priority"], r["question"]) for r in rows] == [
        ("1", "high", "Asked high"),
        ("2", "medium", "Second medium"),
        ("3", "medium", "First medium"),
        ("4", "low", "Asked low"),
    ]


def test_a_question_under_a_hypothesis_names_it_with_its_tactic_verdict_and_requirements(org):
    first, second = requirement(org, "How did they get in?"), requirement(org, "Who else was phished?")
    hyp = added(org.mgmt, org, requirement_ids=[second, first])["id"]
    org.mgmt.ok("patch", plan_url(org, f"/hypotheses/{hyp}"), json={"verdict": "supported"})
    q = _question(org, "Did anyone else open the attachment?", hypothesis_id=hyp)
    done(set_owner(org.mgmt, org, q, org.lead.me["user"]["id"]))
    done(answer(org.mgmt, org, q, "No, only j.moreno did."))
    listed = listed_question(org.lead, org, q)

    (row,) = _rows(org.lead, org, "questions")

    assert row == {
        "priority": "medium",
        "place": "1",
        "question": "Did anyone else open the attachment?",
        "status": "answered",
        "under": "hypothesis",
        "hypothesis": TEXT,
        "tactic": "Initial Access",
        "verdict": "supported",
        "requirements": "R1; R2",
        "owner": org.lead.me["user"]["name"],
        "answer": "No, only j.moreno did.",
        "technical_questions": "0",
        "technical_answered": "0",
        "investigations": "",
        "added": listed["at"],
        "changed": listed["updated_at"],
    }
    assert row["added"].endswith("Z")


def test_a_question_straight_under_a_requirement_names_it_and_one_closed_since_by_its_words(org):
    requirement(org, "How did they get in?")
    asked_under = requirement(org, "Who else was phished?")
    q = _question(org, "Which mailboxes got it?", requirement_id=asked_under)
    done(answer(org.mgmt, org, q, "Three."))
    done(reopen(org.lead, org, q, "Only one gateway was searched."))

    (before,) = _rows(org.lead, org, "questions")
    close_requirement(org, asked_under)
    (after,) = _rows(org.lead, org, "questions")

    blank = {"hypothesis": "", "tactic": "", "verdict": "", "owner": ""}
    assert before | blank == before and before["under"] == "requirement" and before["requirements"] == "R2"
    assert (before["status"], before["answer"]) == ("reopened", "Three.")
    assert after["requirements"] == "Closed: Who else was phished?"


def test_a_question_counts_its_technical_questions_and_names_its_investigations(org):
    q = _question(org, "Did anyone else open it?")
    number, _ = _worked(org, q, title="Beacon from WKS-OPS-11", card="Two people opened it.")
    done(answer_row(org.lead, org, done(add_row(org.lead, org, q, "Who forwarded it?"))["id"]))
    other = board(org.lead, org, "Mail rules")
    done(link(org.lead, org, q, [other]))
    other_number = _number(org, other)

    (row,) = _rows(org.intel_lead, org, "questions")

    assert (row["technical_questions"], row["technical_answered"]) == ("2", "1")
    assert row["investigations"] == f"#{number} Beacon from WKS-OPS-11; #{other_number} Mail rules"


# ---- the queries file ---------------------------------------------------------------------------------------


def test_the_queries_are_in_order_with_a_line_for_a_source_or_technical_question_without_one(org):
    later = _question(org, "Asked first, worked second")
    sooner = _question(org, "Asked second, worked first", level="high")
    sources = [source("EDR", "file_open *.docm", "process_start winword"), source("Proxy", gap="No logs before 9:00")]
    done(add_row(org.lead, org, sooner, "Which hosts opened it?", sources=sources))
    done(add_row(org.lead, org, sooner, "Who sent it?"))
    done(add_row(org.lead, org, later, "Who forwarded it?", sources=[source("Mail", "search fwd:")]))

    rows = _rows(org.lead, org, "queries")

    lines = [(r["question"], r["technical_question"], r["source"], r["source_gap"], r["query_or_action"]) for r in rows]
    assert lines == [
        ("Asked second, worked first", "1", "EDR", "", "file_open *.docm"),
        ("Asked second, worked first", "1", "EDR", "", "process_start winword"),
        ("Asked second, worked first", "1", "Proxy", "No logs before 9:00", ""),
        ("Asked second, worked first", "2", "", "", ""),
        ("Asked first, worked second", "1", "Mail", "", "search fwd:"),
    ]
    assert [r["place"] for r in rows] == ["1", "1", "1", "1", "2"], "the question's place, as the questions file has it"
    assert [r["technical_question_text"] for r in rows] == ["Which hosts opened it?"] * 3 + [
        "Who sent it?",
        "Who forwarded it?",
    ]


def _values_bound(org: SmallOrg) -> list[int]:
    """How many values each statement binds while the team's lead downloads the queries file, in order."""
    bound: list[int] = []

    def note(_conn: object, _cursor: object, _statement: str, parameters: Any, *_rest: object) -> None:
        bound.append(len(parameters or ()))

    event.listen(engine(), "before_cursor_execute", note)
    try:
        _rows(org.lead, org, "queries")
    finally:
        event.remove(engine(), "before_cursor_execute", note)
    return bound


def test_the_queries_file_binds_as_many_values_however_many_sources_its_plan_has(org):
    """A plan may hold 300,000 sources (300 questions, 50 technical questions each, 20 sources each): more values than a
    database takes in one statement (32,766 on SQLite). The file reads them by the team's questions, not by their ids.
    """
    q = _question(org, "How far did it spread?")
    done(add_row(org.lead, org, q, "Which hosts?", sources=[source("EDR", "proc where name = 7z.exe")]))
    one = _values_bound(org)
    done(save_row(org.lead, org, only_row(org.lead, org, q), sources=[source(f"S{n}", "q") for n in range(20)]))

    assert _values_bound(org) == one


def test_a_query_carries_its_technical_question_result_cited_cards_and_investigation(org):
    q = _question(org, "Did anyone else open it?")
    number, card = _worked(org, q, title="Beacon from WKS-OPS-11", card="Two people opened it.")
    row = only_row(org.lead, org, q)
    step = steps_of(row)[0]["id"]
    (mail,) = as_sent(row)["sources"]
    mail = {**mail, "gap": "30 days kept", "steps": [{"id": step, "what": "search *.docm", "looking_for": "Opens"}]}
    done(save_row(org.lead, org, row, why="To size the phish", ttps=["T1566.001", "t9999"], sources=[mail]))
    done(record_step(org.lead, org, step, outcome="found", note="Two mailboxes"))
    done(answer_row(org.lead, org, row["id"], "Two people did."))

    (line,) = _rows(org.lead, org, "queries")

    assert line == {
        "place": "1",
        "question": "Did anyone else open it?",
        "technical_question": "1",
        "technical_question_text": "Which mailboxes opened it?",
        "why": "To size the phish",
        "ttps": "T1566.001 Spearphishing Attachment; T9999",
        "source": "Mail",
        "source_gap": "30 days kept",
        "query_or_action": "search *.docm",
        "looking_for": "Opens",
        "outcome": "found",
        "note": "Two mailboxes",
        "cited_cards": card,
        "worked_in": f"#{number} Beacon from WKS-OPS-11",
        "technical_answer": "Two people did.",
    }


# ---- what Management reads --------------------------------------------------------------------------------


@pytest.mark.parametrize("view", VIEWS)
def test_management_reads_only_the_investigations_it_may_open_and_what_is_cited_from_them(org, mgmt, view):
    """Under the reviewed view a technical question worked in an investigation it can't open reads as one worked in
    none, as on its pages; under the live one it reads what the team reads."""
    q = _question(org, "Did anyone else open it?")
    _worked(org, q, title="Beacon from WKS-OPS-11", card="Two people opened it.")
    _view(org, view)
    team = {file: _rows(org.lead, org, file) for file in FILES}

    seen = {file: _rows(mgmt, org, file) for file in FILES}

    assert {file: _rows(org.intel_lead, org, file) for file in FILES} == team
    if view == "live":
        assert seen == team
    else:
        assert seen["questions"] == [{**line, "investigations": ""} for line in team["questions"]]
        assert seen["queries"] == [{**line, **dict.fromkeys(FROM_INVESTIGATIONS, "")} for line in team["queries"]]
        assert all(line["investigations"] for line in team["questions"])
        assert all(line[k] for line in team["queries"] for k in FROM_INVESTIGATIONS)


def test_under_the_reviewed_view_management_reads_the_investigation_a_report_relies_on_and_not_another(org, mgmt):
    q = _question(org, "Did anyone else open it?")
    reported = new_board(org.lead, org.ws_id, "Reported beacon")
    to_management(org.lead, org.intel_lead, reported["ttp"]["id"])
    working = board(org.lead, org, "Still working")
    done(link(org.lead, org, q, [reported["id"], working]))
    for inv, card in ((reported["id"], "Seen in the report"), (working, "Seen while working")):
        row = done(add_row(org.lead, org, q, f"In {inv}?", sources=[source("Mail", "search *.docm")]))
        done(work_in(org.lead, org, row["id"], inv))
        done(cite(org.lead, org, steps_of(row)[0]["id"], [post_card(org.lead, inv, card)]))
    named = f"#{_number(org, reported['id'])} Reported beacon"

    (team,), (seen,) = _rows(org.lead, org, "questions"), _rows(mgmt, org, "questions")
    queries = [(line["worked_in"], line["cited_cards"]) for line in _rows(mgmt, org, "queries")]

    assert team["investigations"] == f"{named}; #{_number(org, working)} Still working"
    assert seen["investigations"] == named
    assert queries == [(named, "Seen in the report"), ("", "")]
