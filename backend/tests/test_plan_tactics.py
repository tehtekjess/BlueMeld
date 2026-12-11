"""The tactics a team expects to find nothing under (SPEC 2.21): Management and the Intel cell mark one with a reason,
and take the mark off; everyone who reads the plan sees it. What happens at the same instant is in
test_races_plan_tactics.py."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from bluemeld.boards.models import Tactic
from bluemeld.core.models import AuditLog
from bluemeld.plan import tactics

from conftest import UserClient
from helpers import outcomes
from plan_kit import (
    TACTIC,
    UNEXPECTED,
    added,
    decide,
    decided,
    done,
    edit,
    edited,
    live_updates,
    mark,
    marked,
    person,
    plan_list,
    remove,
    told,
    unmark,
)
from small_org import SmallOrg

HAS_HYPOTHESES = (HTTPStatus.CONFLICT, "Move or remove the hypotheses under this tactic first")
NOT_MARKED = (HTTPStatus.CONFLICT, "The tactic is not marked as not expected")
UNKNOWN = (HTTPStatus.UNPROCESSABLE_ENTITY, "Choose a tactic from the ATT&CK matrix")


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


def _audited(db: Session) -> list[tuple[str, str | None, Any]]:
    """The audit entries about the tactics, oldest first: each one's action, tactic and detail."""
    wanted = AuditLog.action.in_(("plan.tactic_not_expected", "plan.tactic_expected"))
    rows = db.scalars(select(AuditLog).where(wanted).order_by(AuditLog.id)).all()
    return [(a.action, a.target_id, a.detail) for a in rows]


# ---- marking one ------------------------------------------------------------------------------------------


def test_everyone_who_reads_the_plan_sees_why_a_tactic_is_not_expected(org, hunter):
    assert marked(org.lead, org) == {}

    assert done(mark(org.mgmt, org)) == {"ok": True}
    done(mark(org.intel_lead, org, "impact", "Nothing was encrypted."))

    seen = marked(hunter, org)
    assert all(each.pop("at") for each in seen.values())
    assert seen == {
        TACTIC: {"reason": UNEXPECTED, "by": person(org.mgmt)},
        "impact": {"reason": "Nothing was encrypted.", "by": person(org.intel_lead)},
    }
    assert list(marked(org.lead, org)) == list(marked(org.mgmt, org)) == [TACTIC, "impact"]  # the matrix's order


def test_whoever_changes_the_reason_is_the_one_who_says_so(org):
    done(mark(org.mgmt, org))
    before = marked(org.lead, org)[TACTIC]

    done(mark(org.intel_lead, org, reason=f"  {UNEXPECTED} We looked. "))

    after = marked(org.lead, org)[TACTIC]
    assert (after["reason"], after["by"]) == (f"{UNEXPECTED} We looked.", person(org.intel_lead))
    assert after["at"] > before["at"]


def test_giving_the_reason_it_has_changes_nothing(org, db):
    done(mark(org.mgmt, org))
    before = marked(org.lead, org)

    done(mark(org.intel_lead, org))

    assert marked(org.lead, org) == before and len(_audited(db)) == 1


@pytest.mark.parametrize(
    ("reason", "message"),
    [
        ("  ", "Say why the tactic is not expected"),
        ("x" * 301, "Keep the reason to 300 characters"),
    ],
    ids=["none", "long"],
)
def test_the_reason_is_checked(org, reason, message):
    assert outcomes([mark(org.mgmt, org, reason=reason)]) == [(HTTPStatus.UNPROCESSABLE_ENTITY, message)]
    assert marked(org.mgmt, org) == {}


def test_a_reason_takes_as_many_characters_as_its_limit(org):
    words = "x" * tactics.MAX_REASON_CHARS

    done(mark(org.mgmt, org, reason=f" {words} "))

    assert marked(org.mgmt, org)[TACTIC]["reason"] == words


def test_only_a_tactic_of_the_matrix_is_marked(org):
    assert outcomes([mark(org.mgmt, org, "no-such-tactic")]) == [UNKNOWN]


def test_nobody_else_on_the_team_marks_a_tactic(org, hunter):
    done(mark(org.mgmt, org))

    refused = [call(c, org) for c in (hunter, org.lead) for call in (mark, unmark)]

    only = "Only Management and the Intel cell say that a tactic is"
    assert outcomes(refused) == [
        (HTTPStatus.FORBIDDEN, f"{only} not expected"),
        (HTTPStatus.FORBIDDEN, f"{only} expected"),
    ] * len((hunter, org.lead))
    assert list(marked(org.mgmt, org)) == [TACTIC]


def test_each_teams_tactics_are_its_own(org):
    other_ws = org.workspace("Second team")
    done(mark(org.mgmt, org))

    others = org.mgmt.ok("get", f"/v1/workspaces/{other_ws}/plan/list")["tactics"]

    assert [t["id"] for t in others if t["not_expected"]] == []
    refused = org.mgmt.delete(f"/v1/workspaces/{other_ws}/plan/tactics/{TACTIC}/not-expected")
    assert outcomes([refused]) == [NOT_MARKED]


# ---- taking the mark off ----------------------------------------------------------------------------------


