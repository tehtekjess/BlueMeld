"""Two requests that change one team's questions at the same instant (SPEC 4.22), as test_races_plan.py tests its
hypotheses. Answering one takes the question's own row and not the team's, so what else changes a question has to take
that row too: PostgreSQL shows it when one doesn't, and SQLite, which has one lock for all writes, can't."""

from __future__ import annotations

from collections.abc import Sequence
from concurrent.futures import Future, ThreadPoolExecutor, wait
from functools import partial
from http import HTTPStatus
from threading import Event
from typing import Any, Final

import pytest

from bluemeld.plan import hypotheses, question_answers, question_order, question_owners, questions, service, suggested
from bluemeld.requirements import service as requirements

from conftest import UserClient
from helpers import at_once, held_together, outcomes, tab
from plan_kit import (
    QUESTION,
    add,
    added,
    answer,
    ask,
    decide_question,
    done,
    edit_question,
    listed_question,
    move,
    order_of_work,
    plan_list,
    remove,
    remove_question,
    reopen,
    requirement,
    set_level,
    set_owner,
)
from small_org import SmallOrg

OK = (HTTPStatus.OK, None)
CREATED = (HTTPStatus.CREATED, None)
NOT_WAITING = (HTTPStatus.CONFLICT, "That suggestion is not waiting for approval")
NOT_FOUND = (HTTPStatus.NOT_FOUND, "The question was not found")
HAS_QUESTIONS = (HTTPStatus.CONFLICT, "Move or remove its questions first")
JUST_ANSWERED = (HTTPStatus.CONFLICT, "The question has just been answered. Read the new answer first")
SAID = "In better words?"
# How long a request under way waits for the other one to get going, and then to finish, which it can't when it needs a
# row this one holds.
UNDER_WAY_SECONDS: Final = 30
MEANWHILE_SECONDS: Final = 1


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
def q(org: SmallOrg, hyp: str) -> dict[str, Any]:
    """A question on the team's plan, under `hyp`, as the API returned it."""
    return done(ask(org.mgmt, org, hypothesis_id=hyp))


def _race(monkeypatch: pytest.MonkeyPatch, targets: Sequence[tuple[Any, str]], sends: Sequence[Any]) -> list[Any]:
    """The responses to `sends`, which all reach the functions in `targets` at the same instant."""
    with held_together(monkeypatch, targets, len(sends)):
        return at_once(sends)


def _during(monkeypatch: pytest.MonkeyPatch, send: Any, rival: Any, *, calls: str) -> list[Any]:
    """The responses to `send` and to `rival`, which is sent once `send` has made its change and not yet committed it.
    `send` goes on once the rival has read the question and called `calls` (in question_answers.py), and is done or has
    waited MEANWHILE_SECONDS for what `send` holds."""
    announce, called = service.announce, getattr(question_answers, calls)
    rivals: list[Future[Any]] = []
    under_way = Event()

    def called_by_rival(*args, **kwargs):
        under_way.set()
        return called(*args, **kwargs)

    with ThreadPoolExecutor(max_workers=1) as pool, monkeypatch.context() as patch:

        def meanwhile(db, ws_id):
            if not rivals:  # the rival's own announcement goes straight on
                rivals.append(pool.submit(rival))
                assert under_way.wait(UNDER_WAY_SECONDS)
                wait(rivals, timeout=MEANWHILE_SECONDS)
            announce(db, ws_id)

        patch.setattr(service, "announce", meanwhile)
        patch.setattr(question_answers, calls, called_by_rival)
        return [send(), rivals[0].result()]


# ---- answering and reopening ------------------------------------------------------------------------------


def test_a_question_answered_as_it_is_reopened_is_answered(app, org, hunter, q, monkeypatch):
    """Whoever reopens it read the first answer, so the second is not the one they say is wrong."""
    done(answer(org.mgmt, org, q["id"], "No."))
    sends = [
        partial(reopen, tab(app, hunter), org, q["id"]),
        partial(answer, tab(app, org.mgmt), org, q["id"], "Yes: d.ortiz did."),
    ]

    responses = _race(monkeypatch, [(question_answers, "reopen"), (question_answers, "answer")], sends)

    reopened, answered = outcomes(responses)
    assert answered == OK and reopened in (OK, JUST_ANSWERED)
    now = listed_question(org.mgmt, org, q["id"])
    assert (now["status"], now["answer"]["text"], now["reopened"]) == ("answered", "Yes: d.ortiz did.", None)


