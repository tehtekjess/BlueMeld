"""The order a team works its questions in, and who owns each (SPEC 2.21): Management, the Intel cell and the team's
lead set them, a question at a time."""

from __future__ import annotations

from functools import partial
from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.core.models import AuditLog
from bluemeld.plan.models import PlanQuestion

from conftest import UserClient
from helpers import outcomes
from plan_kit import (
    added,
    answer,
    ask,
    decide_question,
    done,
    edit_question,
    just_before_the_lock,
    listed_question,
    move,
    order_of_work,
    plan_list,
    plan_url,
    remove_question,
    reopen,
    requirement,
    set_level,
    set_owner,
)
from small_org import PASSWORD, SmallOrg, another_org

AT_THE_TOP = (HTTPStatus.CONFLICT, "The question is already at the top of the list")
AT_THE_BOTTOM = (HTTPStatus.CONFLICT, "The question is already at the bottom of the list")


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


def _questions(org: SmallOrg, hyp: str, *words: str) -> dict[str, str]:
    """Questions on the plan, in this order, each written as its level and its words ("high A"): their ids by their
    words."""
    made = {}
    for each in words:
        level, text = each.split()
        made[text] = done(ask(org.mgmt, org, text, hypothesis_id=hyp, level=level))["id"]
    return made


def _order(org: SmallOrg) -> list[str]:
    """The questions on the plan in the order they are listed, each as its level and its words."""
    return [f"{level} {text}" for level, text in order_of_work(org.lead, org)]


# ---- the order --------------------------------------------------------------------------------------------


def test_the_questions_are_listed_by_priority_then_place_then_those_suggested_oldest_first(org, hunter, hyp):
    suggested = [
        done(ask(hunter, org, f"S{n}", hypothesis_id=hyp, level=level)) for n, level in enumerate(("low", "high"))
    ]
    _questions(org, hyp, "low A", "medium B", "high C", "low D", "high E", "medium F")

    listed = plan_list(org.lead, org)["questions"]

    assert [q["text"] for q in listed] == ["C", "E", "B", "F", "A", "D", "S0", "S1"]
    assert listed[-2:] == suggested


def test_a_question_moves_one_place_at_its_priority(org, hyp):
    ids = _questions(org, hyp, "medium A", "medium B", "medium C")

    after = done(move(org.mgmt, org, ids["C"], "up"))

    assert after["level"] == "medium" and _order(org) == ["medium A", "medium C", "medium B"]
    done(move(org.intel_lead, org, ids["A"], "down"))
    assert _order(org) == ["medium C", "medium A", "medium B"]


def test_a_question_moves_past_the_edge_of_its_priority_and_keeps_its_place(org, hyp):
    ids = _questions(org, hyp, "high A", "high B", "medium C", "medium D", "low E", "low F")

    up = done(move(org.mgmt, org, ids["C"], "up"))
    assert up["level"] == "high" and _order(org) == ["high A", "high B", "high C", "medium D", "low E", "low F"]
    down = done(move(org.mgmt, org, ids["D"], "down"))
    assert down["level"] == "low" and _order(org) == ["high A", "high B", "high C", "low D", "low E", "low F"]
    done(move(org.mgmt, org, ids["C"], "down"))
    assert _order(org) == ["high A", "high B", "medium C", "low D", "low E", "low F"]


def test_a_question_passes_over_the_answered_ones(org, hyp):
    ids = _questions(org, hyp, "high A", "high B", "high C", "high D", "medium E", "medium F")
    for text in ("B", "C", "E"):
        done(answer(org.mgmt, org, ids[text]))

    done(move(org.mgmt, org, ids["D"], "up"))
    assert _order(org) == ["high D", "high B", "high C", "high A", "medium E", "medium F"]
    done(move(org.mgmt, org, ids["F"], "up"))  # none is left to answer before it at its priority
    assert _order(org) == ["high D", "high B", "high C", "high A", "high F", "medium E"]
    done(move(org.mgmt, org, ids["A"], "down"))
    assert _order(org) == ["high D", "high B", "high C", "high F", "high A", "medium E"]
    done(reopen(org.lead, org, ids["C"]))  # left to answer again, in the place it kept
    done(move(org.mgmt, org, ids["F"], "up"))
    assert _order(org) == ["high D", "high B", "high F", "high C", "high A", "medium E"]