def test_a_tactic_is_expected_again(org):
    done(mark(org.mgmt, org))

    assert done(unmark(org.intel_lead, org)) == {"ok": True}

    assert marked(org.mgmt, org) == {}
    assert outcomes([unmark(org.mgmt, org), unmark(org.mgmt, org, "no-such-tactic")]) == [NOT_MARKED, NOT_MARKED]


def test_a_marked_tactic_that_left_the_catalog_is_listed_last_until_the_mark_is_taken_off(org, db):
    done(mark(org.mgmt, org))
    db.execute(delete(Tactic).where(Tactic.shortname == TACTIC))
    db.commit()

    assert [t["id"] for t in plan_list(org.lead, org)["tactics"]][-1] == TACTIC
    assert outcomes([mark(org.mgmt, org, reason="Another reason")]) == [UNKNOWN]
    done(unmark(org.mgmt, org))
    assert TACTIC not in [t["id"] for t in plan_list(org.lead, org)["tactics"]]


# ---- a hypothesis under it --------------------------------------------------------------------------------


def test_a_tactic_with_a_hypothesis_is_not_marked(org):
    h = added(org.mgmt, org)

    assert outcomes([mark(org.mgmt, org)]) == [HAS_HYPOTHESES]
    edited(org.mgmt, org, h["id"], verdict="refuted")
    assert outcomes([mark(org.mgmt, org)]) == [HAS_HYPOTHESES]
    done(remove(org.mgmt, org, h["id"]))
    done(mark(org.mgmt, org))


def test_a_suggestion_under_a_tactic_leaves_it_to_be_marked_and_leaves_the_mark(org, hunter):
    elsewhere = added(org.mgmt, org, tactic="impact")
    before = added(hunter, org, "Suggested before")
    done(mark(org.mgmt, org))

    added(hunter, org, "Suggested after")
    edited(hunter, org, elsewhere["id"], tactic=TACTIC)  # a change that would move one there
    decided(org.mgmt, org, before["id"], "decline")

    assert list(marked(org.mgmt, org)) == [TACTIC]


def _added(c: UserClient, _hunter: UserClient, org: SmallOrg) -> str:
    return str(added(c, org)["id"])


def _approved(c: UserClient, hunter: UserClient, org: SmallOrg) -> str:
    return str(decided(c, org, added(hunter, org)["id"], "approve")["id"])


def _moved_there(c: UserClient, _hunter: UserClient, org: SmallOrg) -> str:
    h = added(c, org, tactic="impact")
    return str(edited(c, org, h["id"], tactic=TACTIC)["id"])


def _move_there_approved(c: UserClient, hunter: UserClient, org: SmallOrg) -> str:
    h = added(c, org, tactic="impact")
    change = edited(hunter, org, h["id"], tactic=TACTIC)["change"]
    return str(decided(c, org, change["id"], "approve")["id"])


@pytest.mark.parametrize("put_there", [_added, _approved, _moved_there, _move_there_approved])
def test_a_hypothesis_that_comes_to_be_under_a_tactic_takes_the_mark_off(org, hunter, db, put_there):
    done(mark(org.mgmt, org))
    done(mark(org.mgmt, org, "discovery"))

    hyp_id = put_there(org.intel_lead, hunter, org)

    assert list(marked(org.mgmt, org)) == ["discovery"]
    detail = {"workspace_id": org.ws_id, "hypothesis": hyp_id}
    assert _audited(db)[-1] == ("plan.tactic_expected", TACTIC, detail)
    # it is expected from now on, so taking the hypothesis off brings no mark back
    done(remove(org.mgmt, org, hyp_id))
    assert list(marked(org.mgmt, org)) == ["discovery"]


def test_a_hypothesis_that_is_refused_leaves_the_mark(org):
    done(mark(org.mgmt, org))
    h = added(org.mgmt, org, tactic="impact")

    refused = [edit(org.mgmt, org, h["id"], tactic=TACTIC, text=" "), decide(org.mgmt, org, h["id"], "approve")]

    assert [r.status_code for r in refused] == [HTTPStatus.UNPROCESSABLE_ENTITY, HTTPStatus.CONFLICT]
    assert list(marked(org.mgmt, org)) == [TACTIC]


# ---- audit and live updates -------------------------------------------------------------------------------


def test_marking_a_tactic_is_audited(org, db):
    done(mark(org.mgmt, org))
    done(mark(org.mgmt, org, reason="We looked."))
    done(unmark(org.mgmt, org))
    unmark(org.mgmt, org)  # refused

    detail = {"workspace_id": org.ws_id}
    assert _audited(db) == [
        ("plan.tactic_not_expected", TACTIC, {**detail, "reason": UNEXPECTED}),
        ("plan.tactic_not_expected", TACTIC, {**detail, "reason": "We looked."}),
        ("plan.tactic_expected", TACTIC, detail),
    ]


@pytest.mark.parametrize("change", [mark, unmark])
def test_marking_a_tactic_reaches_everyone_who_reads_the_plan(org, monkeypatch, change):
    if_marked = {mark: "impact", unmark: TACTIC}
    done(mark(org.mgmt, org, if_marked[unmark]))
    sent = live_updates(monkeypatch)

    done(change(org.mgmt, org, if_marked[change]))

    assert sent == told(org)
