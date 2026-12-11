"""The links between a team's questions and the investigations that work them (SPEC 2.21): made and taken back from
either side, as an investigation is opened or closed, and what a merge, retention and removing a question do to them.
Who is shown which investigations is in test_plan_link_readers.py, and what happens at the same instant in
test_races_plan_links.py."""

from __future__ import annotations

from http import HTTPStatus

import pytest
from sqlalchemy.orm import Session

from bluemeld import worker

from conftest import UserClient
from helpers import new_board, outcomes, to_management
from plan_kit import (
    added,
    another_question,
    answer,
    ask,
    board,
    board_plan,
    close,
    done,
    edit_question,
    link,
    link_board,
    links_recorded,
    listed_question,
    live_updates,
    merge,
    order_of_work,
    past_retention,
    plan_list,
    plan_url,
    remove_question,
    requirement,
    served_by,
    set_level,
    stored_links,
    unlinked,
    worked_in,
)
from small_org import SmallOrg

QUESTION_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The question was not found")
BOARD_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The investigation was not found")
MERGED = (HTTPStatus.CONFLICT, "Investigation #1 was merged into another one, which has its links now")
EMPTIED = (
    HTTPStatus.CONFLICT,
    "Investigation #1 is past its retention and was emptied, so it can't be linked to a question",
)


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


def _emptied_board(org: SmallOrg, db: Session, monkeypatch: pytest.MonkeyPatch) -> str:
    """An investigation that retention has emptied, and kept for its accepted report; its id."""
    b = new_board(org.lead, org.ws_id)
    version = to_management(org.lead, org.intel_lead, b["ttp"]["id"])
    org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept", json={})
    done(close(org.lead, b["id"]))
    past_retention(org, monkeypatch)
    assert worker.retention_sweep() == 1
    return str(b["id"])


# ---- from either side -------------------------------------------------------------------------------------


def test_a_question_linked_to_investigations_shows_them_in_their_order(org, hunter, q):
    first, second = board(hunter, org, "First sighting"), board(hunter, org, "Second sighting")

    answered = done(link(hunter, org, q, [second, first]))

    shown = [
        {"id": first, "number": 1, "title": "First sighting", "status": "open", "ttp_reports": 0},
        {"id": second, "number": 2, "title": "Second sighting", "status": "open", "ttp_reports": 0},
    ]
    assert answered["investigations"] == shown
    assert listed_question(org.lead, org, q)["investigations"] == shown
    assert served_by(hunter, first) == served_by(hunter, second) == [q]


def test_an_investigation_linked_to_questions_shows_on_each(org, hunter, hyp, q):
    other, inv = another_question(org, hyp), board(hunter, org)

    answered = done(link_board(hunter, inv, [q, other]))

    assert [each["id"] for each in answered["questions"]] == [q, other]
    assert board_plan(org.lead, inv) == answered
    assert worked_in(org.lead, org, q) == worked_in(org.lead, org, other) == [inv]


def test_what_is_not_named_stays_as_it_is(org, hunter, hyp, q):
    other = another_question(org, hyp)
    first, second, third = (board(hunter, org, title) for title in ("One", "Two", "Three"))
    done(link(hunter, org, q, [first, second]))

    done(link(hunter, org, q, [third], [first]))
    done(link_board(hunter, second, [other]))

    assert worked_in(hunter, org, q) == [second, third]
    assert served_by(hunter, second) == [q, other]


def test_linking_what_is_linked_and_unlinking_what_is_not_changes_nothing(org, db, hunter, q, monkeypatch):
    linked, other = board(hunter, org), board(hunter, org, "Something else")
    done(link(hunter, org, q, [linked]))
    before, sent = links_recorded(db), live_updates(monkeypatch)

    done(link(hunter, org, q, [linked], [other]))
    done(link_board(hunter, linked, [q]))
    done(link_board(hunter, other, [], [q]))

    assert worked_in(hunter, org, q) == [linked]
    assert links_recorded(db) == before and not sent


@pytest.mark.parametrize(("side", "named"), [("question", "investigation"), ("investigation", "question")])
def test_one_thing_is_not_both_linked_and_unlinked(org, hunter, q, side, named):
    inv = board(hunter, org)
    message = f"Choose whether to link or to unlink each {named}, and not both"

    refused = link(hunter, org, q, [inv], [inv]) if side == "question" else link_board(hunter, inv, [q], [q])

    assert outcomes([refused]) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)]
    assert worked_in(hunter, org, q) == []


def test_a_closed_investigation_can_be_linked(org, hunter, q):
    inv = board(hunter, org)
    done(close(org.lead, inv))

    done(link(hunter, org, q, [inv]))

    (shown,) = listed_question(hunter, org, q)["investigations"]
    assert (shown["id"], shown["status"]) == (inv, "closed")