def test_an_answer_given_while_a_question_is_being_reopened_is_not_reopened(app, org, hunter, q, monkeypatch):
    done(answer(org.mgmt, org, q["id"], "No."))
    reopening = partial(reopen, tab(app, hunter), org, q["id"])
    answering = partial(answer, tab(app, org.mgmt), org, q["id"], "Yes: d.ortiz did.")

    responses = _during(monkeypatch, reopening, answering, calls="answer")

    assert outcomes(responses) == [OK, OK]
    now = listed_question(org.mgmt, org, q["id"])
    assert (now["status"], now["answer"]["text"], now["reopened"]) == ("answered", "Yes: d.ortiz did.", None)


def test_a_question_is_not_reopened_while_it_is_being_answered_again(app, org, hunter, q, monkeypatch):
    done(answer(org.mgmt, org, q["id"], "No."))
    reopening = partial(reopen, tab(app, hunter), org, q["id"])
    answering = partial(answer, tab(app, org.mgmt), org, q["id"], "Yes: d.ortiz did.")

    responses = _during(monkeypatch, answering, reopening, calls="reopen")

    assert outcomes(responses) == [OK, JUST_ANSWERED]
    now = listed_question(org.mgmt, org, q["id"])
    assert (now["status"], now["answer"]["text"], now["reopened"]) == ("answered", "Yes: d.ortiz did.", None)


def test_two_people_reopening_a_question_at_once_leave_one_reason(app, org, hunter, q, monkeypatch):
    done(answer(org.mgmt, org, q["id"]))
    people = {c.me["user"]["id"]: c for c in (hunter, org.lead)}
    sends = [partial(reopen, tab(app, c), org, q["id"], f"Asked by {i}") for i, c in people.items()]

    responses = _race(monkeypatch, [(question_answers, "reopen")], sends)

    assert sorted(r.status_code for r in responses) == [HTTPStatus.OK, HTTPStatus.CONFLICT]
    why = listed_question(org.mgmt, org, q["id"])["reopened"]
    assert why["why"] == f"Asked by {why['by']['id']}"


def test_a_question_moved_as_it_and_the_one_beside_it_are_answered_keeps_both(app, org, hyp, monkeypatch):
    first, second = (done(ask(org.mgmt, org, text, hypothesis_id=hyp))["id"] for text in ("A?", "B?"))
    sends = [
        partial(move, tab(app, org.lead), org, second, "up"),
        partial(answer, tab(app, org.mgmt), org, first, "One"),
        partial(answer, tab(app, org.intel_lead), org, second, "Two"),
    ]

    responses = _race(monkeypatch, [(question_order, "move"), (question_answers, "answer")], sends)

    assert outcomes(responses) == [OK] * len(sends)
    listed = plan_list(org.mgmt, org)["questions"]
    assert [(each["text"], each["answer"]["text"]) for each in listed] == [("B?", "Two"), ("A?", "One")]


@pytest.mark.parametrize("what", ["reworded", "level", "owner"])
def test_a_question_changed_as_it_is_answered_keeps_both(app, org, q, monkeypatch, what):
    owner = org.lead.me["user"]["id"]
    change, target = {
        "reworded": (partial(edit_question, tab(app, org.mgmt), org, q["id"], text=SAID), (questions, "edit")),
        "level": (partial(set_level, tab(app, org.lead), org, q["id"], "low"), (question_order, "set_level")),
        "owner": (partial(set_owner, tab(app, org.lead), org, q["id"], owner), (question_owners, "set_owner")),
    }[what]
    sends = [change, partial(answer, tab(app, org.intel_lead), org, q["id"], "No.")]

    responses = _race(monkeypatch, [target, (question_answers, "answer")], sends)

    assert outcomes(responses) == [OK, OK]
    now = listed_question(org.mgmt, org, q["id"])
    changed = {"reworded": now["text"] == SAID, "level": now["level"] == "low", "owner": now["owner"] is not None}
    assert changed[what] and (now["status"], now["answer"]["text"]) == ("answered", "No.")


def test_a_question_answered_as_it_is_removed_is_off_the_plan(app, org, q, monkeypatch):
    sends = [
        partial(answer, tab(app, org.intel_lead), org, q["id"]),
        partial(remove_question, tab(app, org.mgmt), org, q["id"]),
    ]

    responses = _race(monkeypatch, [(question_answers, "answer"), (questions, "remove")], sends)

    answered, removed = outcomes(responses)
    assert removed == OK and answered in (OK, NOT_FOUND)
    assert plan_list(org.mgmt, org)["questions"] == []


