"""Lifecycle defects the model-based tests (`tests/test_lifecycle_*.py`) found: transitions
refused with the wrong answer, and a state an object could reach though SPEC.md Part 2 forbids it."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from helpers import new_board, to_management


@pytest.mark.parametrize("action", ["forward", "hold", "return"])
def test_an_intel_decision_on_a_report_management_has_is_a_wrong_state(demo, client_for, action):
    """Regression: the Intel lead's forward, hold or return on a report that Management has was
    refused with 403 "Management only", as if the lead lacked a right. The report is in the wrong
    state for it, which is 409 (SPEC, Conventions)."""
    alice, ian = client_for("alice"), client_for("ian")
    ttp_id = new_board(alice, demo["ws"]["blue-1"].id)["ttp"]["id"]
    to_management(alice, ian, ttp_id)

    r = ian.post(f"/v1/intel/ttp-reports/{ttp_id}/{action}", json={"feedback": "Say which host."})

    assert (r.status_code, r.json()["detail"]) == (409, "The report is not with the Intel cell")


@pytest.mark.parametrize("who", ["ivy", "ian"])
def test_an_intel_edit_of_a_report_not_under_review_is_a_wrong_state(demo, client_for, who):
    """Regression: the Intel cell's edit of its zone (assessment, TLP) on a draft report was refused
    with 403 "You are not allowed to do this". The Intel cell may edit it, during review: outside
    review the report is in the wrong state, which is 409 (SPEC 1.3, Conventions)."""
    ttp_id = new_board(client_for("alice"), demo["ws"]["blue-1"].id)["ttp"]["id"]

    r = client_for(who).patch(f"/v1/intel/ttp-reports/{ttp_id}", json={"intel_assessment": "Likely the same actor."})

    assert (r.status_code, r.json()["detail"]) == (409, "The Intel cell edits a report only while it is under review")


def test_a_scheduled_bulletin_keeps_somewhere_to_go(demo, client_for):
    """Regression: an edit could take every workspace off a scheduled bulletin, and when its time
    came the worker published it to no one, though a release needs at least one workspace (SPEC
    2.11)."""
    ivy = client_for("ivy")
    bul = ivy.ok("post", "/v1/intel/bulletins", json={"title": "Beaconing to 198.51.100.99"})
    tomorrow = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
    client_for("ian").ok("post", f"/v1/intel/bulletins/{bul['id']}/publish", json={"scheduled_for": tomorrow})

    r = ivy.patch(f"/v1/intel/bulletins/{bul['id']}", json={"all_workspaces": False, "workspace_ids": []})

    assert (r.status_code, r.json()["detail"]) == (422, "Pick the workspaces to release to")
    assert ivy.ok("get", f"/v1/intel/bulletins/{bul['id']}")["all_workspaces"] is True