def test_an_investigations_reports_are_counted_without_the_withdrawn_ones(org, hunter, q):
    inv = new_board(org.lead, org.ws_id)["id"]
    second = org.lead.ok("post", f"/v1/investigations/{inv}/ttp-reports", json={"attack_id": "T1059.001"})["id"]
    done(link(hunter, org, q, [inv]))
    assert listed_question(hunter, org, q)["investigations"][0]["ttp_reports"] == 2

    org.lead.ok("post", f"/v1/ttp-reports/{second}/withdraw", json={"reason": "A duplicate"})

    assert listed_question(hunter, org, q)["investigations"][0]["ttp_reports"] == 1


# ---- who links them ---------------------------------------------------------------------------------------


def test_the_team_and_the_intel_cell_link_them(org, hunter, q):
    for c in (hunter, org.lead, org.intel_lead):
        inv = board(hunter, org)
        done(link(c, org, q, [inv]))
        done(link_board(c, inv, [], [q]))
        assert (plan_list(c, org)["links"], board_plan(c, inv)["links"]) == (True, True)


def test_management_reads_the_links_and_changes_none(org, hunter, q):
    inv = board(hunter, org)
    refused = (HTTPStatus.FORBIDDEN, "Only the team and the Intel cell link investigations to questions")

    assert outcomes([link(org.mgmt, org, q, [inv])]) == [refused]
    assert outcomes([org.mgmt.get(plan_url(org, "/investigations"))]) == [refused]
    assert plan_list(org.mgmt, org)["links"] is False
    assert worked_in(hunter, org, q) == []


def test_an_investigations_place_on_the_plan_is_for_the_team_and_the_intel_cell(org, hunter, q):
    """Those who may open the investigation for another reason are told nothing of it either."""
    inv = new_board(org.lead, org.ws_id)
    done(link(hunter, org, q, [inv["id"]]))
    to_management(org.lead, org.intel_lead, inv["ttp"]["id"])
    org.lead.ok("post", f"/v1/investigations/{inv['id']}/assistance-requests", json={"question": "Which EDR?"})
    gold = org.person("gold@other.test", [{"role": "gold"}])
    other_team = org.person("other@other.test", [{"role": "lead", "workspace_id": org.workspace("Another team")}])
    assert gold.get(f"/v1/investigations/{inv['id']}").status_code == HTTPStatus.OK
    assert org.mgmt.get(f"/v1/management/investigations/{inv['id']}").status_code == HTTPStatus.OK

    for c in (org.mgmt, gold, other_team, org.admin):
        asked = [c.get(f"/v1/investigations/{inv['id']}/plan"), link_board(c, inv["id"], [], [q])]
        assert outcomes(asked) == [BOARD_NOT_FOUND] * 2
    headers = org.bearer(org.api_client(["reports:read", "links:write"], workspace_ids=[org.ws_id]))
    service = org.anon.get(f"/v1/investigations/{inv['id']}/plan", headers=headers)
    assert outcomes([service]) == [BOARD_NOT_FOUND]
    assert served_by(hunter, inv["id"]) == [q]


# ---- what can be linked -----------------------------------------------------------------------------------


def test_only_the_teams_own_investigations_are_linked(org, hunter, q):
    other_ws = org.workspace("Another team")
    other = org.person("other@other.test", [{"role": "lead", "workspace_id": other_ws}])
    theirs = other.ok("post", f"/v1/workspaces/{other_ws}/investigations", json={"title": "Theirs"})
    ours = board(hunter, org)

    refused = link(org.intel_lead, org, q, [ours, theirs["investigation"]["id"]])

    assert outcomes([refused, link(hunter, org, q, [ours, "inv_x"])]) == [BOARD_NOT_FOUND] * 2
    assert worked_in(hunter, org, q) == []  # nor the one that could have been


def test_only_questions_on_the_teams_plan_are_linked(org, hunter, hyp, q):
    inv, removed = board(hunter, org), another_question(org, hyp)
    done(remove_question(org.mgmt, org, removed))
    suggested = done(ask(hunter, org, "Suggested?", hypothesis_id=hyp))["id"]
    change = done(edit_question(hunter, org, q, text="In better words?"))["change"]["id"]

    for pq_id in (removed, suggested, change, "pqn_x"):
        refused = [link_board(hunter, inv, [q, pq_id]), link_board(hunter, inv, [], [pq_id])]
        refused.append(link(hunter, org, pq_id, [inv]))
        assert outcomes(refused) == [QUESTION_NOT_FOUND] * 3
    assert served_by(hunter, inv) == []