def test_an_answered_question_is_first_or_last_of_its_priority_too(org, hyp):
    """To the top is before every other, answered or not."""
    ids = _questions(org, hyp, "high A", "high B", "high C")
    done(answer(org.mgmt, org, ids["A"]))

    done(move(org.mgmt, org, ids["B"], "top"))

    assert _order(org) == ["high B", "high A", "high C"]
    done(move(org.mgmt, org, ids["A"], "bottom"))
    assert _order(org) == ["high B", "high C", "high A"]


def test_a_question_moves_from_the_priority_it_was_just_given(org, hyp, monkeypatch):
    ids = _questions(org, hyp, "high A", "medium B", "low C")
    # someone sets B to low as it is moved up: it moves from the bottom of low, where it now is
    just_before_the_lock(monkeypatch, PlanQuestion, ids["B"], level="low", position=99)

    assert done(move(org.mgmt, org, ids["B"], "up"))["level"] == "low"

    assert _order(org) == ["high A", "low B", "low C"]


def test_a_question_moves_into_a_priority_that_has_none(org, hyp):
    ids = _questions(org, hyp, "medium A")

    assert done(move(org.mgmt, org, ids["A"], "up"))["level"] == "high"
    assert done(move(org.mgmt, org, ids["A"], "down"))["level"] == "medium"
    assert done(move(org.mgmt, org, ids["A"], "down"))["level"] == "low"


def test_a_question_stays_at_the_very_top_and_the_very_bottom(org, hyp):
    ids = _questions(org, hyp, "high A", "high B", "low C", "low D")

    refused = [move(org.mgmt, org, ids["A"], "up"), move(org.mgmt, org, ids["D"], "down")]

    assert outcomes(refused) == [AT_THE_TOP, AT_THE_BOTTOM]
    assert _order(org) == ["high A", "high B", "low C", "low D"]


def test_a_question_moves_among_those_on_the_plan_alone(org, hunter, hyp):
    """A suggestion, a change and a question that was removed have no place in the order."""
    ids = _questions(org, hyp, "high A", "high B", "high C")
    done(ask(hunter, org, "S", hypothesis_id=hyp, level="high"))
    done(edit_question(hunter, org, ids["A"], text="A?"))
    remove_question(org.mgmt, org, ids["B"])

    done(move(org.mgmt, org, ids["C"], "up"))

    assert _order(org) == ["high C", "high A"]
    assert outcomes([move(org.mgmt, org, ids["C"], "up")]) == [AT_THE_TOP]


def test_each_teams_order_is_its_own(org, hyp):
    other_ws = org.workspace("Second team")
    ids = _questions(org, hyp, "high A")
    other = f"/v1/workspaces/{other_ws}/plan"
    req_id = requirement(org)
    for text in ("X", "Y"):
        org.mgmt.ok("post", f"{other}/questions", json={"text": text, "requirement_id": req_id, "level": "high"})

    assert outcomes([move(org.mgmt, org, ids["A"], "up")]) == [AT_THE_TOP]
    assert done(move(org.mgmt, org, ids["A"], "down"))["level"] == "medium"  # the last of its own team's high ones
    assert [q["text"] for q in org.mgmt.ok("get", f"{other}/list")["questions"]] == ["X", "Y"]


def test_a_question_moves_up_or_down(org, hyp):
    ids = _questions(org, hyp, "high A")

    r = move(org.mgmt, org, ids["A"], "left")

    message = "Choose whether the question moves up, down, to the top or to the bottom"
    assert outcomes([r]) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)]


# ---- to the end of its priority ----------------------------------------------------------------------------


def test_a_question_moves_to_the_top_or_the_bottom_of_its_priority(org, hyp):
    ids = _questions(org, hyp, "high A", "medium B", "medium C", "medium D", "low E")

    top = done(move(org.mgmt, org, ids["C"], "top"))
    assert top["level"] == "medium" and _order(org) == ["high A", "medium C", "medium B", "medium D", "low E"]
    done(move(org.lead, org, ids["D"], "top"))
    assert _order(org) == ["high A", "medium D", "medium C", "medium B", "low E"]
    bottom = done(move(org.intel_lead, org, ids["C"], "bottom"))
    assert bottom["level"] == "medium" and _order(org) == ["high A", "medium D", "medium B", "medium C", "low E"]


