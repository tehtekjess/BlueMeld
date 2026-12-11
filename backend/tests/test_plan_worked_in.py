"""Which investigation works a technical question (SPEC 2.21): the team and the Intel cell say so, of those linked to
its question, or start one from it. The cards its results cite are in test_plan_cited_cards.py, what a merge and
retention do in test_plan_row_events.py, and what Management is told in test_plan_row_readers.py."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog
from bluemeld.plan.row_models import PlanRow

from conftest import UserClient
from helpers import outcomes
from plan_kit import (
    add_row,
    added,
    another_question,
    ask,
    board,
    close,
    done,
    investigation_plan,
    link,
    link_board,
    links_recorded,
    listed_question,
    live_updates,
    only_row,
    record_step,
    remove_question,
    remove_row,
    save_row,
    served_by,
    source,
    steps_of,
    told,
    work_in,
    worked_rows,
)
from small_org import SmallOrg

NOT_FOUND = (HTTPStatus.NOT_FOUND, "The technical question was not found")
BOARD_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The investigation was not found")
NOT_LINKED = (HTTPStatus.CONFLICT, "Link the investigation to the question first")
READS = (HTTPStatus.FORBIDDEN, "Only the team and the Intel cell work on an investigation plan")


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
    """A question on the team's plan; its id."""
    return str(done(ask(org.mgmt, org, hypothesis_id=hyp))["id"])


@pytest.fixture
def row(org: SmallOrg, hunter: UserClient, q: str) -> str:
    """A technical question of `q`, with a query; its id."""
    return str(done(add_row(hunter, org, q, sources=[source("EDR", "file_open *.docm")]))["id"])


@pytest.fixture
def inv(org: SmallOrg, hunter: UserClient, q: str) -> str:
    """An investigation linked to `q`; its id."""
    made = board(hunter, org)
    done(link(hunter, org, q, [made]))
    return made


def _recorded(db) -> list[tuple[str | None, Any]]:
    """The audit entries about which investigation works a technical question, oldest first: each one's technical
    question and detail."""
    db.expire_all()
    rows = db.scalars(select(AuditLog).where(AuditLog.action == "plan.row_worked_in").order_by(AuditLog.id))
    return [(a.target_id, a.detail) for a in rows.all()]


# ---- saying which ----------------------------------------------------------------------------------------


@pytest.mark.parametrize("who", ["hunter", "lead", "intel_lead"])
def test_the_team_and_the_intel_cell_say_which_investigation_works_a_technical_question(org, hunter, q, row, inv, who):
    c = hunter if who == "hunter" else getattr(org, who)

    after = done(work_in(c, org, row, inv))

    assert after["investigation"] == {
        "id": inv,
        "number": 1,
        "title": "Beacon from WKS-OPS-11",
        "status": "open",
        "ttp_reports": 0,
    }
    assert only_row(hunter, org, q) == after
    assert done(work_in(c, org, row, None))["investigation"] is None
    assert only_row(hunter, org, q)["investigation"] is None


def test_management_reads_which_and_says_nothing(org, hunter, q, row, inv):
    assert outcomes([work_in(org.mgmt, org, row, inv), work_in(org.mgmt, org, row, None)]) == [READS] * 2
    assert only_row(hunter, org, q)["investigation"] is None


def test_its_investigation_comes_with_how_many_ttp_reports_it_has(org, hunter, q, row, inv):
    done(work_in(hunter, org, row, inv))
    for attack_id in ("T1071.001", "T1059.001"):
        hunter.ok("post", f"/v1/investigations/{inv}/ttp-reports", json={"attack_id": attack_id})
    withdrawn = hunter.ok("post", f"/v1/investigations/{inv}/ttp-reports", json={"attack_id": "T1003"})["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{withdrawn}/withdraw", json={"reason": "Not ours"})

    (listed,) = investigation_plan(hunter, org, q)["question"]["investigations"]
    assert only_row(hunter, org, q)["investigation"] == listed
    assert listed["ttp_reports"] == 2


def test_an_investigation_that_isnt_linked_to_the_question_is_refused(org, hunter, q, row):
    loose = board(hunter, org)

    assert outcomes([work_in(hunter, org, row, loose)]) == [NOT_LINKED]
    assert only_row(hunter, org, q)["investigation"] is None


def test_an_investigation_linked_to_another_question_only_is_refused(org, hunter, hyp, q, row):
    other = another_question(org, hyp)
    theirs = board(hunter, org)
    done(link(hunter, org, other, [theirs]))

    assert outcomes([work_in(hunter, org, row, theirs)]) == [NOT_LINKED]