def test_another_teams_question_is_not_found(org, hunter, q):
    other_ws = org.workspace("Another team")
    other = org.person("other@other.test", [{"role": "lead", "workspace_id": other_ws}])
    theirs = other.ok("post", f"/v1/workspaces/{other_ws}/investigations", json={"title": "Theirs"})["investigation"]

    refused = [link_board(other, theirs["id"], [q]), link_board(org.intel_lead, theirs["id"], [q])]

    assert outcomes(refused) == [QUESTION_NOT_FOUND] * 2


def test_a_merged_investigation_is_not_linked(org, hunter, hyp, q):
    merged, kept = board(hunter, org), board(hunter, org, "The same beacon")
    done(merge(org.lead, merged, kept))

    refused = [link(hunter, org, q, [merged]), link(hunter, org, q, [], [merged]), link_board(hunter, merged, [q])]

    assert outcomes(refused) == [MERGED] * 3
    assert board_plan(hunter, merged) == {"questions": [], "links": False}


def test_an_investigation_retention_emptied_is_not_linked(org, db, hunter, q, monkeypatch):
    emptied = _emptied_board(org, db, monkeypatch)

    refused = [link(hunter, org, q, [emptied]), link_board(hunter, emptied, [q])]

    assert outcomes(refused) == [EMPTIED] * 2
    assert board_plan(hunter, emptied) == {"questions": [], "links": False}


def test_the_investigations_offered_are_the_ones_that_can_be_linked(org, db, hunter, monkeypatch):
    _emptied_board(org, db, monkeypatch)
    merged, kept, closed = (board(hunter, org, title) for title in ("The same beacon", "A beacon", "A false alarm"))
    done(merge(org.lead, merged, kept))
    done(close(org.lead, closed))
    draft = org.draft_board()

    offered = hunter.ok("get", plan_url(org, "/investigations"))

    assert [(each["id"], each["status"]) for each in offered] == [(draft, "draft"), (closed, "closed"), (kept, "open")]
    assert offered == org.intel_lead.ok("get", plan_url(org, "/investigations"))
    assert offered[2] == {"id": kept, "number": 3, "title": "A beacon", "status": "open"}


# ---- what an investigation shows --------------------------------------------------------------------------


def test_an_investigation_lists_its_questions_as_the_plan_does_in_the_order_they_are_worked(org, hunter, hyp, q):
    req = requirement(org)
    low = another_question(org, hyp, "The last one?", level="low")
    under_requirement = done(ask(org.mgmt, org, "Straight under it?", requirement_id=req))["id"]
    inv = board(hunter, org)
    done(link_board(hunter, inv, [low, under_requirement, q]))
    done(set_level(org.lead, org, under_requirement, "high"))
    done(answer(org.mgmt, org, q))

    shown = board_plan(hunter, inv)["questions"]

    assert [(each["id"], each["under"]) for each in shown] == [
        (under_requirement, {"kind": "requirement", "text": "How did they get in?"}),
        (q, {"kind": "hypothesis", "text": "The actor got in through a phishing attachment"}),
        (low, {"kind": "hypothesis", "text": "The actor got in through a phishing attachment"}),
    ]
    on_the_plan = {each["id"]: each for each in plan_list(hunter, org)["questions"]}
    for each in shown:
        assert each == {**on_the_plan[each["id"]], "under": each["under"], "worked_rows": []}
    assert order_of_work(hunter, org)[0] == ("high", "Straight under it?")


def test_a_question_taken_off_the_plan_drops_out_of_its_investigations(org, db, hunter, q):
    inv = board(hunter, org)
    done(link(hunter, org, q, [inv]))
    assert unlinked(hunter, org) == []

    done(remove_question(org.mgmt, org, q))

    assert board_plan(hunter, inv)["questions"] == []
    assert unlinked(hunter, org) == [inv]  # it serves nothing that is on the plan
    assert stored_links(db) == {(q, inv)}  # kept, as its answers are


def test_the_plan_lists_the_investigations_being_worked_that_serve_no_question(org, hunter, hyp, q):
    linked, loose, closed, merged = (board(hunter, org, title) for title in ("Linked", "Loose", "Closed", "Merged"))
    draft = org.draft_board()
    done(link(hunter, org, q, [linked]))
    done(close(org.lead, closed))
    done(merge(org.lead, merged, linked))

    listed = plan_list(org.lead, org)["unlinked"]

    assert listed == [
        {"id": loose, "number": 2, "title": "Loose", "status": "open"},
        {"id": draft, "number": 5, "title": "Alert: rare domain", "status": "draft"},
    ]
    done(link(hunter, org, q, [], [linked]))
    assert unlinked(hunter, org) == [linked, loose, draft]