def test_a_question_at_the_top_or_the_bottom_of_its_priority_stays_there(org, hyp):
    ids = _questions(org, hyp, "high A", "medium B", "medium C", "low D")

    refused = [
        move(org.mgmt, org, ids[text], direction)
        for text, direction in (("B", "top"), ("C", "bottom"), ("A", "top"), ("A", "bottom"))
    ]

    top, bottom = (
        (HTTPStatus.CONFLICT, f"The question is already at the {end} of its priority") for end in ("top", "bottom")
    )
    assert outcomes(refused) == [top, bottom, top, bottom]
    assert _order(org) == ["high A", "medium B", "medium C", "low D"]


def test_a_question_moves_to_the_top_of_the_priority_it_was_just_given(org, hyp, monkeypatch):
    ids = _questions(org, hyp, "high A", "high B", "low C", "low D")
    just_before_the_lock(monkeypatch, PlanQuestion, ids["B"], level="low", position=99)

    assert done(move(org.mgmt, org, ids["B"], "top"))["level"] == "low"

    assert _order(org) == ["high A", "low B", "low C", "low D"]


def test_only_a_question_on_the_plan_moves_to_the_top(org, hunter, hyp):
    ids = _questions(org, hyp, "high A", "high B")
    suggestion = done(ask(hunter, org, "S", hypothesis_id=hyp, level="high"))
    change = done(edit_question(hunter, org, ids["B"], text="B?"))["change"]
    done(remove_question(org.mgmt, org, ids["A"]))

    refused = [move(org.mgmt, org, pq_id, "top") for pq_id in (suggestion["id"], change["id"], ids["A"])]

    not_found = (HTTPStatus.NOT_FOUND, "The question was not found")
    waits = (HTTPStatus.CONFLICT, "Approve the suggested question first")
    assert outcomes(refused) == [waits, not_found, not_found]


def test_a_question_given_a_priority_goes_to_the_end_of_it(org, hyp):
    ids = _questions(org, hyp, "high A", "medium B", "medium C", "low D")

    after = done(set_level(org.intel_lead, org, ids["A"], "medium"))

    assert after["level"] == "medium" and _order(org) == ["medium B", "medium C", "medium A", "low D"]
    done(set_level(org.mgmt, org, ids["D"], "high"))
    assert _order(org) == ["high D", "medium B", "medium C", "medium A"]


def test_a_question_given_the_priority_it_has_keeps_its_place(org, hyp):
    ids = _questions(org, hyp, "medium A", "medium B")

    done(set_level(org.mgmt, org, ids["A"], "medium"))

    assert _order(org) == ["medium A", "medium B"]


def test_a_priority_is_one_of_three(org, hyp):
    ids = _questions(org, hyp, "high A")

    r = set_level(org.mgmt, org, ids["A"], "urgent")

    message = "Choose whether the question's priority is high, medium or low"
    assert outcomes([r]) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)]


def test_a_question_approved_goes_to_the_end_of_its_priority(org, hunter, hyp):
    suggested = [done(ask(hunter, org, f"S{n}", hypothesis_id=hyp, level="high"))["id"] for n in range(2)]
    _questions(org, hyp, "high A", "medium B")

    for pq_id in reversed(suggested):
        done(decide_question(org.mgmt, org, pq_id, "approve"))

    assert _order(org) == ["high A", "high S1", "high S0", "medium B"]


def test_a_question_that_changes_keeps_its_place(org, hunter, hyp):
    ids = _questions(org, hyp, "high A", "high B", "high C")
    done(edit_question(org.mgmt, org, ids["A"], requirement_id=requirement(org)))
    change = done(edit_question(hunter, org, ids["B"], text="B2"))["change"]

    done(decide_question(org.mgmt, org, change["id"], "approve"))

    assert _order(org) == ["high A", "high B2", "high C"]


