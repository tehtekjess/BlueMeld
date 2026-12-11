"""An assumption on a team's plan turned into the question that tests it (SPEC 2.21). What happens at the same instant
is in test_races_plan_assumptions.py."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog
from bluemeld.db import utcnow
from bluemeld.plan.models import PlanKnown

from conftest import UserClient
from helpers import outcomes
from plan_kit import (
    ASSUMPTION,
    QUESTION,
    added,
    answer,
    ask,
    assumed,
    assumptions,
    decide_question,
    done,
    edit_question,
    just_before_the_lock,
    known_url,
    listed_question,
    plan_list,
    plan_url,
    remove_question,
    rule_out,
)
from small_org import SmallOrg

NOT_FOUND = (HTTPStatus.NOT_FOUND, "The fact or assumption was not found")
NOT_AN_ASSUMPTION = (HTTPStatus.UNPROCESSABLE_ENTITY, "Only an assumption is turned into a question")
RULED_OUT = (HTTPStatus.CONFLICT, "The assumption has been ruled out")
TESTED_ALREADY = (HTTPStatus.CONFLICT, "A question already tests the assumption")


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


def _tests(q: dict[str, Any]) -> dict[str, Any]:
    """A question as the assumption it tests shows it."""
    return {name: q[name] for name in ("id", "text", "state", "status")}


def _tested_by(c: UserClient, org: SmallOrg) -> Any:
    """What tests the one assumption on the plan, as `c` reads it."""
    (assumption,) = assumptions(c, org)
    return assumption["question"]


# ---- turning one into a question --------------------------------------------------------------------------


def test_an_assumption_shows_the_question_that_tests_it(org, hunter, hyp, known_id):
    assert _tested_by(hunter, org) is None

    q = done(ask(org.mgmt, org, "Who else was written to?", hypothesis_id=hyp, known_id=known_id))

    assert listed_question(hunter, org, q["id"]) == q and q["state"] == "current"
    for reader in (hunter, org.lead, org.mgmt, org.intel_lead):
        assert _tested_by(reader, org) == _tests(q)
    q = done(answer(org.mgmt, org, q["id"]))
    assert _tested_by(hunter, org) == _tests(q) and q["status"] == "answered"


def test_anyone_on_the_team_suggests_the_question_that_tests_an_assumption(org, hunter, hyp, known_id):
    q = done(ask(hunter, org, hypothesis_id=hyp, known_id=known_id))

    assert _tested_by(org.mgmt, org) == _tests(q) and q["state"] == "suggested"
    done(decide_question(org.mgmt, org, q["id"], "approve"))
    assert _tested_by(hunter, org) == {**_tests(q), "state": "current"}


def test_a_fact_has_no_question_and_neither_has_an_assumption_nobody_turned_into_one(org, hyp, known_id):
    fact = org.lead.ok("post", plan_url(org, "/known"), json={"kind": "fact", "text": "It beacons."})
    assert fact["question"] is None
    q = done(ask(org.mgmt, org, hypothesis_id=hyp, known_id=known_id))
    assumed(org.lead, org, "Untested")

    top = org.mgmt.ok("get", plan_url(org))

    assert [each["question"] for each in top["facts"]] == [None]
    assert [each["question"] for each in top["assumptions"]] == [None, _tests(q)]


def test_an_assumption_changed_still_shows_its_question(org, hyp, known_id):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp, known_id=known_id))

    changed = org.lead.ok("patch", known_url(org, known_id), json={"text": "Only two mailboxes were written to."})

    assert changed["question"] == _tests(q) == _tested_by(org.lead, org)


# ---- what is refused --------------------------------------------------------------------------------------


def test_only_an_assumption_on_this_teams_plan_is_turned_into_a_question(org, hyp):
    other = f"/v1/workspaces/{org.workspace('Second team')}/plan/known"
    fact = org.lead.ok("post", plan_url(org, "/known"), json={"kind": "fact", "text": "It beacons."})["id"]
    others = org.mgmt.ok("post", other, json={"kind": "assumption", "text": ASSUMPTION})["id"]
    removed = assumed(org.lead, org)["id"]
    org.lead.ok("delete", known_url(org, removed))

    refused = [ask(org.mgmt, org, hypothesis_id=hyp, known_id=i) for i in (fact, others, removed, "pkn_none")]

    assert outcomes(refused) == [NOT_AN_ASSUMPTION, NOT_FOUND, NOT_FOUND, NOT_FOUND]
    assert plan_list(org.mgmt, org)["questions"] == []
    blank = ask(org.mgmt, org, hypothesis_id=hyp, known_id="")
    assert blank.status_code == HTTPStatus.UNPROCESSABLE_ENTITY


def test_an_assumption_that_is_ruled_out_is_not_turned_into_a_question(org, hyp, known_id):
    done(rule_out(org.lead, org, known_id))

    assert outcomes([ask(org.mgmt, org, hypothesis_id=hyp, known_id=known_id)]) == [RULED_OUT]
    done(rule_out(org.lead, org, known_id, ruled_out=False))
    done(ask(org.mgmt, org, hypothesis_id=hyp, known_id=known_id))


def test_an_assumption_ruled_out_after_the_request_began_is_not_turned_into_a_question(org, hyp, known_id, monkeypatch):
    just_before_the_lock(monkeypatch, PlanKnown, known_id, ruled_out_at=utcnow())

    assert outcomes([ask(org.mgmt, org, hypothesis_id=hyp, known_id=known_id)]) == [RULED_OUT]
    assert plan_list(org.mgmt, org)["questions"] == []


def test_an_assumption_has_one_question_at_a_time(org, hunter, hyp, known_id):
    q = done(ask(hunter, org, hypothesis_id=hyp, known_id=known_id))

    refused = [ask(c, org, "Another?", hypothesis_id=hyp, known_id=known_id) for c in (hunter, org.mgmt)]
    done(decide_question(org.mgmt, org, q["id"], "approve"))
    refused.append(ask(hunter, org, "Another?", hypothesis_id=hyp, known_id=known_id))
    done(answer(org.mgmt, org, q["id"]))
    refused.append(ask(org.mgmt, org, "Another?", hypothesis_id=hyp, known_id=known_id))

    assert outcomes(refused) == [TESTED_ALREADY] * len(refused)
    assert [each["id"] for each in plan_list(org.mgmt, org)["questions"]] == [q["id"]]


def test_a_question_that_is_refused_leaves_the_assumption_untested(org, hyp, known_id):
    refused = [
        ask(org.mgmt, org, " ", hypothesis_id=hyp, known_id=known_id),
        ask(org.mgmt, org, hypothesis_id="phy_none", known_id=known_id),
        ask(org.mgmt, org, known_id=known_id),
    ]

    assert all(r.status_code >= HTTPStatus.BAD_REQUEST for r in refused)
    assert _tested_by(org.mgmt, org) is None


# ---- what becomes of the question -------------------------------------------------------------------------


@pytest.mark.parametrize("how", ["decline", "withdraw", "remove"])
def test_an_assumption_whose_question_went_gets_a_new_one(org, hunter, hyp, known_id, how):
    q = done(ask(hunter, org, hypothesis_id=hyp, known_id=known_id))
    if how == "remove":
        done(decide_question(org.mgmt, org, q["id"], "approve"))
        done(remove_question(org.mgmt, org, q["id"]))
    else:
        done(decide_question(org.mgmt if how == "decline" else hunter, org, q["id"], how))
    assert _tested_by(hunter, org) is None

    again = done(ask(org.mgmt, org, "Asked again?", hypothesis_id=hyp, known_id=known_id))

    assert _tested_by(hunter, org) == _tests(again)


def test_an_assumption_goes_with_its_question_when_the_suggestion_is_reworded(org, hunter, hyp, known_id):
    """Editing one's own waiting suggestion puts a new row in its place."""
    first = done(ask(hunter, org, hypothesis_id=hyp, known_id=known_id))

    second = done(edit_question(hunter, org, first["id"], text="Better words?"))
    third = done(edit_question(hunter, org, second["id"], text="Better words still?"))

    assert len({first["id"], second["id"], third["id"]}) == len((first, second, third))
    assert _tested_by(hunter, org) == _tests(third)
    assert outcomes([ask(org.mgmt, org, hypothesis_id=hyp, known_id=known_id)]) == [TESTED_ALREADY]
    done(decide_question(org.mgmt, org, third["id"], "approve"))
    assert _tested_by(hunter, org) == {**_tests(third), "state": "current"}


