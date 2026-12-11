"""The coach's checks of a team's plan (SPEC 5), one by one: what each finds, what settles it, the order they run in,
and that only what is on the plan counts, of this team's plan alone. They need no model: the organization's policy is
off, so each review ends at once with its checks."""

from __future__ import annotations

from typing import Any

import pytest
from plan_coach_kit import reviewed

from bluemeld.ttp.models import TTPReport

from conftest import UserClient
from helpers import new_board
from plan_kit import added, plan_url, requirement
from small_org import SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def hunter(org: SmallOrg) -> UserClient:
    """An investigator on the team who is not its lead: what they add is a suggestion."""
    return org.person("hunter@other.test", [{"role": "investigator", "workspace_id": org.ws_id}])


def _checks(org: SmallOrg) -> list[dict[str, Any]]:
    return list(reviewed(org.lead, org)["checks"])


def _reports(org: SmallOrg, db: Any, tactic: str, count: int = 1) -> None:
    """`count` TTP reports of the team's under a tactic."""
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]
    for _ in range(count):
        made = org.lead.ok("post", f"/v1/investigations/{inv}/ttp-reports", json={"attack_id": "T1071.001"})
        db.get(TTPReport, made["id"]).tactic = tactic
    db.commit()


def _assumption(org: SmallOrg, text: str = "Only one mailbox was written to.") -> dict[str, Any]:
    return dict(org.lead.ok("post", plan_url(org, "/known"), json={"kind": "assumption", "text": text}))


def _question(c: UserClient, org: SmallOrg, **under: Any) -> dict[str, Any]:
    r = c.post(plan_url(org, "/questions"), json={"text": "Who opened it?", **under})
    assert r.status_code == 201, r.text
    return dict(r.json())


# ---- tactics ------------------------------------------------------------------------------------------------


def test_a_tactic_with_ttp_reports_and_no_hypothesis_on_the_plan_is_raised_with_its_count(org, db, hunter):
    _reports(org, db, "exfiltration", 2)
    _reports(org, db, "execution")
    added(hunter, org, tactic="execution")  # only suggested: it doesn't count

    assert _checks(org) == [
        {"kind": "tactic_reports", "tactic": "execution", "reports": 1},
        {"kind": "tactic_reports", "tactic": "exfiltration", "reports": 2},
    ]


def test_a_hypothesis_on_the_plan_under_the_tactic_settles_it(org, db):
    _reports(org, db, "exfiltration")
    added(org.mgmt, org, tactic="exfiltration")

    assert [c["kind"] for c in _checks(org)] == ["hypothesis_no_question"]


def test_a_tactic_marked_not_expected_that_has_reports_is_raised_on_its_own(org, db):
    _reports(org, db, "exfiltration")
    org.mgmt.ok("put", plan_url(org, "/tactics/exfiltration/not-expected"), json={"reason": "No data left"})
    org.mgmt.ok("put", plan_url(org, "/tactics/impact/not-expected"), json={"reason": "Nothing points there"})

    assert _checks(org) == [{"kind": "tactic_not_expected_reports", "tactic": "exfiltration", "reports": 1}]


def test_a_tactic_outside_the_catalog_raises_nothing(org):
    """Regression: a TTP report with no technique keeps whatever tactic it was sent, and a tactic the catalog doesn't
    have raised a check (with a button to add a hypothesis the plan then refused)."""
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]
    org.lead.ok("post", f"/v1/investigations/{inv}/ttp-reports", json={"tactic": "not-a-tactic"})

    assert _checks(org) == []


def test_only_the_teams_own_reports_count(org, db):
    other_ws = org.workspace("Second team")
    other = org.person("other-team@other.test", [{"role": "lead", "workspace_id": other_ws}])
    inv = new_board(other, other_ws, complete=False)["id"]
    other.ok("post", f"/v1/investigations/{inv}/ttp-reports", json={"attack_id": "T1071.001"})

    assert not _checks(org)


# ---- assumptions --------------------------------------------------------------------------------------------


def test_an_assumption_no_question_on_the_plan_tests_is_raised_and_a_fact_is_not(org):
    org.lead.ok("post", plan_url(org, "/known"), json={"kind": "fact", "text": "The proxy logs are complete."})
    first, second = _assumption(org, "First"), _assumption(org, "Second")

    assert _checks(org) == [
        {"kind": "assumption_untested", "known_id": second["id"], "text": "Second"},
        {"kind": "assumption_untested", "known_id": first["id"], "text": "First"},
    ]


def test_a_question_on_the_plan_that_tests_the_assumption_settles_it(org):
    item = _assumption(org)
    h = added(org.mgmt, org)
    _question(org.mgmt, org, hypothesis_id=h["id"], known_id=item["id"])

    assert not _checks(org)


def test_a_question_waiting_for_approval_does_not_settle_it(org, hunter):
    item = _assumption(org)
    h = added(org.mgmt, org)
    _question(org.mgmt, org, hypothesis_id=h["id"])
    _question(hunter, org, hypothesis_id=h["id"], known_id=item["id"])

    assert [c["kind"] for c in _checks(org)] == ["assumption_untested"]


