"""What becomes of the links between a team's questions and its investigations (SPEC 2.21) as an investigation is
started, closed, merged or removed by retention; and who is told, what is recorded, and what never leaves the plan.
Making them is in test_plan_links.py."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld import worker
from bluemeld.boards.models import Investigation
from bluemeld.plan.models import PlanQuestionInvestigation

from conftest import UserClient
from helpers import new_board, outbox, outcomes, to_management
from plan_kit import (
    added,
    another_question,
    ask,
    board,
    close,
    done,
    link,
    link_board,
    links_recorded,
    listed_question,
    live_updates,
    merge,
    past_retention,
    plan_list,
    remove_question,
    served_by,
    stored_links,
    told,
    worked_in,
)
from small_org import SmallOrg

QUESTION_NOT_FOUND = (HTTPStatus.NOT_FOUND, "The question was not found")
SECRET = "Which of the directors opened the attachment?"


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


# ---- starting and closing an investigation ----------------------------------------------------------------


def test_an_investigation_started_from_a_question_is_linked_to_it(org, db, hunter, q):
    inv = board(hunter, org, plan_question_id=q)

    assert (worked_in(hunter, org, q), served_by(hunter, inv)) == ([inv], [q])
    (entry,) = links_recorded(db)
    assert entry == ("plan.investigation_linked", q, {"workspace_id": org.ws_id, "investigation": inv})


def test_an_investigation_for_a_question_that_is_not_on_the_plan_is_not_started(org, hunter, hyp):
    suggested = done(ask(hunter, org, "Suggested?", hypothesis_id=hyp))["id"]
    url = f"/v1/workspaces/{org.ws_id}/investigations"

    refused = [hunter.post(url, json={"title": "Beacon", "plan_question_id": pq_id}) for pq_id in (suggested, "pqn_x")]

    assert outcomes(refused) == [QUESTION_NOT_FOUND] * 2
    assert hunter.ok("get", url) == []
    assert board_number(hunter, board(hunter, org)) == 1  # the refused ones took no number


def board_number(c: UserClient, inv_id: str) -> int:
    """An investigation's number."""
    return int(c.ok("get", f"/v1/investigations/{inv_id}")["investigation"]["number"])


def test_an_investigation_linked_to_another_and_to_a_question_is_both(org, hunter, q):
    first = board(hunter, org)

    second = board(hunter, org, "Seen again", link_to=first, plan_question_id=q)

    header = hunter.ok("get", f"/v1/investigations/{second}")
    assert [each["other"]["id"] for each in header["links"]] == [first]
    assert served_by(hunter, second) == [q]


def test_closing_an_investigation_says_which_questions_it_served(org, db, hunter, hyp, q):
    inv, other = board(hunter, org), another_question(org, hyp)
    done(link(hunter, org, q, [inv]))

    done(close(org.lead, inv, plan_questions={"add": [other], "remove": [q]}))

    assert served_by(hunter, inv) == [other]
    assert [(action, question) for action, question, _ in links_recorded(db)] == [
        ("plan.investigation_linked", q),
        ("plan.investigation_linked", other),
        ("plan.investigation_unlinked", q),
    ]


@pytest.mark.parametrize("body", [{}, {"plan_questions": None}, {"plan_questions": {}}], ids=["absent", "null", "none"])
def test_closing_an_investigation_without_saying_leaves_its_links(org, hunter, q, body):
    inv = board(hunter, org)
    done(link(hunter, org, q, [inv]))

    done(close(org.lead, inv, **body))

    assert served_by(hunter, inv) == [q]


@pytest.mark.parametrize(
    ("body", "refusal"),
    [
        ({"add": ["pqn_x"]}, QUESTION_NOT_FOUND),
        (
            {"add": ["pqn_x"], "remove": ["pqn_x"]},
            (HTTPStatus.UNPROCESSABLE_ENTITY, "Choose whether to link or to unlink each question, and not both"),
        ),
    ],
    ids=["unknown", "both ways"],
)
def test_a_refused_link_leaves_the_investigation_open(org, hunter, q, body, refusal):
    inv = board(hunter, org)
    done(link(hunter, org, q, [inv]))

    refused = close(org.lead, inv, plan_questions=body)

    assert outcomes([refused]) == [refusal]
    header = hunter.ok("get", f"/v1/investigations/{inv}")["investigation"]
    assert header["raw_status"] == "open" and served_by(hunter, inv) == [q]


def test_closing_a_closed_investigation_changes_no_links(org, hunter, q):
    inv = board(hunter, org)
    done(close(org.lead, inv))

    refused = close(org.lead, inv, plan_questions={"add": [q]})

    assert outcomes([refused]) == [(HTTPStatus.CONFLICT, "Only an open board can be closed")]
    assert served_by(hunter, inv) == []


# ---- merging and retention --------------------------------------------------------------------------------


def test_a_merge_takes_the_links_to_the_investigation_that_survives(org, db, hunter, hyp, q):
    both, other = another_question(org, hyp), another_question(org, hyp, "And then?")
    dup, survivor = board(hunter, org), board(hunter, org, "The same beacon")
    done(link_board(hunter, dup, [q, both]))
    done(link_board(hunter, survivor, [both, other]))
    removed = another_question(org, hyp, "Off the plan?")
    done(link_board(hunter, dup, [removed]))
    done(remove_question(org.mgmt, org, removed))

    done(merge(org.lead, dup, survivor))

    assert served_by(hunter, survivor) == [q, both, other]
    assert stored_links(db) == {(pq_id, survivor) for pq_id in (q, both, other, removed)}
    assert worked_in(hunter, org, both) == [survivor]


