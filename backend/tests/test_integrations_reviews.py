"""External review stages (SPEC 4, Pipeline): a stage's service account reads the review in front
of it and decides it (return, hold, forward, accept); nobody else may, and a decided review stays
decided."""

from __future__ import annotations

from typing import Any

import pytest

from conftest import UserClient
from helpers import new_board, stage_review_id
from small_org import SmallOrg, another_org

REVIEW_SCOPES = ["reports:read", "reports:review"]


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def judge(org) -> Any:
    """The judging app's service account, the owner of an external stage between Intel and Management."""
    svc = org.api_client(REVIEW_SCOPES, name="Judging app")
    org.external_stage("judging", svc["client_id"])
    return svc


@pytest.fixture
def in_judging(db, org, judge) -> dict[str, str]:
    """A report the Intel cell forwarded into the judging stage, and its open review there."""
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")
    org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{ttp}/forward")
    return {
        "ttp": ttp,
        "review": stage_review_id(db, ttp, "judging"),
        "intel_review": stage_review_id(db, ttp, "intel"),
    }


def _decide(org: SmallOrg, headers: dict[str, str], review: str, **body: Any) -> Any:
    return org.anon.post(f"/v1/reviews/{review}/decision", headers=headers, json=body)


def _status(org: SmallOrg, ttp: str) -> Any:
    return org.intel_lead.ok("get", f"/v1/ttp-reports/{ttp}")


# ---- reading a review ---------------------------------------------------------------------


def test_the_stage_reads_the_review_in_front_of_it(org, judge, in_judging):
    r = org.anon.get(f"/v1/reviews/{in_judging['review']}", headers=org.bearer(judge))

    assert r.status_code == 200
    body = r.json()
    assert (body["id"], body["ttp_report_id"], body["stage"]) == (in_judging["review"], in_judging["ttp"], "judging")
    assert body["entered_at"] and body["decided_at"] is None and body["decision"] is None


def test_another_service_account_does_not_find_the_review(org, judge, in_judging):
    other = org.bearer(org.api_client(REVIEW_SCOPES, name="Other app"))

    assert org.anon.get(f"/v1/reviews/{in_judging['review']}", headers=other).status_code == 404


def test_an_unknown_review_is_not_found(org, judge):
    assert org.anon.get("/v1/reviews/rev_unknown", headers=org.bearer(judge)).status_code == 404


def test_a_person_does_not_read_reviews_through_this_route(org, judge, in_judging):
    r = org.intel_lead.get(f"/v1/reviews/{in_judging['review']}")

    assert r.status_code == 403 and r.json()["detail"] == "Only a service account can do this"


# ---- deciding it --------------------------------------------------------------------------


def test_holding_keeps_the_report_in_the_stage(org, judge, in_judging):
    r = _decide(org, org.bearer(judge), in_judging["review"], decision="hold", feedback="Waiting for the scorer")

    assert r.status_code == 200 and r.json() == {"ok": True, "status": "external_review"}
    report = _status(org, in_judging["ttp"])
    assert report["held"] is True and report["status_label"]["label"] == "Under review: Judging"


def test_a_held_review_may_still_be_forwarded(org, judge, in_judging):
    headers = org.bearer(judge)
    _decide(org, headers, in_judging["review"], decision="hold")

    r = _decide(org, headers, in_judging["review"], decision="forward")

    assert r.status_code == 200 and r.json()["status"] == "with_management"


def test_a_decided_review_stays_decided(org, judge, in_judging):
    headers = org.bearer(judge)
    _decide(org, headers, in_judging["review"], decision="forward")

    again = _decide(org, headers, in_judging["review"], decision="return", feedback="Too late")
    read = org.anon.get(f"/v1/reviews/{in_judging['review']}", headers=headers).json()

    assert again.status_code == 409 and again.json()["detail"] == "This review is already decided"
    assert read["decided_at"] and read["decision"] == "forward"


@pytest.mark.parametrize("decision", ["approve", "", "FORWARD"])
def test_an_unknown_decision_is_refused_and_changes_nothing(org, judge, in_judging, decision):
    r = _decide(org, org.bearer(judge), in_judging["review"], decision=decision)

    assert r.status_code == 422 and r.json()["detail"] == "The decision must be return, hold, forward or accept"
    assert _status(org, in_judging["ttp"])["raw_status"] == "external_review"


def test_an_internal_stages_review_is_not_the_service_accounts_to_decide(org, judge, in_judging):
    r = _decide(org, org.bearer(judge), in_judging["intel_review"], decision="forward")

    assert r.status_code == 404


def test_an_unknown_review_cannot_be_decided(org, judge):
    assert _decide(org, org.bearer(judge), "rev_unknown", decision="forward").status_code == 404


def test_another_organizations_service_account_does_not_find_the_review(app, db, org, judge, in_judging):
    another_org(db, "third", "admin@third.test", "pw-third")
    theirs = UserClient(app, "admin@third.test", "pw-third").ok(
        "post", "/v1/admin/api-clients", json={"name": "Theirs", "scopes": REVIEW_SCOPES}
    )

    r = _decide(org, org.bearer(theirs), in_judging["review"], decision="forward")

    assert r.status_code == 404 and _status(org, in_judging["ttp"])["raw_status"] == "external_review"


def test_a_service_account_without_the_review_scope_may_not_decide(org, judge, in_judging):
    org.admin.ok("patch", f"/v1/admin/api-clients/{judge['client_id']}", json={"scopes": ["reports:read"]})

    r = _decide(org, org.bearer(judge), in_judging["review"], decision="forward")

    assert (
        r.status_code == 403
        and r.json()["detail"] == "The token lacks the reports:review scope; give the API client that scope"
    )


def test_a_person_does_not_decide_an_external_stage(org, judge, in_judging):
    r = org.intel_lead.post(f"/v1/reviews/{in_judging['review']}/decision", json={"decision": "forward"})

    assert r.status_code == 403 and r.json()["detail"] == "External stages decide through a service account"
