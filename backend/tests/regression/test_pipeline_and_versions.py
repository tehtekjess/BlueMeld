"""The review pipeline and versions (SPEC 2.6, 2.8, 3.7), as wave 2 of the bug hunt found them: an
accept that left its review open, a recall that left a recalled version current, and a pipeline
edit that could hand the Intel cell's stage to someone else, fail with a server error, or delete
the reviews a removed stage held."""

from __future__ import annotations

from typing import Any, Final

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.reports.models import PipelineStage, Review
from bluemeld.ttp.models import TTPReport

from helpers import new_board, stage_review_id, to_management
from small_org import SmallOrg

INTEL: Final = {"key": "intel", "kind": "internal", "owner_role": "intel"}
MANAGEMENT: Final = {"key": "management", "kind": "internal", "owner_role": "management"}
REVIEW_SCOPES: Final = ["reports:read", "reports:review"]


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _reviews(db: Session, ttp_id: str) -> list[Review]:
    db.expire_all()
    return list(
        db.scalars(select(Review).where(Review.ttp_report_id == ttp_id).order_by(Review.entered_at, Review.id)).all()
    )


# ---- an accept closes its review ----------------------------------------------------------------


def test_managements_accept_closes_its_review(demo, db, client_for):
    """Regression: the review closed after accepting had taken the report out of its stage, so it
    found no review to close and Management's review stayed undecided."""
    lee, ian, casey = client_for("lee"), client_for("ian"), client_for("casey")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    version = to_management(lee, ian, tid)

    casey.ok("post", f"/v1/management/versions/{version['id']}/accept")

    assert [(r.decision, r.decided_at is not None) for r in _reviews(db, tid)] == [("forward", True), ("accept", True)]


def test_an_external_stage_that_accepts_reads_its_review_back_as_decided(org, db):
    """Regression: the last stage's accept left its review undecided, so the external stage's own
    `GET /reviews/{id}` said the report it had just accepted was still waiting."""
    judge = org.api_client(REVIEW_SCOPES, name="Judging app")
    stage = {"key": "judging", "kind": "external", "service_client_id": judge["client_id"]}
    org.admin.ok("put", "/v1/admin/pipeline", json={"stages": [INTEL, stage]})
    tid = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{tid}/submit")
    org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")
    review = stage_review_id(db, tid, "judging")
    bearer = org.bearer(judge)

    org.anon.post(f"/v1/reviews/{review}/decision", headers=bearer, json={"decision": "accept"})

    seen = org.anon.get(f"/v1/reviews/{review}", headers=bearer).json()
    assert seen["decision"] == "accept" and seen["decided_at"] is not None


# ---- a recall leaves no recalled version current --------------------------------------------


@pytest.mark.parametrize("afterwards", ["withdraw", "reopen"])
def test_recalling_the_current_version_falls_back_whatever_the_reports_status(demo, db, client_for, afterwards):
    """Regression: a recall moved the report off its recalled version only while Management had it
    or it was accepted; a withdrawn or reopened report kept pointing at the recalled version, which
    Management's version page then called current."""
    lee, ian, casey = client_for("lee"), client_for("ian"), client_for("casey")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    version = to_management(lee, ian, tid)
    casey.ok("post", f"/v1/management/versions/{version['id']}/accept")
    lee.ok("post", f"/v1/ttp-reports/{tid}/reopen")
    if afterwards == "withdraw":
        # Withdrawing recalls the current accepted version, v2, so the report falls back to v1 (SPEC 2.6).
        v2 = to_management(lee, ian, tid, note="Second.")
        casey.ok("post", f"/v1/management/versions/{v2['id']}/accept")
        lee.ok("post", f"/v1/ttp-reports/{tid}/withdraw", json={"reason": "Duplicate"})

    ian.ok("post", f"/v1/intel/versions/{version['id']}/recall", json={"reason": "Wrong host"})

    assert lee.ok("get", f"/v1/ttp-reports/{tid}")["current_version"] is None
    assert casey.ok("get", f"/v1/versions/{version['id']}")["is_current"] is False
    assert lee.ok("get", f"/v1/ttp-reports/{tid}")["raw_status"] == (
        "withdrawn" if afterwards == "withdraw" else "draft"
    )


# ---- checking a pipeline before it is saved --------------------------------------------------


def _put(org: SmallOrg, app, stages: list[dict[str, Any]]) -> Any:
    """`PUT /admin/pipeline` as the admin, answering a server error instead of raising it."""
    raw = TestClient(app, raise_server_exceptions=False, cookies=org.admin.http.cookies)
    return raw.put("/v1/admin/pipeline", json={"stages": stages}, headers={"x-csrf-token": str(org.admin.csrf)})