def test_a_question_is_updated_by_a_change_of_priority_and_not_by_one_of_place(org, hyp):
    ids = _questions(org, hyp, "high A", "high B")
    before = {i: listed_question(org.lead, org, i)["updated_at"] for i in ids.values()}

    moved = done(move(org.mgmt, org, ids["B"], "up"))
    assert moved["updated_at"] == before[ids["B"]]
    moved_far = done(move(org.mgmt, org, ids["A"], "top"))
    assert moved_far["updated_at"] == before[ids["A"]]
    done(move(org.mgmt, org, ids["A"], "bottom"))
    assert listed_question(org.lead, org, ids["A"])["updated_at"] == before[ids["A"]]
    crossed = done(move(org.mgmt, org, ids["A"], "down"))
    given = done(set_level(org.mgmt, org, ids["B"], "low"))

    assert crossed["updated_at"] > before[ids["A"]] and given["updated_at"] > before[ids["B"]]


# ---- who sets it ------------------------------------------------------------------------------------------


def test_the_list_says_who_sets_the_order(org, hunter):
    readers = (org.mgmt, org.intel_lead, org.lead, hunter)

    says = [(lists["decides"], lists["orders"]) for lists in (plan_list(c, org) for c in readers)]

    assert says == [(True, True), (True, True), (False, True), (False, False)]


def test_the_teams_lead_sets_the_order_and_the_owners(org, hyp):
    ids = _questions(org, hyp, "high A", "high B")

    done(move(org.lead, org, ids["B"], "up"))
    done(set_level(org.lead, org, ids["A"], "low"))
    owned = done(set_owner(org.lead, org, ids["B"], org.lead.me["user"]["id"]))

    assert _order(org) == ["high B", "low A"] and owned["owner"]["name"] == org.lead.me["user"]["name"]


def test_nobody_else_on_the_team_sets_the_order_or_the_owners(org, hunter, hyp):
    ids = _questions(org, hyp, "high A", "high B")

    refused = [
        move(hunter, org, ids["B"], "up"),
        move(hunter, org, ids["B"], "top"),
        set_level(hunter, org, ids["B"], "low"),
        set_owner(hunter, org, ids["B"], hunter.me["user"]["id"]),
    ]

    only = "Only Management, the Intel cell and the team's lead"
    assert outcomes(refused) == [
        (HTTPStatus.FORBIDDEN, f"{only} set a question's priority"),
        (HTTPStatus.FORBIDDEN, f"{only} set a question's priority"),
        (HTTPStatus.FORBIDDEN, f"{only} set a question's priority"),
        (HTTPStatus.FORBIDDEN, f"{only} choose who owns a question"),
    ]
    assert _order(org) == ["high A", "high B"]


def test_leading_another_team_sets_nothing_on_this_one(org, hyp):
    ids = _questions(org, hyp, "high A")
    roles = [
        {"role": "investigator", "workspace_id": org.ws_id},
        {"role": "lead", "workspace_id": org.workspace("Second team")},
    ]
    both = org.person("both@other.test", roles)

    assert plan_list(both, org)["orders"] is False
    assert set_level(both, org, ids["A"], "low").status_code == HTTPStatus.FORBIDDEN


# ---- owners -----------------------------------------------------------------------------------------------


def _people(c: UserClient, org: SmallOrg) -> list[dict[str, Any]]:
    """Who can own a question on the team's plan, as `c` reads it."""
    return list(c.ok("get", plan_url(org, "/people")))


def test_the_team_and_the_intel_cell_can_own_a_question_listed_by_name(org, hunter, db):
    ids = {c: c.me["user"]["id"] for c in (org.lead, org.intel_lead, hunter)}
    org.person("outsider@other.test", [{"role": "lead", "workspace_id": org.workspace("Second team")}])
    another_org(db, "elsewhere", "root@elsewhere.test", PASSWORD)
    org.person("analyst@other.test", [{"role": "intel"}], display_name="aaron")
    gone = org.person("gone@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])
    org.admin.ok("patch", f"/v1/admin/users/{gone.me['user']['id']}", json={"active": False})

    people = _people(org.mgmt, org)

    assert [each["name"] for each in people] == ["aaron", "Hunter", "Other Intel", "Other Investigator"]
    assert {each["id"] for each in people} > set(ids.values())
    assert people[1] == {"id": ids[hunter], "name": "Hunter"}
    assert _people(hunter, org) == _people(org.intel_lead, org) == people


def test_a_question_is_given_an_owner_and_taken_from_one(org, hunter, hyp):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp))
    who = hunter.me["user"]

    owned = done(set_owner(org.mgmt, org, q["id"], who["id"]))
    nobodys = done(set_owner(org.intel_lead, org, q["id"], None))

    assert owned["owner"] == {"id": who["id"], "name": who["name"]} and owned["updated_at"] > q["updated_at"]
    assert nobodys["owner"] is None and listed_question(hunter, org, q["id"]) == nobodys