def test_rewording_another_suggestion_leaves_the_assumption_where_it_is(org, hunter, hyp, known_id):
    tests = done(ask(hunter, org, hypothesis_id=hyp, known_id=known_id))
    other = done(ask(hunter, org, "Another?", hypothesis_id=hyp))

    done(edit_question(hunter, org, other["id"], text="Another, reworded?"))

    assert _tested_by(hunter, org) == _tests(tests)


def test_a_change_suggested_to_the_question_is_not_the_question(org, hunter, hyp, known_id):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp, known_id=known_id))

    change = done(edit_question(hunter, org, q["id"], text="Better words?"))["change"]
    assert _tested_by(org.mgmt, org) == _tests(q)
    done(decide_question(org.mgmt, org, change["id"], "approve"))

    assert _tested_by(org.mgmt, org) == {**_tests(q), "text": "Better words?"}


def test_ruling_an_assumption_out_or_removing_it_leaves_its_question_alone(org, hyp, known_id):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp, known_id=known_id))

    ruled_out = done(rule_out(org.lead, org, known_id))
    assert ruled_out["ruled_out"] and ruled_out["question"] == _tests(q)
    assert listed_question(org.lead, org, q["id"]) == q
    org.lead.ok("delete", known_url(org, known_id))

    assert assumptions(org.lead, org) == []
    assert listed_question(org.lead, org, q["id"]) == q


# ---- audit ------------------------------------------------------------------------------------------------


def test_the_audit_trail_says_which_assumption_a_question_tests(org, hunter, hyp, known_id, db):
    suggested = done(ask(hunter, org, hypothesis_id=hyp, known_id=known_id))
    done(decide_question(org.mgmt, org, suggested["id"], "decline"))
    on_plan = done(ask(org.mgmt, org, hypothesis_id=hyp, known_id=known_id))
    plain = done(ask(org.mgmt, org, QUESTION, hypothesis_id=hyp))

    wanted = AuditLog.action.in_(("plan.question_added", "plan.question_suggested"))
    rows = db.scalars(select(AuditLog).where(wanted).order_by(AuditLog.id)).all()

    detail = {"workspace_id": org.ws_id}
    assert [(a.action, a.target_id, a.detail) for a in rows] == [
        ("plan.question_suggested", suggested["id"], {**detail, "assumption": known_id}),
        ("plan.question_added", on_plan["id"], {**detail, "assumption": known_id}),
        ("plan.question_added", plain["id"], detail),
    ]