def test_a_change_approved_as_its_question_is_answered_keeps_both(app, org, hunter, q, monkeypatch):
    change = done(edit_question(hunter, org, q["id"], text=SAID))["change"]
    sends = [
        partial(decide_question, tab(app, org.mgmt), org, change["id"], "approve"),
        partial(answer, tab(app, org.intel_lead), org, q["id"], "No."),
    ]

    responses = _race(monkeypatch, [(questions, "approve"), (question_answers, "answer")], sends)

    assert outcomes(responses) == [OK, OK]
    now = listed_question(org.mgmt, org, q["id"])
    assert (now["text"], now["status"], now["answer"]["text"]) == (SAID, "answered", "No.")


# ---- suggesting and deciding ------------------------------------------------------------------------------


def test_an_approval_and_a_withdrawal_at_once_leave_one_of_them(app, org, hunter, hyp, monkeypatch):
    suggestion = done(ask(hunter, org, hypothesis_id=hyp))
    sends = [
        partial(decide_question, tab(app, org.mgmt), org, suggestion["id"], "approve"),
        partial(decide_question, tab(app, hunter), org, suggestion["id"], "withdraw"),
    ]

    responses = _race(monkeypatch, [(questions, "approve"), (questions, "withdraw")], sends)

    assert sorted(outcomes(responses)) == [OK, NOT_WAITING]
    on_the_plan = [each["id"] for each in plan_list(org.mgmt, org)["questions"]]
    assert on_the_plan == ([suggestion["id"]] if outcomes(responses)[0] == OK else [])


def test_an_approval_never_puts_words_on_the_plan_that_were_changed_at_that_instant(app, org, hunter, hyp, monkeypatch):
    suggestion = done(ask(hunter, org, hypothesis_id=hyp))
    sends = [
        partial(decide_question, tab(app, org.mgmt), org, suggestion["id"], "approve"),
        partial(edit_question, tab(app, hunter), org, suggestion["id"], text=SAID),
    ]

    responses = _race(monkeypatch, [(questions, "approve"), (questions, "edit")], sends)

    approved, reworded = outcomes(responses)
    assert reworded == OK and approved in (OK, NOT_WAITING)
    (now,) = plan_list(org.mgmt, org)["questions"]
    if approved == OK:
        assert (now["state"], now["text"], now["change"]["text"]) == ("current", QUESTION, SAID)
    else:
        assert (now["state"], now["text"], now["change"]) == ("suggested", SAID, None)


def test_suggestions_of_two_kinds_at_once_never_pass_the_twenty(app, org, hunter, hyp, monkeypatch):
    for n in range(suggested.MAX_WAITING - 1):
        done(ask(hunter, org, f"Question {n}?", hypothesis_id=hyp))
    sends = [
        partial(ask, tab(app, hunter), org, "One more?", hypothesis_id=hyp),
        partial(add, tab(app, org.lead), org, "One more"),
    ]

    responses = _race(monkeypatch, [(questions, "add"), (hypotheses, "add")], sends)

    (refusal,) = [r for r in outcomes(responses) if r != CREATED]
    assert refusal[0] == HTTPStatus.CONFLICT and refusal[1].startswith("20 suggestions are waiting for approval")
    lists = plan_list(org.mgmt, org)
    waiting = [row for row in lists["hypotheses"] + lists["questions"] if row["state"] == "suggested"]
    assert len(waiting) == suggested.MAX_WAITING


def test_adding_and_approving_at_once_never_overfill_the_plan(app, org, hunter, hyp, monkeypatch):
    monkeypatch.setattr(questions, "MAX_CURRENT", 1)
    suggestion = done(ask(hunter, org, hypothesis_id=hyp))
    sends = [
        partial(ask, tab(app, org.mgmt), org, "Another?", hypothesis_id=hyp),
        partial(decide_question, tab(app, org.intel_lead), org, suggestion["id"], "approve"),
    ]

    responses = _race(monkeypatch, [(questions, "add"), (questions, "approve")], sends)

    (refusal,) = [r for r in outcomes(responses) if r not in (OK, CREATED)]
    assert refusal == (HTTPStatus.CONFLICT, "Keep to 1 questions: remove one first")
    assert len(order_of_work(org.mgmt, org)) == 1


