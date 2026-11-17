"""The side effects of each step of a TTP report's review (SPEC 2.6 and 2.7, and the automatic reopen
in 2.1) that the lifecycle machine does not check: the cards and fields each step writes, the exact
refusals, what the team sees, and how gaps and waivers behave."""

from __future__ import annotations

from typing import Any

import pytest

from conftest import UserClient
from helpers import fill_beacon_report, new_board, outbox, prepare_version, to_management
from small_org import SmallOrg


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _cards(org: SmallOrg, inv: str) -> list[Any]:
    return list(org.lead.ok("get", f"/v1/investigations/{inv}/cards"))


def _report(org: SmallOrg, ttp: str) -> Any:
    return org.lead.ok("get", f"/v1/ttp-reports/{ttp}")


def _status(org: SmallOrg, inv: str) -> str:
    return str(org.lead.ok("get", f"/v1/investigations/{inv}")["investigation"]["raw_status"])


def _accepted(org: SmallOrg, ttp: str) -> Any:
    """The report forwarded to Management and accepted; returns its version."""
    version = to_management(org.lead, org.intel_lead, ttp)
    org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept")
    return version


def _accepted_then_pending(org: SmallOrg, ttp: str) -> tuple[Any, Any]:
    """v1 accepted, then the report reopened and v2 forwarded (pending)."""
    v1 = _accepted(org, ttp)
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/reopen")
    return v1, to_management(org.lead, org.intel_lead, ttp, note="Second.")


# ---- a closed board reopens when its report comes back (SPEC 2.1) ----------------------------------


def test_a_returned_report_reopens_its_closed_board_with_a_card(org):
    board = new_board(org.lead, org.ws_id)
    org.lead.ok("post", f"/v1/ttp-reports/{board['ttp']['id']}/submit")
    org.lead.ok("post", f"/v1/investigations/{board['id']}/close")

    org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{board['ttp']['id']}/return", json={"feedback": "Which host?"})

    assert _status(org, board["id"]) == "open"
    assert _cards(org, board["id"])[-1]["body"] == f"{board['ttp']['key']} returned by Intel cell.\n\nWhich host?"


def test_a_recall_reopens_the_closed_board_with_a_card(org):
    board = new_board(org.lead, org.ws_id)
    version = to_management(org.lead, org.intel_lead, board["ttp"]["id"])
    org.lead.ok("post", f"/v1/investigations/{board['id']}/close")

    org.intel_lead.ok("post", f"/v1/intel/versions/{version['id']}/recall", json={"reason": "Wrong host"})

    assert _status(org, board["id"]) == "open"
    assert _cards(org, board["id"])[-1]["body"] == (
        f"{board['ttp']['key']} v1 was recalled by Intel cell for correction.\n\nWrong host"
    )


def test_an_update_request_reopens_the_closed_board(org):
    board = new_board(org.lead, org.ws_id)
    version = _accepted(org, board["ttp"]["id"])
    org.lead.ok("post", f"/v1/investigations/{board['id']}/close")

    org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/request-update", json={"feedback": "Which accounts?"})

    assert _status(org, board["id"]) == "open"


# ---- submitting, returning and forwarding (SPEC 2.6) ---------------------------------------------


def test_submitting_sets_the_time_tells_the_board_and_counts_waivers(db, org):
    board = new_board(org.lead, org.ws_id)

    out = org.lead.ok("post", f"/v1/ttp-reports/{board['ttp']['id']}/submit")

    submitted = [o.payload for o in outbox(db, "ttp_report.submitted")]
    assert out["submitted_at"]
    assert _cards(org, board["id"])[-1]["body"] == f"{board['ttp']['key']} T1071.001 submitted to Intel cell."
    assert [p["waived_gaps"] for p in submitted if p["ttp_report"]["id"] == board["ttp"]["id"]] == [0]


def test_a_refused_submit_says_why_and_lists_the_gaps(org):
    board = new_board(org.lead, org.ws_id, complete=False)
    ttp = org.lead.ok("post", f"/v1/investigations/{board['id']}/ttp-reports", json={"attack_id": "T1071.001"})

    r = org.lead.post(f"/v1/ttp-reports/{ttp['id']}/submit")

    assert (
        r.status_code == 409 and r.json()["detail"]["message"] == "Fill or waive the required items before submitting"
    )
    assert r.json()["detail"]["gaps"]