def test_an_investigation_that_is_not_the_teams_is_not_found(org, hunter, row):
    other_ws = org.workspace("Another team")
    other = org.person("other@other.test", [{"role": "lead", "workspace_id": other_ws}])
    theirs = other.ok("post", f"/v1/workspaces/{other_ws}/investigations", json={"title": "Theirs"})

    refused = [work_in(hunter, org, row, inv_id) for inv_id in (theirs["investigation"]["id"], "inv_x")]

    assert outcomes(refused) == [BOARD_NOT_FOUND] * 2


def test_a_closed_investigation_still_works_a_technical_question(org, hunter, q, row, inv):
    done(close(org.lead, inv))

    assert done(work_in(hunter, org, row, inv))["investigation"]["status"] == "closed"


def test_a_technical_question_that_is_gone_is_not_found(org, hunter, q, row, inv):
    done(remove_row(hunter, org, row))

    assert outcomes([work_in(hunter, org, row, inv)]) == [NOT_FOUND]


def test_a_technical_question_of_a_question_off_the_plan_is_not_found(org, hunter, q, row, inv):
    done(remove_question(org.mgmt, org, q))

    assert outcomes([work_in(hunter, org, row, inv)]) == [NOT_FOUND]


# ---- and saving it ---------------------------------------------------------------------------------------


def test_saying_which_leaves_an_open_editor_able_to_save(org, hunter, q, row, inv):
    opened = only_row(hunter, org, q)

    after = done(work_in(org.lead, org, row, inv))
    saved = done(save_row(hunter, org, opened, text="In better words?"))

    assert after["version"] == opened["version"]
    assert saved["text"] == "In better words?" and saved["investigation"]["id"] == inv


# ---- unlinking -------------------------------------------------------------------------------------------


@pytest.mark.parametrize("side", ["question", "investigation", "closing"])
def test_unlinking_an_investigation_takes_it_off_the_technical_questions_there(org, hunter, q, row, inv, side):
    other = another_question(org, listed_question(hunter, org, q)["hypothesis_id"])
    elsewhere = done(add_row(hunter, org, other))["id"]
    done(link(hunter, org, other, [inv]))
    for each in (row, elsewhere):
        done(work_in(hunter, org, each, inv))

    done(
        {
            "question": lambda: link(hunter, org, q, [], [inv]),
            "investigation": lambda: link_board(hunter, inv, [], [q]),
            "closing": lambda: close(org.lead, inv, plan_questions={"remove": [q]}),
        }[side]()
    )

    assert only_row(hunter, org, q)["investigation"] is None
    assert only_row(hunter, org, other)["investigation"]["id"] == inv  # still linked to that question
    assert worked_rows(hunter, inv) == [elsewhere]


def test_unlinking_one_investigation_leaves_what_another_works(org, hunter, q, row, inv):
    second = board(hunter, org, "Seen again")
    done(link(hunter, org, q, [second]))
    done(work_in(hunter, org, row, second))

    done(link(hunter, org, q, [], [inv]))

    assert only_row(hunter, org, q)["investigation"]["id"] == second


# ---- starting one from it --------------------------------------------------------------------------------


def test_an_investigation_started_from_a_technical_question_works_it(org, hunter, q, row):
    inv = board(hunter, org, "Who opened it?", plan_question_id=q, plan_row_id=row)

    assert only_row(hunter, org, q)["investigation"]["id"] == inv
    assert (served_by(hunter, inv), worked_rows(hunter, inv)) == ([q], [row])


def test_naming_the_technical_question_alone_links_its_question_too(org, db, hunter, q, row):
    inv = board(hunter, org, plan_row_id=row)

    assert (served_by(hunter, inv), worked_rows(hunter, inv)) == ([q], [row])
    assert links_recorded(db) == [
        ("plan.investigation_linked", q, {"workspace_id": org.ws_id, "investigation": inv}),
    ]


def test_starting_a_second_one_from_it_takes_it_there(org, hunter, q, row, inv):
    done(work_in(hunter, org, row, inv))

    second = board(hunter, org, "Seen again", plan_row_id=row)

    assert (worked_rows(hunter, inv), worked_rows(hunter, second)) == ([], [row])
    assert served_by(hunter, inv) == [q]


@pytest.mark.parametrize("gone", ["removed", "unknown", "of another team"])
def test_an_investigation_for_a_technical_question_that_is_not_on_the_plan_is_not_started(org, hunter, q, row, gone):
    if gone == "removed":
        done(remove_row(hunter, org, row))
    named = {"removed": row, "unknown": "prw_x", "of another team": _another_teams_row(org)}[gone]
    url = f"/v1/workspaces/{org.ws_id}/investigations"
    before = hunter.ok("get", url)

    refused = hunter.post(url, json={"title": "Beacon", "plan_question_id": q, "plan_row_id": named})

    assert outcomes([refused]) == [NOT_FOUND]
    assert hunter.ok("get", url) == before
    made = hunter.ok("get", f"/v1/investigations/{board(hunter, org)}")
    assert made["investigation"]["number"] == 1  # the refused one took no number