@pytest.mark.parametrize("status", ["closed", "open"])
def test_a_question_approved_as_its_requirement_changes_neither_waits_for_the_other(
    app, org, hunter, monkeypatch, status
):
    """The plan's routes hold the team's row and the suggestion's, and the requirement's own routes the requirement's
    and the organization's, so neither waits for what the other holds."""
    req_id = requirement(org)
    suggestion = done(ask(hunter, org, requirement_id=req_id))
    if status == "open":
        org.mgmt.ok("patch", f"/v1/requirements/{req_id}", json={"status": "closed"})
    sends = [
        partial(decide_question, tab(app, org.mgmt), org, suggestion["id"], "approve"),
        partial(tab(app, org.intel_lead).patch, f"/v1/requirements/{req_id}", json={"status": status}),
    ]

    responses = _race(monkeypatch, [(questions, "approve"), (requirements, "set_status")], sends)

    approved, changed = outcomes(responses)
    off_list = (HTTPStatus.CONFLICT, "The requirement it would sit under is no longer on the list")
    assert changed == OK and approved in (OK, off_list)
    now = listed_question(org.mgmt, org, suggestion["id"])
    assert now["state"] == ("current" if approved == OK else "suggested")
    assert now["requirement"]["on_list"] is (status == "open")


# ---- a hypothesis and its questions -----------------------------------------------------------------------


def test_a_question_added_as_its_hypothesis_is_removed_never_sits_under_one_off_the_plan(app, org, hyp, monkeypatch):
    sends = [
        partial(ask, tab(app, org.mgmt), org, hypothesis_id=hyp),
        partial(remove, tab(app, org.intel_lead), org, hyp),
    ]

    responses = _race(monkeypatch, [(questions, "add"), (hypotheses, "remove")], sends)

    assert outcomes(responses) in (
        [CREATED, HAS_QUESTIONS],
        [(HTTPStatus.NOT_FOUND, "The hypothesis was not found"), OK],
    )
    lists = plan_list(org.mgmt, org)
    assert len(lists["questions"]) == len(lists["hypotheses"]) == (outcomes(responses)[0] == CREATED)


def test_a_question_suggested_as_its_hypothesis_is_removed_never_waits_for_nothing(app, org, hunter, hyp, monkeypatch):
    sends = [
        partial(ask, tab(app, hunter), org, hypothesis_id=hyp),
        partial(remove, tab(app, org.mgmt), org, hyp),
    ]

    responses = _race(monkeypatch, [(questions, "add"), (hypotheses, "remove")], sends)

    suggestion, removed = outcomes(responses)
    assert removed == OK and suggestion in (CREATED, (HTTPStatus.NOT_FOUND, "The hypothesis was not found"))
    assert plan_list(org.mgmt, org)["questions"] == []
    assert org.mgmt.ok("get", "/v1/plans/waiting")["questions"] == []


def test_a_question_approved_as_its_hypothesis_is_removed_never_sits_under_one_off_the_plan(
    app, org, hunter, hyp, monkeypatch
):
    suggestion = done(ask(hunter, org, hypothesis_id=hyp))
    sends = [
        partial(decide_question, tab(app, org.mgmt), org, suggestion["id"], "approve"),
        partial(remove, tab(app, org.intel_lead), org, hyp),
    ]

    responses = _race(monkeypatch, [(questions, "approve"), (hypotheses, "remove")], sends)

    assert outcomes(responses) in ([OK, HAS_QUESTIONS], [NOT_WAITING, OK])
    lists = plan_list(org.mgmt, org)
    assert len(lists["questions"]) == len(lists["hypotheses"]) == (outcomes(responses)[0] == OK)


def test_a_question_moved_as_the_hypothesis_it_goes_to_is_removed_never_sits_under_one_off_the_plan(
    app, org, hunter, q, monkeypatch
):
    there = added(org.mgmt, org, "Another")["id"]
    change = done(edit_question(hunter, org, q["id"], hypothesis_id=there))["change"]
    sends = [
        partial(decide_question, tab(app, org.mgmt), org, change["id"], "approve"),
        partial(remove, tab(app, org.intel_lead), org, there),
    ]

    responses = _race(monkeypatch, [(questions, "approve"), (hypotheses, "remove")], sends)

    assert outcomes(responses) in ([OK, HAS_QUESTIONS], [NOT_WAITING, OK])
    moved = outcomes(responses)[0] == OK
    assert listed_question(org.mgmt, org, q["id"])["hypothesis_id"] == (there if moved else q["hypothesis_id"])
    assert (there in {h["id"] for h in plan_list(org.mgmt, org)["hypotheses"]}) is moved


# ---- the order --------------------------------------------------------------------------------------------


