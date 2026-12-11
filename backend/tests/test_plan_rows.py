"""A question's investigation plan (SPEC 2.21): the team and the Intel cell write its technical questions, and
Management reads them. Saving and removing one is in test_plan_row_saving.py, what came of a query and the answer to one
in test_plan_row_results.py, and what happens at the same instant in test_races_plan_rows.py."""

from __future__ import annotations

from functools import partial
from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog
from bluemeld.plan import row_content, rows

from conftest import UserClient
from helpers import outcomes
from plan_kit import (
    ROW,
    add_row,
    added,
    answer_row,
    as_sent,
    ask,
    close_requirement,
    decide_question,
    done,
    edit_question,
    investigation_plan,
    listed,
    listed_question,
    live_updates,
    plan_list,
    question_url,
    record_step,
    remove_question,
    remove_row,
    requirement,
    save_row,
    source,
    steps_of,
    told,
)
from small_org import SmallOrg

CREATED = (HTTPStatus.CREATED, None)
NOT_FOUND = (HTTPStatus.NOT_FOUND, "The technical question was not found")
STEP_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The query or action was not found")
QUESTION_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The question was not found")
READS = (HTTPStatus.FORBIDDEN, "Only the team and the Intel cell work on an investigation plan")
FULL = (HTTPStatus.CONFLICT, "Keep to 50 technical questions: remove one first")


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


@pytest.fixture
def hyp(org: SmallOrg) -> str:
    """A hypothesis on the team's plan; its id."""
    return str(added(org.mgmt, org)["id"])


@pytest.fixture
def q(org: SmallOrg, hyp: str) -> str:
    """A question on the team's plan, under `hyp`; its id."""
    return str(done(ask(org.mgmt, org, hypothesis_id=hyp))["id"])


@pytest.fixture
def row(org: SmallOrg, hunter: UserClient, q: str) -> dict[str, Any]:
    """A technical question of `q`, as the API returned it: two sources, the first with two queries."""
    sources = [source("EDR", "process image:*.docm", "file_open *.docm"), source("Mail gateway", "recipient=*")]
    return done(add_row(hunter, org, q, why="It came by mail", ttps=["T1566.001"], sources=sources))


# ---- reading it ------------------------------------------------------------------------------------------


def test_a_new_question_has_an_empty_investigation_plan(org, hunter, hyp, q):
    plan = investigation_plan(hunter, org, q)

    assert plan == {
        "question": listed_question(hunter, org, q),
        "hypothesis": listed(hunter, org, hyp),
        "requirement": None,
        "rows": [],
        "works": True,
        "decides": False,
        "orders": False,
    }
    assert (plan["question"]["rows"], plan["question"]["rows_answered"]) == (0, 0)


@pytest.mark.parametrize(
    ("who", "may"),
    [
        ("hunter", {"works": True, "decides": False, "orders": False}),
        ("lead", {"works": True, "decides": False, "orders": True}),
        ("intel_lead", {"works": True, "decides": True, "orders": True}),
        ("mgmt", {"works": False, "decides": True, "orders": True}),
    ],
)
def test_the_investigation_plan_says_what_its_reader_may_do(org, hunter, q, who, may):
    c = hunter if who == "hunter" else getattr(org, who)

    plan = investigation_plan(c, org, q)

    assert {name: plan[name] for name in may} == may


def test_a_question_straight_under_a_requirement_names_it(org):
    req_id = requirement(org, "What did they take?")
    q = done(ask(org.mgmt, org, requirement_id=req_id))["id"]

    plan = investigation_plan(org.lead, org, q)
    close_requirement(org, req_id)
    once_closed = investigation_plan(org.lead, org, q)["requirement"]

    assert plan["hypothesis"] is None
    assert plan["requirement"] == {"id": req_id, "text": "What did they take?", "on_list": True}
    assert once_closed == {"id": req_id, "text": "What did they take?", "on_list": False}


def test_only_a_question_on_the_plan_has_an_investigation_plan(org, hunter, hyp, q):
    waiting = done(ask(hunter, org, "Suggested?", hypothesis_id=hyp))["id"]
    declined, withdrawn = (done(ask(hunter, org, f"{n}?", hypothesis_id=hyp))["id"] for n in "AB")
    done(decide_question(org.mgmt, org, declined, "decline"))
    done(decide_question(hunter, org, withdrawn, "withdraw"))
    removed = done(ask(org.mgmt, org, "Removed?", hypothesis_id=hyp))["id"]
    done(remove_question(org.mgmt, org, removed))
    change = done(edit_question(hunter, org, q, text="Changed?"))["change"]["id"]

    approve_first = (HTTPStatus.CONFLICT, "Approve the suggested question first")
    assert (
        outcomes([hunter.get(question_url(org, waiting, "/rows")), add_row(hunter, org, waiting)])
        == [approve_first] * 2
    )
    for off_plan in (declined, withdrawn, removed, change):
        responses = [hunter.get(question_url(org, off_plan, "/rows")), add_row(hunter, org, off_plan)]
        assert outcomes(responses) == [QUESTION_NOT_FOUND] * 2, off_plan


