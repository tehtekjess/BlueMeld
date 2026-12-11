"""Two requests at the same instant about a tactic a team expects to find nothing under (SPEC 4.22), as
test_races_plan.py tests its hypotheses: a tactic is never marked while a hypothesis on the plan is under it."""

from __future__ import annotations

from collections.abc import Sequence
from functools import partial
from http import HTTPStatus
from typing import Any

import pytest

from bluemeld.plan import hypotheses, tactics

from conftest import UserClient
from helpers import at_once, held_together, outcomes, tab
from plan_kit import TACTIC, add, added, decide, done, edit, mark, marked, plan_list, unmark
from small_org import SmallOrg

OK = (HTTPStatus.OK, None)
CREATED = (HTTPStatus.CREATED, None)
HAS_HYPOTHESES = (HTTPStatus.CONFLICT, "Move or remove the hypotheses under this tactic first")
NOT_MARKED = (HTTPStatus.CONFLICT, "The tactic is not marked as not expected")


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


def _race(monkeypatch: pytest.MonkeyPatch, targets: Sequence[tuple[Any, str]], sends: Sequence[Any]) -> list[Any]:
    """The responses to `sends`, which all reach the functions in `targets` at the same instant."""
    with held_together(monkeypatch, targets, len(sends)):
        return at_once(sends)


@pytest.mark.parametrize("how", ["added", "approved", "moved there"])
def test_a_tactic_is_never_marked_with_a_hypothesis_under_it(app, org, hunter, monkeypatch, how):
    """Whichever comes first, the hypothesis is on the plan: it stops the mark, or takes it off."""
    intel = tab(app, org.intel_lead)
    if how == "added":
        put_there, name = partial(add, intel, org), "add"
    elif how == "approved":
        put_there, name = partial(decide, intel, org, added(hunter, org)["id"], "approve"), "approve"
    else:
        put_there, name = partial(edit, intel, org, added(org.mgmt, org, tactic="impact")["id"], tactic=TACTIC), "edit"

    responses = _race(
        monkeypatch,
        [(tactics, "mark_not_expected"), (hypotheses, name)],
        [partial(mark, tab(app, org.mgmt), org), put_there],
    )

    marking, coming = outcomes(responses)
    assert coming in (OK, CREATED) and marking in (OK, HAS_HYPOTHESES)
    assert [h["tactic"] for h in plan_list(org.mgmt, org)["hypotheses"]] == [TACTIC]
    assert marked(org.mgmt, org) == {}


def test_two_people_marking_a_tactic_at_once_leave_one_reason(app, org, monkeypatch):
    sends = [
        partial(mark, tab(app, org.mgmt), org, reason="Management's reason"),
        partial(mark, tab(app, org.intel_lead), org, reason="The Intel cell's reason"),
    ]

    responses = _race(monkeypatch, [(tactics, "mark_not_expected")], sends)

    assert outcomes(responses) == [OK, OK]
    now = marked(org.mgmt, org)[TACTIC]
    who = {"Management's reason": org.mgmt, "The Intel cell's reason": org.intel_lead}[now["reason"]]
    assert now["by"]["id"] == who.me["user"]["id"]


def test_two_people_taking_a_mark_off_at_once_take_it_off_once(app, org, monkeypatch):
    done(mark(org.mgmt, org))
    sends = [partial(unmark, tab(app, c), org) for c in (org.mgmt, org.intel_lead)]

    responses = _race(monkeypatch, [(tactics, "mark_expected")], sends)

    assert sorted(outcomes(responses)) == [OK, NOT_MARKED]
    assert marked(org.mgmt, org) == {}


def test_a_mark_taken_off_as_a_hypothesis_is_added_is_off(app, org, monkeypatch):
    done(mark(org.mgmt, org))
    sends = [partial(unmark, tab(app, org.mgmt), org), partial(add, tab(app, org.intel_lead), org)]

    responses = _race(monkeypatch, [(tactics, "mark_expected"), (hypotheses, "add")], sends)

    unmarking, adding = outcomes(responses)
    assert adding == CREATED and unmarking in (OK, NOT_MARKED)
    assert marked(org.mgmt, org) == {}
