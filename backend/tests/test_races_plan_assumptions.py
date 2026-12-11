"""Two requests at the same instant about an assumption on a team's plan, and the question that tests it (SPEC 4.22), as
test_races_plan_questions.py tests its questions."""

from __future__ import annotations

from collections.abc import Sequence
from concurrent.futures import Future, ThreadPoolExecutor, wait
from functools import partial
from http import HTTPStatus
from threading import Event
from typing import Any, Final

import pytest

from bluemeld.plan import questions, service

from conftest import UserClient
from helpers import at_once, held_together, outcomes, tab
from plan_kit import (
    added,
    ask,
    assumed,
    assumptions,
    done,
    edit_question,
    known_url,
    plan_list,
    rule_out,
)
from small_org import SmallOrg

OK = (HTTPStatus.OK, None)
CREATED = (HTTPStatus.CREATED, None)
NOT_FOUND = (HTTPStatus.NOT_FOUND, "The fact or assumption was not found")
RULED_OUT = (HTTPStatus.CONFLICT, "The assumption has been ruled out")
TESTED_ALREADY = (HTTPStatus.CONFLICT, "A question already tests the assumption")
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
def known_id(org: SmallOrg) -> str:
    """An assumption on the team's plan; its id."""
    return str(assumed(org.lead, org)["id"])


def _race(monkeypatch: pytest.MonkeyPatch, targets: Sequence[tuple[Any, str]], sends: Sequence[Any]) -> list[Any]:
    """The responses to `sends`, which all reach the functions in `targets` at the same instant."""
    with held_together(monkeypatch, targets, len(sends)):
        return at_once(sends)


def _during(monkeypatch: pytest.MonkeyPatch, send: Any, rival: Any, *, calls: tuple[Any, str]) -> list[Any]:
    """The responses to `send` and to `rival`, which is sent once `send` has made its change and not yet committed it.
    `send` goes on once the rival has called `calls` (a module and a function of it), and is done or has waited
    MEANWHILE_SECONDS for what `send` holds."""
    announce, called = service.announce, getattr(*calls)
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
        patch.setattr(*calls, called_by_rival)
        return [send(), rivals[0].result()]


def test_two_people_turning_an_assumption_into_a_question_at_once_make_one(
    app, org, hunter, hyp, known_id, monkeypatch
):
    sends = [
        partial(ask, tab(app, c), org, f"Asked by {n}?", hypothesis_id=hyp, known_id=known_id)
        for n, c in enumerate((org.mgmt, hunter))
    ]

    responses = _race(monkeypatch, [(questions, "add")], sends)

    assert sorted(outcomes(responses)) == [CREATED, TESTED_ALREADY]
    (asked,) = plan_list(org.mgmt, org)["questions"]
    (assumption,) = assumptions(org.mgmt, org)
    assert assumption["question"]["id"] == asked["id"]


def test_an_assumption_being_ruled_out_is_not_turned_into_a_question(app, org, hyp, known_id, monkeypatch):
    ruling_out = partial(rule_out, tab(app, org.lead), org, known_id)
    asking = partial(ask, tab(app, org.mgmt), org, hypothesis_id=hyp, known_id=known_id)

    responses = _during(monkeypatch, ruling_out, asking, calls=(questions, "add"))

    assert outcomes(responses) == [OK, RULED_OUT]
    assert plan_list(org.mgmt, org)["questions"] == []


@pytest.mark.parametrize("how", ["ruled out", "removed"])
def test_an_assumption_turned_into_a_question_first_leaves_the_question(app, org, hyp, known_id, monkeypatch, how):
    """Ruling it out or removing it leaves its question alone, so both are made."""
    asking = partial(ask, tab(app, org.mgmt), org, hypothesis_id=hyp, known_id=known_id)
    lead = tab(app, org.lead)
    rival, calls = {
        "ruled out": (partial(rule_out, lead, org, known_id), "edit_known"),
        "removed": (partial(lead.delete, known_url(org, known_id)), "remove_known"),
    }[how]

    responses = _during(monkeypatch, asking, rival, calls=(service, calls))

    assert outcomes(responses) == [CREATED, OK]
    (asked,) = plan_list(org.mgmt, org)["questions"]
    left = [(a["ruled_out"] is not None, a["question"]["id"]) for a in assumptions(org.mgmt, org)]
    assert left == ([(True, asked["id"])] if how == "ruled out" else [])


@pytest.mark.parametrize("how", ["ruled out", "removed"])
def test_an_assumption_turned_into_a_question_as_it_goes_is_either_tested_or_gone(
    app, org, hyp, known_id, monkeypatch, how
):
    lead = tab(app, org.lead)
    goes, target = {
        "ruled out": (partial(rule_out, lead, org, known_id), "edit_known"),
        "removed": (partial(lead.delete, known_url(org, known_id)), "remove_known"),
    }[how]
    sends = [partial(ask, tab(app, org.mgmt), org, hypothesis_id=hyp, known_id=known_id), goes]

    responses = _race(monkeypatch, [(questions, "add"), (service, target)], sends)

    asked, gone = outcomes(responses)
    assert gone == OK and asked in (CREATED, RULED_OUT if how == "ruled out" else NOT_FOUND)
    assert len(plan_list(org.mgmt, org)["questions"]) == (asked == CREATED)


def test_an_assumption_changed_as_its_suggested_question_is_reworded_keeps_both(
    app, org, hunter, hyp, known_id, monkeypatch
):
    first = done(ask(hunter, org, hypothesis_id=hyp, known_id=known_id))
    sends = [
        partial(edit_question, tab(app, hunter), org, first["id"], text="Better words?"),
        partial(rule_out, tab(app, org.lead), org, known_id),
    ]

    responses = _race(monkeypatch, [(questions, "edit"), (service, "edit_known")], sends)

    assert outcomes(responses) == [OK, OK]
    (assumption,) = assumptions(org.mgmt, org)
    assert assumption["ruled_out"] and assumption["question"]["text"] == "Better words?"


def test_two_people_removing_an_assumption_at_once_remove_it_once(app, org, hunter, known_id, monkeypatch):
    sends = [partial(tab(app, c).delete, known_url(org, known_id)) for c in (org.mgmt, hunter)]

    responses = _race(monkeypatch, [(service, "remove_known")], sends)

    assert sorted(outcomes(responses)) == [OK, NOT_FOUND]
    assert assumptions(org.mgmt, org) == []


def test_an_assumption_removed_as_it_is_changed_is_removed(app, org, hunter, known_id, monkeypatch):
    sends = [
        partial(tab(app, org.mgmt).delete, known_url(org, known_id)),
        partial(rule_out, tab(app, hunter), org, known_id),
    ]

    responses = _race(monkeypatch, [(service, "remove_known"), (service, "edit_known")], sends)

    removed, changed = outcomes(responses)
    assert removed == OK and changed in (OK, NOT_FOUND)
    assert assumptions(org.mgmt, org) == []