# ---- adding a row ----------------------------------------------------------------------------------------


@pytest.mark.parametrize("who", ["hunter", "lead", "intel_lead"])
def test_the_team_and_the_intel_cell_add_a_technical_question(org, hunter, q, who):
    c = hunter if who == "hunter" else getattr(org, who)
    sources = [
        source("EDR · file events", {"what": "file_open *.docm\n| count by user", "looking_for": "Anyone else"}),
        source("Mail gateway", gap="Kept for 7 days only"),
    ]

    new = done(add_row(c, org, q, " Who opened it? ", why=" It came by mail ", ttps=["t1566.001"], sources=sources))

    edr, mail = new["sources"]
    (step,) = edr["steps"]
    assert new == {
        "id": new["id"],
        "text": "Who opened it?",
        "why": "It came by mail",
        "ttps": [{"id": "T1566.001", "name": "Spearphishing Attachment"}],
        "sources": [
            {"id": edr["id"], "name": "EDR · file events", "gap": "", "steps": [step]},
            {"id": mail["id"], "name": "Mail gateway", "gap": "Kept for 7 days only", "steps": []},
        ],
        "investigation": None,
        "answer": None,
        "version": 1,
    }
    assert step == {
        "id": step["id"],
        "what": "file_open *.docm\n| count by user",
        "looking_for": "Anyone else",
        "outcome": "todo",
        "note": "",
        "by": None,
        "at": None,
        "cards": [],
    }
    assert investigation_plan(org.mgmt, org, q)["rows"] == [new]


def test_a_technical_question_needs_only_its_words(org, hunter, q):
    new = done(add_row(hunter, org, q))

    assert (new["text"], new["why"], new["ttps"], new["sources"]) == (ROW, "", [], [])


def test_technical_questions_are_in_the_order_they_were_added(org, hunter, q):
    for text in ("First?", "Second?", "Third?"):
        done(add_row(hunter, org, q, text))

    assert [r["text"] for r in investigation_plan(hunter, org, q)["rows"]] == ["First?", "Second?", "Third?"]


def test_the_plan_lists_how_many_technical_questions_a_question_has_and_how_many_are_answered(org, hunter, hyp, q):
    other = done(ask(org.mgmt, org, "Another?", hypothesis_id=hyp))["id"]
    ids = [done(add_row(hunter, org, q, text))["id"] for text in ("A?", "B?", "C?")]
    done(add_row(hunter, org, other))
    done(answer_row(hunter, org, ids[1]))

    found = {each["id"]: (each["rows"], each["rows_answered"]) for each in plan_list(org.mgmt, org)["questions"]}

    assert found == {q: (3, 1), other: (1, 0)}


def test_the_plan_lists_how_many_technical_questions_are_under_way(org, hunter, hyp, q):
    """One that is answered, or has a query that was started; each counts once. Management reads it as the team does."""
    other = done(ask(org.mgmt, org, "Another?", hypothesis_id=hyp))["id"]
    looked = done(add_row(hunter, org, q, "A?", sources=[source("EDR", "one", "two"), source("Mail", "three")]))
    done(add_row(hunter, org, q, "B?", sources=[source("EDR", "not started")]))
    untried = done(add_row(hunter, org, q, "C?"))
    done(add_row(hunter, org, other))
    assert _started(org.mgmt, org) == {q: 0, other: 0}

    for step in steps_of(looked)[1:]:
        done(record_step(hunter, org, step["id"], outcome="running"))
    assert _started(org.mgmt, org) == {q: 1, other: 0}
    done(answer_row(hunter, org, untried["id"]))
    done(answer_row(hunter, org, looked["id"]))

    assert _started(org.mgmt, org) == _started(hunter, org) == {q: 2, other: 0}


def _started(c: UserClient, org: SmallOrg) -> dict[str, int]:
    """How many technical questions are under way, as `c` reads it on the plan, by question."""
    return {each["id"]: each["rows_started"] for each in plan_list(c, org)["questions"]}


def test_a_technique_the_catalog_lacks_has_no_name_and_each_is_kept_once(org, hunter, q):
    new = done(add_row(hunter, org, q, ttps=["T9999", " t1059 ", "T1059", "T9999.001"]))

    assert [ttp["id"] for ttp in new["ttps"]] == ["T9999", "T1059", "T9999.001"]
    assert [ttp["name"] for ttp in new["ttps"]] == [None, "Command and Scripting Interpreter", None]