def test_two_moves_at_once_are_both_made(app, org, hyp, monkeypatch):
    ids = [done(ask(org.mgmt, org, text, hypothesis_id=hyp, level="high"))["id"] for text in "ABCD"]
    sends = [
        partial(move, tab(app, org.mgmt), org, ids[3], "up"),
        partial(move, tab(app, org.lead), org, ids[0], "down"),
    ]

    responses = _race(monkeypatch, [(question_order, "move")], sends)

    assert outcomes(responses) == [OK, OK]
    assert order_of_work(org.mgmt, org) == [("high", text) for text in "BADC"]


def test_one_question_moved_twice_at_once_moves_two_places(app, org, hyp, monkeypatch):
    ids = [done(ask(org.mgmt, org, text, hypothesis_id=hyp, level="high"))["id"] for text in "ABC"]
    sends = [partial(move, tab(app, c), org, ids[2], "up") for c in (org.mgmt, org.lead)]

    responses = _race(monkeypatch, [(question_order, "move")], sends)

    assert outcomes(responses) == [OK, OK]
    assert order_of_work(org.mgmt, org) == [("high", text) for text in "CAB"]


@pytest.mark.parametrize("rival", ["its level", "the one above removed", "itself removed"])
def test_a_question_moved_as_the_order_changes_leaves_every_question_a_place(app, org, hyp, monkeypatch, rival):
    _a, b, c = (done(ask(org.mgmt, org, text, hypothesis_id=hyp, level="high"))["id"] for text in "ABC")
    change, target = {
        "its level": (partial(set_level, tab(app, org.mgmt), org, c, "low"), (question_order, "set_level")),
        "the one above removed": (partial(remove_question, tab(app, org.mgmt), org, b), (questions, "remove")),
        "itself removed": (partial(remove_question, tab(app, org.mgmt), org, c), (questions, "remove")),
    }[rival]

    responses = _race(
        monkeypatch, [(question_order, "move"), target], [partial(move, tab(app, org.lead), org, c, "up"), change]
    )

    moved, changed = outcomes(responses)
    assert changed == OK and moved in (OK, NOT_FOUND)
    left = {"its level": "ABC", "the one above removed": "AC", "itself removed": "AB"}[rival]
    assert sorted(text for _level, text in order_of_work(org.mgmt, org)) == list(left)
    # each still has a place of its own: the last moves up past every other
    last = plan_list(org.mgmt, org)["questions"][-1]["id"]
    while move(org.mgmt, org, last, "up").status_code == HTTPStatus.OK:
        pass
    assert plan_list(org.mgmt, org)["questions"][0]["id"] == last


def test_a_question_moved_to_a_requirement_as_it_closes_neither_waits_for_the_other(app, org, hunter, q, monkeypatch):
    req_id = requirement(org)
    change = done(edit_question(hunter, org, q["id"], requirement_id=req_id))["change"]
    sends = [
        partial(decide_question, tab(app, org.mgmt), org, change["id"], "approve"),
        partial(tab(app, org.intel_lead).patch, f"/v1/requirements/{req_id}", json={"status": "closed"}),
    ]

    responses = _race(monkeypatch, [(questions, "approve"), (requirements, "set_status")], sends)

    approved, closed = outcomes(responses)
    assert closed == OK and approved[0] in (HTTPStatus.OK, HTTPStatus.CONFLICT)
    now = listed_question(org.mgmt, org, q["id"])
    assert (now["requirement"] is not None) == (approved == OK)
    assert (now["hypothesis_id"] is None) == (approved == OK)


def test_questions_that_join_one_level_at_once_take_places_of_their_own(app, org, hunter, hyp, monkeypatch):
    lower = done(ask(org.mgmt, org, "Lower?", hypothesis_id=hyp, level="low"))["id"]
    suggestion = done(ask(hunter, org, "Suggested?", hypothesis_id=hyp, level="high"))["id"]
    sends = [
        partial(ask, tab(app, org.mgmt), org, "Added?", hypothesis_id=hyp, level="high"),
        partial(decide_question, tab(app, org.intel_lead), org, suggestion, "approve"),
        partial(set_level, tab(app, org.lead), org, lower, "high"),
    ]

    responses = _race(monkeypatch, [(questions, "add"), (questions, "approve"), (question_order, "set_level")], sends)

    assert sorted(outcomes(responses)) == [OK, OK, CREATED]
    joined = order_of_work(org.mgmt, org)
    # each has a place of its own, so each move changes one
    done(move(org.mgmt, org, lower, "up" if joined[0][1] != "Lower?" else "down"))
    assert sorted(joined) == sorted(order_of_work(org.mgmt, org)) and joined != order_of_work(org.mgmt, org)