def _another_teams_row(org: SmallOrg) -> str:
    """A technical question on another team's plan; its id."""
    url = f"/v1/workspaces/{org.workspace('Another team')}/plan"
    hyp = org.mgmt.ok("post", f"{url}/hypotheses", json={"tactic": "impact", "text": "Theirs"})["id"]
    asked = org.mgmt.ok("post", f"{url}/questions", json={"text": "Theirs?", "hypothesis_id": hyp})["id"]
    made = org.intel_lead.ok("post", f"{url}/questions/{asked}/rows", json={"text": "Theirs?"})
    return str(made["id"])


# ---- what the investigation shows ------------------------------------------------------------------------


def test_an_investigation_lists_the_technical_questions_it_works_under_their_questions(org, hunter, hyp, q, row, inv):
    other = another_question(org, hyp)
    done(link(hunter, org, other, [inv]))
    second, third = (done(add_row(hunter, org, q, text))["id"] for text in ("Second?", "Third?"))
    theirs = done(
        add_row(hunter, org, other, "Theirs?", sources=[source("EDR", "one", "two"), source("Mail", "three")])
    )
    for each in (third, theirs["id"], row):
        done(work_in(hunter, org, each, inv))
    done(record_step(hunter, org, steps_of(theirs)[1]["id"], outcome="found"))
    hunter.ok("put", f"/v1/workspaces/{org.ws_id}/plan/rows/{third}/answer", json={"text": "Yes."})

    shown = hunter.ok("get", f"/v1/investigations/{inv}/plan")["questions"]

    assert [(each["id"], each["worked_rows"]) for each in shown] == [
        (
            q,
            [
                {"id": row, "text": "Which accounts opened it?", "number": 1, "answered": False, "outcomes": ["todo"]},
                {"id": third, "text": "Third?", "number": 3, "answered": True, "outcomes": []},
            ],
        ),
        (
            other,
            [
                {
                    "id": theirs["id"],
                    "text": "Theirs?",
                    "number": 1,
                    "answered": False,
                    "outcomes": ["todo", "found", "todo"],
                }
            ],
        ),
    ]
    assert [each["rows"] for each in shown] == [3, 1]  # every one the question has
    assert second not in worked_rows(hunter, inv)


def test_an_investigations_places_count_the_technical_questions_there_are(org, hunter, q, row, inv):
    """One taken out leaves no gap, as on the investigation plan itself."""
    second = done(add_row(hunter, org, q, "Second?"))["id"]
    done(work_in(hunter, org, second, inv))

    done(remove_row(hunter, org, row))

    ((shown,),) = [each["worked_rows"] for each in hunter.ok("get", f"/v1/investigations/{inv}/plan")["questions"]]
    assert (shown["id"], shown["number"]) == (second, 1)


# ---- told and recorded -----------------------------------------------------------------------------------


def test_each_change_is_recorded_on_its_technical_question(org, db, hunter, q, row, inv):
    done(work_in(hunter, org, row, inv))
    done(work_in(hunter, org, row, inv))  # already there: nothing to record
    done(link(hunter, org, q, [], [inv]))

    detail = {"workspace_id": org.ws_id, "question_id": q}
    assert _recorded(db) == [(row, {**detail, "investigation": inv}), (row, {**detail, "investigation": None})]


def test_the_plans_readers_and_both_investigations_viewers_are_told(org, hunter, q, row, inv, monkeypatch):
    second = board(hunter, org, "Seen again")
    done(link(hunter, org, q, [second]))
    done(work_in(hunter, org, row, inv))
    sent = live_updates(monkeypatch)
    to_boards: list[tuple[str, str, Any]] = []
    monkeypatch.setattr(
        "bluemeld.plan.links.publish", lambda _db, topic, kind, **data: to_boards.append((topic, kind, data))
    )

    done(work_in(hunter, org, row, second))
    done(work_in(hunter, org, row, second))  # already there: nothing to tell

    assert sent == told(org)
    assert sorted(to_boards) == sorted((f"inv:{i}", "plan", {"investigation_id": i}) for i in (inv, second))


def test_it_leaves_the_investigations_own_activity_alone(org, hunter, row, inv):
    before = org.lead.ok("get", f"/v1/investigations/{inv}")

    done(work_in(hunter, org, row, inv))

    assert org.lead.ok("get", f"/v1/investigations/{inv}") == before


def test_a_technical_question_of_a_question_off_the_plan_shows_on_no_investigation(org, db, hunter, q, row, inv):
    done(work_in(hunter, org, row, inv))

    done(remove_question(org.mgmt, org, q))

    assert worked_rows(hunter, inv) == []
    db.expire_all()
    assert db.get(PlanRow, row) is not None