@pytest.mark.parametrize(
    ("fields", "message"),
    [
        ({"text": "  "}, "Write the technical question"),
        ({"text": "x" * (row_content.MAX_TEXT_CHARS + 1)}, "Keep the technical question to 1000 characters"),
        ({"why": "x" * (row_content.MAX_WHY_CHARS + 1)}, "Keep why it is asked to 2000 characters"),
        ({"ttps": ["T105"]}, "Write a TTP as a technique's ID, such as T1059 or T1059.001, and not “T105”"),
        ({"ttps": ["T1059.01"]}, "Write a TTP as a technique's ID, such as T1059 or T1059.001, and not “T1059.01”"),
        ({"ttps": [""]}, "Write a TTP as a technique's ID, such as T1059 or T1059.001, and not “”"),
        ({"ttps": [f"T{n}" for n in range(1000, 1021)]}, "Keep a technical question to 20 TTPs"),
        ({"sources": [source(" ")]}, "Name the source"),
        ({"sources": [source("x" * (row_content.MAX_SOURCE_CHARS + 1))]}, "Keep the source to 200 characters"),
        (
            {"sources": [source("EDR", gap="x" * (row_content.MAX_GAP_CHARS + 1))]},
            "Keep what is missing from a source to 500 characters",
        ),
        ({"sources": [source("EDR")] * (row_content.MAX_SOURCES + 1)}, "Keep a technical question to 20 sources"),
        ({"sources": [source("EDR", *["x"] * (row_content.MAX_STEPS + 1))]}, "Keep a source to 20 queries or actions"),
        ({"sources": [source("EDR", " ")]}, "Write the query or action"),
        (
            {"sources": [source("EDR", "x" * (row_content.MAX_STEP_CHARS + 1))]},
            "Keep a query or action to 4000 characters",
        ),
        (
            {"sources": [source("EDR", {"what": "x", "looking_for": "x" * (row_content.MAX_STEP_CHARS + 1)})]},
            "Keep what a query or action looks for to 4000 characters",
        ),
        (
            {"sources": [source("EDR", {"what": "x", "note": "x" * (row_content.MAX_STEP_CHARS + 1)})]},
            "Keep the note on a result to 4000 characters",
        ),
        (
            {"sources": [source("EDR", {"what": "x", "outcome": "maybe"})]},
            "Choose one of the results a query or action can have",
        ),
    ],
)
def test_a_technical_question_is_checked_as_it_is_added_and_as_it_is_saved(org, hunter, q, row, fields, message):
    refused = [add_row(hunter, org, q, **{"text": ROW, **fields}), save_row(hunter, org, row, **fields)]

    assert outcomes(refused) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)] * 2
    assert investigation_plan(hunter, org, q)["rows"] == [row]


def test_a_technical_question_takes_as_much_as_its_limits(org, hunter, q):
    steps = [{"what": "x" * row_content.MAX_STEP_CHARS, "looking_for": "y" * row_content.MAX_STEP_CHARS}]
    steps += [{"what": f"Query {n}"} for n in range(row_content.MAX_STEPS - 1)]
    sources = [source("s" * row_content.MAX_SOURCE_CHARS, *steps, gap="g" * row_content.MAX_GAP_CHARS)]
    sources += [source(f"Source {n}") for n in range(row_content.MAX_SOURCES - 1)]
    ttps = [f"T{n}" for n in range(1000, 1000 + row_content.MAX_TTPS)]

    new = done(
        add_row(
            hunter,
            org,
            q,
            "t" * row_content.MAX_TEXT_CHARS,
            why="w" * row_content.MAX_WHY_CHARS,
            ttps=ttps,
            sources=sources,
        )
    )

    assert [ttp["id"] for ttp in new["ttps"]] == ttps
    assert [s["name"] for s in new["sources"]] == [s["name"] for s in sources]
    assert [k["what"] for k in new["sources"][0]["steps"]] == [k["what"] for k in steps]


def test_a_question_has_at_most_fifty_technical_questions(org, hunter, hyp, q):
    ids = [done(add_row(hunter, org, q, f"{n}?"))["id"] for n in range(rows.MAX_ROWS)]
    other = done(ask(org.mgmt, org, "Another?", hypothesis_id=hyp))["id"]

    one_too_many = add_row(hunter, org, q)

    assert outcomes([one_too_many, add_row(hunter, org, other)]) == [FULL, CREATED]
    done(remove_row(hunter, org, ids[0]))
    assert done(add_row(hunter, org, q, "The last?"))["text"] == "The last?"
    assert investigation_plan(hunter, org, q)["rows"][-1]["text"] == "The last?"


