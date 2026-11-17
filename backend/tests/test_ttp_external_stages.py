"""External review stages for TTP reports: a scoring app's service account reads and decides on
reports in its stage (return, forward; accept only as the last stage), and no other client may."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.ttp.models import TTPReport

from conftest import UserClient
from helpers import client_token, new_board, outbox


def status(c: UserClient, ttp_id: str) -> Any:
    return c.ok("get", f"/v1/ttp-reports/{ttp_id}")["status_label"]


def _last_judging_review(db: Session, tid: str) -> Any:
    """The review the report's latest move into the external judging stage opened."""
    changed = [
        o
        for o in outbox(db, "ttp_report.stage_changed")
        if o.payload["ttp_report"]["id"] == tid and o.payload["stage"]["key"] == "judging"
    ]
    return changed[-1].payload["review_id"]


def _judging_between_intel_and_management(admin: UserClient, svc: Any) -> None:
    """The pipeline: Fusion cell, then an external judging stage (`svc`), then exercise control."""
    stages = admin.ok(
        "put",
        "/v1/admin/pipeline",
        json={
            "stages": [
                {"key": "intel", "kind": "internal", "owner_role": "intel", "label": "Fusion cell"},
                {"key": "judging", "kind": "external", "label": "Judging", "service_client_id": svc["client_id"]},
                {
                    "key": "management",
                    "kind": "internal",
                    "owner_role": "management",
                    "label": "Exercise control",
                    "may_approve_actions": True,
                },
            ]
        },
    )
    assert [s["key"] for s in stages] == ["intel", "judging", "management"]


def _judging_returns(anon: TestClient, h: dict[str, str], review_id: str, lee: UserClient, tid: str) -> None:
    """The external stage cannot accept (it is not the last stage) but returns the report, with
    feedback and questions the team sees."""
    assert (
        anon.post(f"/v1/reviews/{review_id}/decision", headers=h, json={"decision": "accept"}).status_code == 409
    )  # not the last stage
    r = anon.post(
        f"/v1/reviews/{review_id}/decision",
        headers=h,
        json={
            "decision": "return",
            "feedback": "Need the second IOC",
            "questions": ["What else did the host contact?"],
        },
    )
    assert r.status_code == 200, r.text
    t = lee.ok("get", f"/v1/ttp-reports/{tid}")
    assert t["status_label"]["label"] == "Returned by Judging" and t["returned_feedback"]["questions"] == [
        "What else did the host contact?"
    ]


def _another_client_cannot_decide(admin: UserClient, anon: TestClient, review_id: str) -> None:
    """A client with the review scope that is not the stage's own does not see the review."""
    other = admin.ok("post", "/v1/admin/api-clients", json={"name": "other", "scopes": ["reports:review"]})
    assert (
        anon.post(
            f"/v1/reviews/{review_id}/decision",
            headers={"Authorization": f"Bearer {client_token(anon, other)}"},
            json={"decision": "return", "feedback": "x"},
        ).status_code
        == 404
    )


def test_external_stage_contract(app, demo, db, client_for):
    admin, lee, ivy = client_for("admin"), client_for("lee"), client_for("ivy")
    svc = admin.ok(
        "post",
        "/v1/admin/api-clients",
        json={"name": "scoring app", "scopes": ["reports:read", "events:read", "reports:review"]},
    )
    _judging_between_intel_and_management(admin, svc)
    b = new_board(lee, demo["ws"]["blue-1"].id)
    tid = b["ttp"]["id"]
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    ivy.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")  # into an external stage: any Intel analyst
    assert status(lee, tid)["label"] == "Under review: Judging"
    review_id = _last_judging_review(db, tid)
    anon = TestClient(app)
    h = {"Authorization": f"Bearer {client_token(anon, svc)}"}
    assert anon.get(f"/v1/ttp-reports/{tid}", headers=h).status_code == 200
    _judging_returns(anon, h, review_id, lee, tid)
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    ivy.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")
    review_id = _last_judging_review(db, tid)
    r = anon.post(f"/v1/reviews/{review_id}/decision", headers=h, json={"decision": "forward"})
    assert r.status_code == 200 and r.json()["status"] == "with_management"
    assert status(lee, tid)["label"] == "Under review: Exercise control"
    versions = lee.ok("get", f"/v1/ttp-reports/{tid}/versions")
    assert versions and versions[0]["number"] == 1 and versions[0]["state"] == "pending"
    _another_client_cannot_decide(admin, anon, review_id)


def _back_to_draft_everything_in_flight(db: Session) -> None:
    """Move the demo's reports that are in review back to draft, so the pipeline can change."""
    for t in db.scalars(
        select(TTPReport).where(TTPReport.status.in_(("submitted", "intel_review", "with_management")))
    ).all():
        t.status = "draft"
        t.current_stage_id = None
    db.commit()


def test_judging_as_last_stage_accepts_with_a_version(app, demo, db, client_for):
    admin, lee, ivy = client_for("admin"), client_for("lee"), client_for("ivy")
    svc = admin.ok(
        "post", "/v1/admin/api-clients", json={"name": "judge", "scopes": ["reports:read", "reports:review"]}
    )
    new_stages = {
        "stages": [
            {"key": "intel", "kind": "internal", "owner_role": "intel"},
            {"key": "judging", "kind": "external", "label": "Judging", "service_client_id": svc["client_id"]},
        ]
    }
    assert admin.put("/v1/admin/pipeline", json=new_stages).status_code == 409  # demo reports are in flight
    _back_to_draft_everything_in_flight(db)
    admin.ok("put", "/v1/admin/pipeline", json=new_stages)
    b = new_board(lee, demo["ws"]["blue-1"].id)
    tid = b["ttp"]["id"]
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    ivy.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")
    review_id = [o for o in outbox(db, "ttp_report.stage_changed") if o.payload["ttp_report"]["id"] == tid][-1].payload[
        "review_id"
    ]
    anon = TestClient(app)
    r = anon.post(
        f"/v1/reviews/{review_id}/decision",
        headers={"Authorization": f"Bearer {client_token(anon, svc)}"},
        json={"decision": "accept"},
    )
    assert r.status_code == 200, r.text
    assert status(lee, tid)["label"] == "Accepted (v1)"


@pytest.mark.parametrize("action", ["hold", "return", "forward"])
def test_the_intel_cell_does_not_decide_while_an_external_stage_has_it(demo, client_for, action):
    admin, lee, ivy = client_for("admin"), client_for("lee"), client_for("ivy")
    judge = admin.ok("post", "/v1/admin/api-clients", json={"name": "judge", "scopes": ["reports:review"]})
    _judging_between_intel_and_management(admin, judge)
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    ivy.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")

    r = ivy.post(f"/v1/intel/ttp-reports/{tid}/{action}", json={"feedback": "Which host?", "held": True})

    assert (r.status_code, r.json()["detail"]) == (409, "This report is with an external stage")