def test_only_someone_who_reads_the_plan_owns_its_questions(org, hyp):
    """Management reads it, and works none of its questions."""
    q = done(ask(org.mgmt, org, hypothesis_id=hyp))
    outsider = org.person("outsider@other.test", [{"role": "lead", "workspace_id": org.workspace("Second team")}])

    refused = [
        set_owner(org.mgmt, org, q["id"], i) for i in (outsider.me["user"]["id"], org.mgmt.me["user"]["id"], "x")
    ]

    message = "Choose someone on the team or in the Intel cell to own the question"
    assert outcomes(refused) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)] * len(refused)
    assert listed_question(org.mgmt, org, q["id"])["owner"] is None


def test_the_request_says_who_owns_a_question(org, hyp):
    """A request that leaves it out doesn't take the question from its owner."""
    q = done(ask(org.mgmt, org, hypothesis_id=hyp))

    r = org.mgmt.put(plan_url(org, f"/questions/{q['id']}/owner"), json={})

    assert r.status_code == HTTPStatus.UNPROCESSABLE_ENTITY


def test_an_owner_who_left_the_team_is_still_named_until_another_is_chosen(org, hunter, hyp):
    q = done(ask(org.mgmt, org, hypothesis_id=hyp))
    who = hunter.me["user"]
    done(set_owner(org.mgmt, org, q["id"], who["id"]))
    org.admin.ok("patch", f"/v1/admin/users/{who['id']}", json={"active": False})

    assert listed_question(org.lead, org, q["id"])["owner"] == {"id": who["id"], "name": who["name"]}
    assert set_owner(org.mgmt, org, q["id"], who["id"]).status_code == HTTPStatus.UNPROCESSABLE_ENTITY
    assert done(set_owner(org.mgmt, org, q["id"], None))["owner"] is None


# ---- audit ------------------------------------------------------------------------------------------------


def test_setting_the_order_and_the_owners_is_audited_when_it_changes_something(org, hyp, db):
    ids = _questions(org, hyp, "high A", "high B", "medium C")
    lead = org.lead.me["user"]["id"]
    changes = [
        partial(move, org.lead, org, ids["B"], "up"),
        partial(move, org.lead, org, ids["A"], "down"),
        partial(move, org.lead, org, ids["C"], "top"),
        partial(set_level, org.lead, org, ids["B"], "low"),
        partial(set_level, org.lead, org, ids["B"], "low"),  # changes nothing
        partial(set_owner, org.lead, org, ids["B"], lead),
        partial(set_owner, org.lead, org, ids["B"], lead),  # changes nothing
        partial(set_owner, org.lead, org, ids["B"], None),
    ]
    for change in changes:
        done(change())

    wanted = AuditLog.action.in_(("plan.question_moved", "plan.question_owner_set"))
    rows = db.scalars(select(AuditLog).where(wanted).order_by(AuditLog.id)).all()

    detail = {"workspace_id": org.ws_id}
    assert [(a.action, a.target_id, a.detail) for a in rows] == [
        ("plan.question_moved", ids["B"], {**detail, "level": "high", "direction": "up"}),
        ("plan.question_moved", ids["A"], {**detail, "level": "medium", "direction": "down"}),
        ("plan.question_moved", ids["C"], {**detail, "level": "medium", "direction": "top"}),
        ("plan.question_moved", ids["B"], {**detail, "level": "low"}),
        ("plan.question_owner_set", ids["B"], {**detail, "owner": lead}),
        ("plan.question_owner_set", ids["B"], {**detail, "owner": None}),
    ]