@pytest.mark.parametrize(
    "first",
    [
        {"key": "intel", "kind": "internal", "owner_role": "management"},
        {"key": "intel", "kind": "external", "service_client_id": "JUDGE"},
    ],
    ids=["owned-by-management", "external"],
)
def test_the_first_stage_is_the_intel_cells_own(org, app, first):
    """Regression: only the first stage's key was checked, so the Intel cell's stage could be saved
    as Management's or a service account's, and the Intel cell lost its own queue."""
    judge = org.api_client(REVIEW_SCOPES)
    stage = {**first, "service_client_id": judge["client_id"]} if first["kind"] == "external" else first

    r = _put(org, app, [stage, MANAGEMENT])

    assert (r.status_code, r.json()["detail"]) == (422, "The first stage must be the Intel cell")


@pytest.mark.parametrize(
    "stage",
    [
        {"kind": "internal", "owner_role": "intel"},
        {"key": 7, "kind": "internal", "owner_role": "intel"},
        {"key": ["x"], "kind": "internal", "owner_role": "intel"},
        {"key": "  ", "kind": "internal", "owner_role": "intel"},
        {"key": "x", "kind": "robot", "owner_role": "intel"},
        {"key": "x", "label": 5, "kind": "internal", "owner_role": "intel"},
    ],
    ids=["no-key", "number-key", "list-key", "blank-key", "unknown-kind", "number-label"],
)
def test_a_stage_of_the_wrong_shape_is_refused(org, app, stage):
    """Regression: a later stage without a key failed with a server error (500), and one of an
    unknown kind was saved."""
    r = _put(org, app, [INTEL, stage, MANAGEMENT])

    assert r.status_code == 422


# ---- removing and changing stages ---------------------------------------------------------------


@pytest.fixture
def judging(org) -> Any:
    """Intel, an external judging stage, then Management; returns the judging stage's service account."""
    judge = org.api_client(REVIEW_SCOPES, name="Judging app")
    org.external_stage("judging", judge["client_id"])
    return judge


def _submitted(org: SmallOrg, title: str) -> str:
    tid: str = new_board(org.lead, org.ws_id, title=title)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{tid}/submit")
    return tid


def _without_judging(org: SmallOrg, app) -> Any:
    return _put(org, app, [INTEL, MANAGEMENT])


def test_a_stage_a_report_is_in_cannot_be_removed(org, app, judging):
    """Regression: the refusal named every report in review; now it names the reports in the stage."""
    tid = _submitted(org, "Beacon one")
    org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")

    r = _without_judging(org, app)

    assert (r.status_code, r.json()["detail"]) == (
        409,
        "1 TTP report is in Judging; a stage can be removed only when no report is in it",
    )


def test_an_empty_stage_is_removed_while_other_reports_are_in_review(org, app, judging, db):
    """Regression: any report in review anywhere blocked removing any stage; SPEC 3.7 blocks only
    the stage reports are in."""
    _submitted(org, "Waiting with the Intel cell")

    r = _without_judging(org, app)

    assert r.status_code == 200 and [s["key"] for s in r.json()] == ["intel", "management"]


def test_a_removed_stage_keeps_its_reviews_and_comes_back_when_added_again(org, app, judging, db):
    """Regression: removing a stage deleted its row, and the database cascade deleted every review
    it had held: its decisions, and the questions its returns asked the team."""
    tid = _submitted(org, "Beacon one")
    org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")
    review = stage_review_id(db, tid, "judging")
    org.anon.post(
        f"/v1/reviews/{review}/decision",
        headers=org.bearer(judging),
        json={"decision": "return", "questions": ["Which proxy saw it?"]},
    )
    before = db.scalar(select(PipelineStage.id).where(PipelineStage.key == "judging"))

    assert _without_judging(org, app).status_code == 200
    kept = db.get(Review, review)
    org.external_stage("judging", judging["client_id"])

    assert kept is not None and kept.questions == ["Which proxy saw it?"]
    assert db.scalar(select(PipelineStage.id).where(PipelineStage.key == "judging")) == before


def test_a_stage_a_report_is_in_keeps_its_kind_and_owner(org, app, judging, db):
    """Regression: a stage could change kind or owner with reports in it, leaving them in a status
    the new stage doesn't give (an external review in an internal Intel stage, say)."""
    tid = _submitted(org, "Beacon one")
    org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")
    internal = {"key": "judging", "kind": "internal", "owner_role": "intel"}

    r = _put(org, app, [INTEL, internal, MANAGEMENT])

    assert r.status_code == 409 and r.json()["detail"].endswith(
        "its kind and owner role can change only when no report is in it"
    )
    db.expire_all()
    assert db.get_one(TTPReport, tid).status == "external_review"