def test_a_merged_link_keeps_who_made_it(org, db, hunter, q):
    dup, survivor = board(hunter, org), board(hunter, org, "The same beacon")
    done(link(hunter, org, q, [dup]))
    before = db.scalars(select(PlanQuestionInvestigation)).one()
    made = (before.linked_by, before.linked_at)

    done(merge(org.lead, dup, survivor))

    db.expunge_all()
    after = db.scalars(select(PlanQuestionInvestigation)).one()
    assert (after.linked_by, after.linked_at) == made and after.linked_by == hunter.me["user"]["id"]


def test_retention_takes_the_links_of_an_investigation_it_removes(org, db, hunter, q, monkeypatch):
    inv = board(hunter, org)
    done(close(org.lead, inv, plan_questions={"add": [q]}))

    past_retention(org, monkeypatch)
    assert worker.retention_sweep() == 1

    assert (stored_links(db), worked_in(hunter, org, q)) == (set(), [])
    assert listed_question(hunter, org, q)["id"] == q


def test_retention_takes_the_links_of_an_investigation_it_empties(org, db, hunter, q, monkeypatch):
    b = new_board(org.lead, org.ws_id)
    version = to_management(org.lead, org.intel_lead, b["ttp"]["id"])
    org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept", json={})
    done(close(org.lead, b["id"], plan_questions={"add": [q]}))

    past_retention(org, monkeypatch)
    assert worker.retention_sweep() == 1

    assert db.get(Investigation, b["id"]) is not None
    assert (stored_links(db), worked_in(hunter, org, q)) == (set(), [])


# ---- told, recorded, and kept to the plan -----------------------------------------------------------------


def test_linking_and_unlinking_are_recorded_each_on_its_question(org, db, hunter, q):
    inv = board(hunter, org)

    done(link(hunter, org, q, [inv]))
    done(link_board(hunter, inv, [], [q]))

    detail = {"workspace_id": org.ws_id, "investigation": inv}
    assert links_recorded(db) == [("plan.investigation_linked", q, detail), ("plan.investigation_unlinked", q, detail)]


def test_the_plans_readers_and_the_investigations_viewers_are_told(org, hunter, q, monkeypatch):
    first, second = board(hunter, org), board(hunter, org, "Seen again")
    sent = live_updates(monkeypatch)
    sent_to_boards: list[tuple[str, str, Any]] = []
    monkeypatch.setattr(
        "bluemeld.plan.links.publish", lambda _db, topic, kind, **data: sent_to_boards.append((topic, kind, data))
    )

    done(link(hunter, org, q, [first, second]))

    assert sent == told(org)
    assert sorted(sent_to_boards) == sorted(
        (f"inv:{inv}", "plan", {"investigation_id": inv}) for inv in (first, second)
    )


def test_linking_leaves_the_investigations_own_activity_alone(org, db, hunter, q):
    inv = board(hunter, org)
    before = org.lead.ok("get", f"/v1/investigations/{inv}")

    done(link(hunter, org, q, [inv]))

    assert org.lead.ok("get", f"/v1/investigations/{inv}") == before


def test_a_merge_tells_the_survivors_viewers_that_its_links_changed(org, hunter, q, monkeypatch):
    dup, survivor = board(hunter, org), board(hunter, org, "The same beacon")
    done(link(hunter, org, q, [dup]))
    sent = live_updates(monkeypatch)
    told_boards: list[str] = []
    monkeypatch.setattr("bluemeld.plan.links.publish", lambda _db, topic, _kind, **_data: told_boards.append(topic))

    done(merge(org.lead, dup, survivor))

    assert (sent, told_boards) == (told(org), [f"inv:{survivor}"])


def test_what_is_linked_never_leaves_the_plan(org, db, hunter, hyp):
    """Gold, executors, service accounts and webhooks read an investigation's header, its cards and what is sent about
    it: none of them says what on the plan it serves."""
    secret = another_question(org, hyp, SECRET)
    inv, survivor = board(hunter, org), board(hunter, org, "The same beacon")
    done(link(hunter, org, secret, [inv]))

    headers = [
        hunter.ok("get", f"/v1/investigations/{inv}"),
        hunter.ok("patch", f"/v1/investigations/{inv}", json={"summary": "Still looking."}),
        done(close(org.lead, inv, plan_questions={"add": [secret]})),
        org.lead.ok("post", f"/v1/investigations/{inv}/reopen"),
    ]
    done(merge(org.lead, inv, survivor))
    headers.append(hunter.ok("get", f"/v1/investigations/{survivor}"))
    cards = [hunter.ok("get", f"/v1/investigations/{each}/cards") for each in (inv, survivor)]
    sent = [event.payload for event in outbox(db)]

    for said in (*headers, cards, sent, hunter.ok("get", f"/v1/workspaces/{org.ws_id}/investigations")):
        assert SECRET not in str(said) and secret not in str(said)
    assert SECRET in str(plan_list(hunter, org))  # where it belongs