def test_an_assumption_ruled_out_is_not_raised(org):
    item = _assumption(org)
    org.lead.ok("patch", plan_url(org, f"/known/{item['id']}"), json={"ruled_out": True})

    assert not _checks(org)


# ---- hypotheses ---------------------------------------------------------------------------------------------


def test_a_hypothesis_being_tested_with_no_question_on_the_plan_is_raised(org, hunter):
    first = added(org.mgmt, org, text="They phished the finance team", tactic="initial-access")
    second = added(org.mgmt, org, text="They kept a scheduled task", tactic="persistence")
    _question(hunter, org, hypothesis_id=second["id"])  # waiting for approval: it doesn't count

    assert _checks(org) == [
        {
            "kind": "hypothesis_no_question",
            "hypothesis_id": first["id"],
            "text": "They phished the finance team",
            "tactic": "initial-access",
        },
        {
            "kind": "hypothesis_no_question",
            "hypothesis_id": second["id"],
            "text": "They kept a scheduled task",
            "tactic": "persistence",
        },
    ]


def test_a_question_under_it_settles_it(org):
    h = added(org.mgmt, org)
    _question(org.mgmt, org, hypothesis_id=h["id"])

    assert not _checks(org)


@pytest.mark.parametrize("verdict", ["supported", "refuted"])
def test_a_hypothesis_with_a_verdict_is_not_raised(org, verdict):
    h = added(org.mgmt, org)
    org.mgmt.ok("patch", plan_url(org, f"/hypotheses/{h['id']}"), json={"verdict": verdict})

    assert not _checks(org)


def test_a_suggested_hypothesis_is_not_raised(org, hunter):
    added(hunter, org)

    assert not _checks(org)


# ---- requirements -------------------------------------------------------------------------------------------


def test_an_open_requirement_nothing_on_the_plan_works_toward_is_raised_with_its_place(org, hunter):
    first, second = requirement(org, "How did they get in?"), requirement(org, "What did they take?")
    added(hunter, org, requirement_ids=[first])  # waiting for approval: it doesn't count

    assert _checks(org) == [
        {"kind": "requirement_unsupported", "requirement_id": first, "position": 0, "text": "How did they get in?"},
        {"kind": "requirement_unsupported", "requirement_id": second, "position": 1, "text": "What did they take?"},
    ]


def test_a_hypothesis_on_the_plan_that_supports_it_settles_it(org):
    req = requirement(org)
    h = added(org.mgmt, org, requirement_ids=[req])
    _question(org.mgmt, org, hypothesis_id=h["id"])

    assert not _checks(org)


def test_a_question_on_the_plan_under_it_settles_it(org):
    req = requirement(org)
    _question(org.mgmt, org, requirement_id=req)

    assert not _checks(org)


def test_an_answered_or_closed_requirement_is_not_raised(org):
    answered, closed = requirement(org, "A?"), requirement(org, "B?")
    org.mgmt.ok("post", f"/v1/requirements/{answered}/answer", json={"text": "Through the VPN", "confidence": "high"})
    org.mgmt.ok("patch", f"/v1/requirements/{closed}", json={"status": "closed"})

    assert not _checks(org)


def test_another_teams_plan_settles_nothing_on_this_one(org):
    req = requirement(org)
    other_ws = org.workspace("Second team")
    org.mgmt.ok(
        "post",
        f"/v1/workspaces/{other_ws}/plan/questions",
        json={"text": "Theirs?", "requirement_id": req},
    )

    assert [c["kind"] for c in _checks(org)] == ["requirement_unsupported"]


# ---- together -----------------------------------------------------------------------------------------------


def test_the_checks_run_in_their_order(org, db):
    req = requirement(org)
    h = added(org.mgmt, org, tactic="persistence")
    item = _assumption(org)
    _reports(org, db, "impact")
    _reports(org, db, "exfiltration")
    org.mgmt.ok("put", plan_url(org, "/tactics/exfiltration/not-expected"), json={"reason": "No data left"})

    assert [
        (c["kind"], c.get("known_id") or c.get("hypothesis_id") or c.get("requirement_id") or c["tactic"])
        for c in _checks(org)
    ] == [
        ("tactic_reports", "impact"),
        ("tactic_not_expected_reports", "exfiltration"),
        ("assumption_untested", item["id"]),
        ("hypothesis_no_question", h["id"]),
        ("requirement_unsupported", req),
    ]


def test_a_review_keeps_its_checks_as_they_were_when_it_was_asked_for(org):
    item = _assumption(org)
    first = reviewed(org.lead, org)
    org.lead.ok("delete", plan_url(org, f"/known/{item['id']}"))
    reviewed(org.lead, org)

    runs = org.lead.ok("get", plan_url(org, "/coach"))["runs"]

    assert [r["checks"] for r in runs] == [[], first["checks"]]
    assert first["checks"] == [{"kind": "assumption_untested", "known_id": item["id"], "text": item["text"]}]