# ---- who works on it -------------------------------------------------------------------------------------


def test_management_reads_an_investigation_plan_and_changes_nothing_on_it(org, q, row):
    step = steps_of(row)[0]["id"]

    refused = [
        add_row(org.mgmt, org, q),
        save_row(org.mgmt, org, row, text="In better words?"),
        answer_row(org.mgmt, org, row["id"]),
        record_step(org.mgmt, org, step, outcome="found"),
        remove_row(org.mgmt, org, row["id"]),
    ]

    assert outcomes(refused) == [READS] * len(refused)
    assert investigation_plan(org.mgmt, org, q)["rows"] == [row]


def test_someone_in_management_who_is_on_the_team_works_on_its_investigation_plans(org, q):
    both = org.person("both@other.test", [{"role": "management"}, {"role": "investigator", "workspace_id": org.ws_id}])

    assert investigation_plan(both, org, q)["works"] is True
    assert outcomes([add_row(both, org, q)]) == [CREATED]


def test_another_teams_technical_questions_are_not_found_on_this_plan(org, row):
    theirs = org.workspace("Another team")
    there = org.person("there@other.test", [{"role": "lead", "workspace_id": theirs}])
    step = steps_of(row)[0]["id"]
    url = f"/v1/workspaces/{theirs}/plan"
    body = as_sent(row)

    for c in (there, org.intel_lead):  # the Intel cell reads both plans, and still not one's rows through the other's
        responses = [
            c.put(f"{url}/rows/{row['id']}", json=body),
            c.put(f"{url}/rows/{row['id']}/answer", json={"text": "No."}),
            c.delete(f"{url}/rows/{row['id']}"),
            c.patch(f"{url}/steps/{step}", json={"outcome": "found"}),
        ]
        assert outcomes(responses) == [NOT_FOUND, NOT_FOUND, NOT_FOUND, STEP_NOT_FOUND]


def test_another_teams_investigation_plan_is_not_found(org, q):
    theirs = org.workspace("Another team")
    url = f"/v1/workspaces/{theirs}/plan/questions/{q}/rows"
    there = org.person("there@other.test", [{"role": "lead", "workspace_id": theirs}])

    responses = [c.get(url) for c in (there, org.intel_lead)] + [there.post(url, json={"text": ROW})]
    through_its_own = there.get(question_url(org, q, "/rows"))

    assert outcomes(responses) == [QUESTION_NOT_FOUND] * 3
    assert outcomes([through_its_own]) == [(HTTPStatus.NOT_FOUND, "The workspace was not found")]


def test_the_technical_questions_of_a_question_off_the_plan_are_not_found(org, hunter, q, row):
    step = steps_of(row)[0]["id"]
    done(remove_question(org.mgmt, org, q))

    responses = [
        save_row(hunter, org, row, text="In better words?"),
        answer_row(hunter, org, row["id"]),
        remove_row(hunter, org, row["id"]),
        record_step(hunter, org, step, outcome="found"),
    ]

    assert outcomes(responses) == [NOT_FOUND, NOT_FOUND, NOT_FOUND, STEP_NOT_FOUND]


# ---- audit and live updates -------------------------------------------------------------------------------


def test_each_change_to_a_technical_question_is_audited(org, hunter, q, db):
    row = done(add_row(hunter, org, q))
    done(save_row(org.lead, org, row, text="In better words?"))
    done(remove_row(org.intel_lead, org, row["id"]))

    audited = db.scalars(select(AuditLog).where(AuditLog.target_id == row["id"]).order_by(AuditLog.id)).all()

    detail = {"workspace_id": org.ws_id, "question_id": q}
    assert [(a.action, a.target_type, a.actor_id, a.detail) for a in audited] == [
        ("plan.row_added", "plan_row", hunter.me["user"]["id"], detail),
        ("plan.row_changed", "plan_row", org.lead.me["user"]["id"], detail),
        ("plan.row_removed", "plan_row", org.intel_lead.me["user"]["id"], detail),
    ]


def test_every_change_to_an_investigation_plan_reaches_the_team_the_intel_cell_and_management(
    org, hunter, q, row, monkeypatch
):
    sent = live_updates(monkeypatch)
    step = steps_of(row)[0]["id"]
    changes = [
        partial(add_row, hunter, org, q),
        partial(save_row, hunter, org, row, text="In better words?"),
        partial(answer_row, hunter, org, row["id"]),
        partial(record_step, hunter, org, step, outcome="found"),
        partial(remove_row, hunter, org, row["id"]),
    ]

    for change in changes:
        sent.clear()
        done(change())
        assert sent == told(org), change