def test_resubmitting_clears_the_returned_feedback(org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")
    org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{ttp}/return", json={"feedback": "Which host?"})

    out = org.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")

    assert out["returned_feedback"] is None


def test_an_intel_return_records_the_stage_feedback_questions_and_time(org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")

    org.intel_lead.ok(
        "post", f"/v1/intel/ttp-reports/{ttp}/return", json={"feedback": "Fix it", "questions": [" Which? ", " "]}
    )

    feedback = _report(org, ttp)["returned_feedback"]
    assert (feedback["stage_label"], feedback["feedback"], feedback["questions"]) == (
        "Intel cell",
        "Fix it",
        ["Which?"],
    )
    assert feedback["at"].endswith("Z")


@pytest.mark.parametrize("action", ["hold", "return", "forward"])
def test_the_intel_cell_does_not_decide_on_a_draft(org, action):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]

    r = org.intel_lead.post(f"/v1/intel/ttp-reports/{ttp}/{action}", json={"feedback": "x", "held": True})

    assert (r.status_code, r.json()["detail"]) == (409, "The report is not in review")


def test_a_forward_into_management_with_open_items_says_so(org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")

    r = org.intel_lead.post(f"/v1/intel/ttp-reports/{ttp}/forward")

    assert r.status_code == 409 and r.json()["detail"]["message"] == "The version check has open items"


def test_an_analyst_cannot_forward_into_management(org):
    analyst = org.person("analyst@other.test", [{"role": "intel"}])
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")
    prepare_version(org.intel_lead, ttp)

    r = analyst.post(f"/v1/intel/ttp-reports/{ttp}/forward")

    assert (r.status_code, r.json()["detail"]) == (403, "Only the Intel lead forwards to Management")


def test_the_team_does_not_see_the_version_draft(org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")

    prepare_version(org.intel_lead, ttp)

    assert "version_draft" not in _report(org, ttp)


# ---- Management's decisions and the Intel lead's recall (SPEC 2.6) ----------------------------


def test_acceptance_tells_the_board(org):
    board = new_board(org.lead, org.ws_id)
    version = to_management(org.lead, org.intel_lead, board["ttp"]["id"])

    out = org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept")

    assert _cards(org, board["id"])[-1]["body"] == f"{board['ttp']['key']} accepted as v1."
    assert out["accepted_by"] == org.mgmt.me["user"]["id"] and out["accepted_at"]
    assert _report(org, board["ttp"]["id"])["accepted_at"]


def test_acceptance_posts_nothing_on_a_closed_board(org):
    board = new_board(org.lead, org.ws_id)
    version = to_management(org.lead, org.intel_lead, board["ttp"]["id"])
    org.lead.ok("post", f"/v1/investigations/{board['id']}/close")
    before = len(_cards(org, board["id"]))

    org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept")

    assert (len(_cards(org, board["id"])), _status(org, board["id"])) == (before, "closed")


def test_an_update_is_requested_on_the_current_version_only(org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    v1, v2 = _accepted_then_pending(org, ttp)
    org.mgmt.ok("post", f"/v1/management/versions/{v2['id']}/accept")

    r = org.mgmt.post(f"/v1/management/versions/{v1['id']}/request-update", json={"feedback": "More"})

    assert (r.status_code, r.json()["detail"]) == (409, "A newer version exists; request the update on that one")


def test_a_requested_update_is_marked_after_accept(org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    version = _accepted(org, ttp)

    org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/request-update", json={"feedback": "Which accounts?"})

    assert _report(org, ttp)["returned_feedback"]["after_accept"] is True


def test_recalling_the_current_version_falls_back_to_the_last_accepted(org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    _, v2 = _accepted_then_pending(org, ttp)
    org.mgmt.ok("post", f"/v1/management/versions/{v2['id']}/accept")

    org.intel_lead.ok("post", f"/v1/intel/versions/{v2['id']}/recall", json={"reason": "Wrong host"})

    report = _report(org, ttp)
    assert (report["raw_status"], report["current_version"]["number"], report["returned_feedback"]["feedback"]) == (
        "returned",
        1,
        "Wrong host",
    )


# ---- withdrawing and reopening (SPEC 2.6) -------------------------------------------------------


def test_a_withdrawn_report_leaves_the_boards_list_and_counts_but_not_the_workspaces(org):
    board = new_board(org.lead, org.ws_id)
    ttp = board["ttp"]["id"]

    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/withdraw", json={"reason": "Duplicate"})

    on_board = [t["id"] for t in org.lead.ok("get", f"/v1/investigations/{board['id']}/ttp-reports")]
    asked_for = org.lead.ok("get", f"/v1/investigations/{board['id']}/ttp-reports?include_withdrawn=true")
    in_workspace = [t["id"] for t in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/ttp-reports")]
    row = next(r for r in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/investigations") if r["id"] == board["id"])
    assert ttp not in on_board and ttp in [t["id"] for t in asked_for] and ttp in in_workspace
    assert [row["ttp_counts"][k] for k in ("draft", "under_review", "returned", "accepted")] == [0, 0, 0, 0]


def test_reopening_a_withdrawn_report_clears_the_reason(org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/withdraw", json={"reason": "Duplicate"})

    out = org.lead.ok("post", f"/v1/ttp-reports/{ttp}/reopen")

    assert out["raw_status"] == "draft" and not out.get("withdrawn_reason")


# ---- gaps and waivers (SPEC 2.7) ----------------------------------------------------------------


def _stored_gap(c: UserClient, ttp: str, code: str) -> Any:
    return next(g for g in c.ok("post", f"/v1/ttp-reports/{ttp}/check")["stored_gaps"] if g["code"] == code)


def test_the_technique_gap_says_it_cannot_be_waived(org):
    board = new_board(org.lead, org.ws_id, complete=False)
    ttp = org.lead.ok("post", f"/v1/investigations/{board['id']}/ttp-reports", json={})["id"]
    gap = _stored_gap(org.lead, ttp, "core_technique")

    r = org.lead.post(f"/v1/ttp-reports/{ttp}/gaps/{gap['id']}/waive", json={"reason": "later"})

    assert (r.status_code, r.json()["detail"]) == (
        422,
        "Pick the technique: a TTP report cannot be submitted without one",
    )


def test_a_waiver_outlives_its_gap_closing_and_reopening(org):
    board = new_board(org.lead, org.ws_id, complete=False)
    ttp = org.lead.ok(
        "post", f"/v1/investigations/{board['id']}/ttp-reports", json={"attack_id": "T1071.001", "behavior": "short"}
    )["id"]
    gap = _stored_gap(org.lead, ttp, "core_behavior")
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/gaps/{gap['id']}/waive", json={"reason": "Not known"})
    org.lead.ok("patch", f"/v1/ttp-reports/{ttp}", json={"behavior": "A long enough behavior text"})

    org.lead.ok("patch", f"/v1/ttp-reports/{ttp}", json={"behavior": "short"})

    again = _stored_gap(org.lead, ttp, "core_behavior")
    assert (again["id"], again["waived"]) == (gap["id"], True)


def test_a_waiver_and_its_withdrawal_are_both_audited(org):
    board = new_board(org.lead, org.ws_id)
    ttp = org.lead.ok(
        "post", f"/v1/investigations/{board['id']}/ttp-reports", json={"event_ids": [board["event"]["id"]]}
    )
    fill_beacon_report(org.lead, ttp["id"])
    gap = org.lead.post(f"/v1/ttp-reports/{ttp['id']}/submit").json()["detail"]["gaps"][0]
    org.lead.ok("post", f"/v1/ttp-reports/{ttp['id']}/gaps/{gap['id']}/waive", json={"reason": "NetFlow only"})

    org.lead.ok("delete", f"/v1/ttp-reports/{ttp['id']}/gaps/{gap['id']}/waive")

    entries = org.admin.ok("get", "/v1/admin/audit", params={"action": "gap.", "target_id": ttp["id"]})
    assert sorted((e["action"], e["detail"].get("reason"), e["detail"]["gap"]) for e in entries) == [
        ("gap.unwaived", None, gap["code"]),
        ("gap.waived", "NetFlow only", gap["code"]),
    ]


def test_the_team_does_not_see_version_check_items(org):
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{ttp}/submit")
    org.intel_lead.ok("put", f"/v1/intel/ttp-reports/{ttp}/version-draft", json={"change_note": ""})

    team_gaps = org.lead.ok("get", f"/v1/ttp-reports/{ttp}/gaps") + _report(org, ttp)["stored_gaps"]

    assert "version" not in {g["source"] for g in team_gaps}
    assert "version" in {g["source"] for g in org.intel_lead.ok("get", f"/v1/ttp-reports/{ttp}/gaps")}
