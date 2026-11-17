"""Authorization that depends on state, which one matrix cell can't show (see authz_matrix.py):
who can act on a closed board and on a report under review, TLP clearance (Management's, and every
reader's for bulletins and COP releases), what Management and Gold may see of a board's evidence,
and how long Gold and an executor may read a board (while a question is open, or a task approved)."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from http import HTTPStatus
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.actions.models import ActionRequest, AssistanceRequest
from bluemeld.ttp.models import TTPReport, TTPStatus

from authz_walk import EXECUTOR, ask, board_2_ids, executor_client
from conftest import UserClient, inv_by_prefix
from helpers import new_board, to_management

# ---- a closed board -----------------------------------------------------------------------


@pytest.fixture
def closed_board(demo, db, client_for) -> dict[str, Any]:
    ids = board_2_ids(demo, db)
    client_for("lee").ok("post", f"/v1/investigations/{ids['inv']}/close", json={"reason": "Contained"})
    return ids


@pytest.mark.parametrize(
    ("who", "call", "status"),
    [
        # The content is read-only for everyone (SPEC A.2, "Closed boards"): 409, the board's state.
        ("alice", ("post", "/v1/investigations/{inv}/cards", {"body": "x"}), HTTPStatus.CONFLICT),
        ("ivy", ("post", "/v1/investigations/{inv}/cards", {"body": "x"}), HTTPStatus.CONFLICT),
        ("alice", ("patch", "/v1/investigations/{inv}", {"summary": "x"}), HTTPStatus.CONFLICT),
        ("alice", ("post", "/v1/investigations/{inv}/observables", {"type": "ip", "value": "10.9.9.9"}), 409),
        ("alice", ("patch", "/v1/evidence/{ev}", {"caption": "x"}), HTTPStatus.CONFLICT),
        ("ivy", ("patch", "/v1/evidence/{ev}", {"evidence_type": "log"}), HTTPStatus.CONFLICT),
        ("alice", ("patch", "/v1/ttp-reports/{ttp}", {"behavior": "x"}), HTTPStatus.CONFLICT),
        ("alice", ("post", "/v1/investigations/{inv}/ttp-reports", {"attack_id": "T1059"}), HTTPStatus.CONFLICT),
        # Links, consolidation, Mark common, tombstoning and the management mark still work.
        ("alice", ("post", "/v1/investigations/{inv}/links", {"to_id": "{other}", "relation": "related"}), 201),
        ("lee", ("post", "/v1/investigations/{inv}/merge", {"into_id": "{other}"}), HTTPStatus.OK),
        ("lee", ("patch", "/v1/observables/{obs}", {"common": True}), HTTPStatus.OK),
        ("ian", ("patch", "/v1/evidence/{ev}", {"management_visible": True}), HTTPStatus.OK),
        ("lee", ("post", "/v1/evidence/{ev}/tombstone", {"reason": "Collected in error"}), HTTPStatus.OK),
        # Who could read it still reads it.
        ("gus", ("get", "/v1/investigations/{inv}/cards", None), HTTPStatus.OK),
        ("ivy", ("get", "/v1/investigations/{inv}/cards", None), HTTPStatus.OK),
        # Only its lead reopens it.
        ("alice", ("post", "/v1/investigations/{inv}/reopen", {}), HTTPStatus.FORBIDDEN),
        ("ian", ("post", "/v1/investigations/{inv}/reopen", {}), HTTPStatus.FORBIDDEN),
        ("bob", ("post", "/v1/investigations/{inv}/reopen", {}), HTTPStatus.NOT_FOUND),
        ("lee", ("post", "/v1/investigations/{inv}/reopen", {}), HTTPStatus.OK),
    ],
)
def test_who_can_act_on_a_closed_board(closed_board, client_for, who, call, status):
    r = ask(client_for(who), call, closed_board)

    assert r.status_code == status, r.text


@pytest.mark.regression
def test_regression_the_intel_lead_editing_a_closed_boards_event_gets_409(closed_board, client_for):
    """Regression: the Intel lead rewriting an event's management description on a closed board got
    403 "not allowed" instead of 409 for the board's state."""
    r = client_for("ian").patch(f"/v1/events/{closed_board['event']}", json={"description_management": "x"})

    assert r.status_code == HTTPStatus.CONFLICT


# ---- a report under review ----------------------------------------------------------------


@pytest.fixture
def reports_in_review(demo, db) -> dict[str, Any]:
    """#3's report, submitted to the Fusion cell; #1's, claimed by the Intel lead; one with Management."""
    return {
        "submitted": db.scalar(select(TTPReport.id).where(TTPReport.status == TTPStatus.SUBMITTED)),
        "intel_review": db.scalar(select(TTPReport.id).where(TTPReport.status == TTPStatus.INTEL_REVIEW)),
        "with_mgmt": db.scalar(
            select(TTPReport.id).where(TTPReport.status == TTPStatus.WITH_MANAGEMENT).order_by(TTPReport.number)
        ),
    }


@pytest.mark.parametrize(
    ("who", "call", "status"),
    [
        # While it is under review the team zone is frozen (409), and the Intel zone open to Intel.
        ("alice", ("patch", "/v1/ttp-reports/{submitted}", {"behavior": "x"}), HTTPStatus.CONFLICT),
        ("ivy", ("patch", "/v1/ttp-reports/{submitted}", {"intel_assessment": "Likely"}), HTTPStatus.OK),
        ("ivy", ("patch", "/v1/intel/ttp-reports/{submitted}", {"intel_assessment": "Likely"}), HTTPStatus.OK),
        # With Management, only the Intel lead edits the Intel zone.
        ("ivy", ("patch", "/v1/ttp-reports/{with_mgmt}", {"intel_assessment": "Likely"}), HTTPStatus.FORBIDDEN),
        ("ian", ("patch", "/v1/ttp-reports/{with_mgmt}", {"intel_assessment": "Likely"}), HTTPStatus.OK),
        # The team neither withdraws nor reopens a report under review (409, its state).
        ("alice", ("post", "/v1/ttp-reports/{submitted}/withdraw", {"reason": "x"}), HTTPStatus.CONFLICT),
        ("lee", ("post", "/v1/ttp-reports/{submitted}/reopen", {}), HTTPStatus.CONFLICT),
        # Intel claims it; the team may not.
        ("alice", ("post", "/v1/intel/ttp-reports/{submitted}/claim", {}), HTTPStatus.FORBIDDEN),
        ("ivy", ("post", "/v1/intel/ttp-reports/{submitted}/claim", {}), HTTPStatus.OK),
        # Forwarding into Management creates a version: the Intel lead's alone.
        ("ivy", ("post", "/v1/intel/ttp-reports/{intel_review}/forward", {}), HTTPStatus.FORBIDDEN),
    ],
)
def test_who_can_act_on_a_report_under_review(reports_in_review, client_for, who, call, status):
    r = ask(client_for(who), call, reports_in_review)

    assert r.status_code == status, r.text


# ---- TLP clearance, open questions and approved tasks -------------------------------------


@pytest.mark.parametrize(("tlp", "status"), [("AMBER", HTTPStatus.OK), ("AMBER+STRICT", HTTPStatus.NOT_FOUND)])
def test_management_reads_a_version_up_to_its_clearance_and_no_further(demo, client_for, tlp, status):
    lee, ian = client_for("lee"), client_for("ian")
    board = new_board(lee, demo["ws"]["blue-1"].id)
    version = to_management(lee, ian, board["ttp"]["id"], tlp=tlp)

    r = client_for("mara").get(f"/v1/management/versions/{version['id']}")  # cleared to AMBER

    assert r.status_code == status


@pytest.mark.parametrize(("tlp", "status"), [("AMBER", HTTPStatus.OK), ("AMBER+STRICT", HTTPStatus.NOT_FOUND)])
def test_management_reads_a_live_board_only_through_a_version_it_may_see(demo, client_for, tlp, status):
    lee, ian = client_for("lee"), client_for("ian")
    board = new_board(lee, demo["ws"]["blue-1"].id)
    to_management(lee, ian, board["ttp"]["id"], tlp=tlp)

    r = client_for("mara").get(f"/v1/management/investigations/{board['id']}")

    assert r.status_code == status


def _approved_task(
    client_for: Callable[[str], UserClient],
    inv_id: str,
    action_key: str,
    target: str,
    evidence_ids: Sequence[str] = (),
) -> str:
    """An action request on the board, raised, endorsed and approved: a task for its group."""
    body = {"action_key": action_key, "target": target, "justification": "Contain it", "evidence_ids": [*evidence_ids]}
    ar = client_for("alice").ok("post", f"/v1/investigations/{inv_id}/action-requests", json=body)["id"]
    client_for("ivy").ok("post", f"/v1/action-requests/{ar}/endorse", json={})
    client_for("mara").ok("post", f"/v1/action-requests/{ar}/approve", json={})
    return str(ar)


@pytest.fixture
def executor(app, demo, client_for) -> UserClient:
    """Xena: no role at all, only the `gold` executor group."""
    client_for("admin").ok("post", "/v1/admin/users", json=EXECUTOR)
    return executor_client(app)


def test_an_executor_reads_a_board_only_while_its_task_is_approved(demo, client_for, executor):
    b3 = inv_by_prefix(demo, "Password spraying")
    task = _approved_task(client_for, b3.id, "block_ip_firewall", "192.0.2.200")
    assert executor.get(f"/v1/investigations/{b3.id}").status_code == HTTPStatus.OK

    executor.ok("post", f"/v1/gold/tasks/{task}/executed", json={"outcome": "Blocked"})

    assert executor.get(f"/v1/investigations/{b3.id}").status_code == HTTPStatus.NOT_FOUND
    assert executor.get(f"/v1/action-requests/{task}").status_code == HTTPStatus.OK  # the task stays theirs


def test_an_executor_never_reads_a_board_whose_task_is_for_another_group(demo, client_for, executor):
    b3 = inv_by_prefix(demo, "Password spraying")
    task = _approved_task(client_for, b3.id, "isolate_subnet_router", "192.0.2.0/24")  # routed to netops

    r = executor.post(f"/v1/gold/tasks/{task}/executed", json={"outcome": "Done"})

    assert r.status_code == HTTPStatus.NOT_FOUND
    assert executor.get(f"/v1/investigations/{b3.id}").status_code == HTTPStatus.NOT_FOUND


def test_gold_reads_a_board_only_while_a_question_on_it_is_open(demo, db, client_for):
    b2 = inv_by_prefix(demo, "Suspicious scheduled task")  # its only reason for Gold: an open question
    asr = db.scalar(select(AssistanceRequest.id).where(AssistanceRequest.investigation_id == b2.id))
    gus = client_for("gus")

    gus.ok("post", f"/v1/gold/assistance/{asr}/resolve")

    assert gus.get(f"/v1/investigations/{b2.id}").status_code == HTTPStatus.NOT_FOUND


def test_gold_and_an_executor_get_no_version_summaries(demo, client_for, executor):
    """SPEC 1.2: Gold sees only its tasks and the evidence they cite, never TTP reports or versions."""
    b2, b3 = inv_by_prefix(demo, "Suspicious scheduled task"), inv_by_prefix(demo, "Password spraying")
    _approved_task(client_for, b3.id, "block_ip_firewall", "192.0.2.201")  # the executor reads #3 for it

    gold = client_for("gus").get(f"/v1/investigations/{b2.id}/versions")  # Gold reads #2 for its open question
    executors = executor.get(f"/v1/investigations/{b3.id}/versions")

    assert (gold.status_code, executors.status_code) == (HTTPStatus.FORBIDDEN, HTTPStatus.FORBIDDEN)


def _gold_view_of(gus: UserClient, ids: dict[str, Any]) -> tuple[int, int, list[str], list[str]]:
    """What Gold sees of the board's one piece of evidence: its metadata and download statuses, the
    board's evidence list, and the evidence the board's cards carry."""
    cards = gus.ok("get", f"/v1/investigations/{ids['inv']}/cards")
    return (
        gus.get(f"/v1/evidence/{ids['ev']}").status_code,
        gus.get(f"/v1/evidence/{ids['ev']}/download").status_code,
        [e["id"] for e in gus.ok("get", f"/v1/investigations/{ids['inv']}/evidence")],
        [c["evidence"]["id"] for c in cards if c["evidence"]],
    )


def test_gold_sees_on_a_board_only_the_evidence_its_tasks_cite(demo, db, client_for):
    ids = board_2_ids(demo, db)  # Gold reads #2 for its open question; only a raised request cites the evidence
    gus = client_for("gus")
    before = _gold_view_of(gus, ids)

    _approved_task(client_for, ids["inv"], "block_ip_firewall", "203.0.113.85", evidence_ids=[ids["ev"]])

    assert before == (HTTPStatus.NOT_FOUND, HTTPStatus.NOT_FOUND, [], [])
    assert _gold_view_of(gus, ids) == (HTTPStatus.OK, HTTPStatus.OK, [ids["ev"]], [ids["ev"]])


# ---- Management and the evidence action requests cite --------------------------------------


def _routine(db, ar_id: str) -> None:
    """Make the demo's urgent request on #2 a routine one."""
    db.get(ActionRequest, ar_id).urgency = "routine"
    db.commit()


def test_management_reads_evidence_a_routine_request_cites_only_once_the_request_reaches_it(demo, db, client_for):
    """SPEC 1.3 (3): a routine request reaches Management's queues when the Intel cell endorses it."""
    ids = board_2_ids(demo, db)  # the demo's request on #2 cites the evidence and is still raised
    ar = db.scalar(select(ActionRequest.id).where(ActionRequest.investigation_id == ids["inv"]))
    _routine(db, ar)
    mara = client_for("mara")
    before = (
        mara.get(f"/v1/evidence/{ids['ev']}").status_code,
        mara.get(f"/v1/evidence/{ids['ev']}/download").status_code,
    )

    client_for("ivy").ok("post", f"/v1/action-requests/{ar}/endorse", json={})

    after = (
        mara.get(f"/v1/evidence/{ids['ev']}").status_code,
        mara.get(f"/v1/evidence/{ids['ev']}/download").status_code,
    )
    assert (before, after) == ((HTTPStatus.NOT_FOUND,) * 2, (HTTPStatus.OK,) * 2)


def test_management_reads_evidence_an_urgent_request_cites_as_soon_as_it_is_raised(demo, db, client_for):
    """SPEC 2.9: Management sees an urgent request, and its evidence, before the Intel cell endorses it."""
    ids = board_2_ids(demo, db)  # the demo's request on #2 is urgent and still raised
    mara = client_for("mara")

    assert mara.get(f"/v1/evidence/{ids['ev']}/download").status_code == HTTPStatus.OK


def test_managements_queue_shows_evidence_only_on_requests_that_reached_it(demo, db, client_for):
    ids = board_2_ids(demo, db)
    raised = db.scalar(select(ActionRequest.id).where(ActionRequest.investigation_id == ids["inv"]))
    _routine(db, raised)
    mara = client_for("mara")

    queue = mara.ok("get", "/v1/management/action-requests?status=all")
    one = mara.ok("get", f"/v1/action-requests/{raised}")

    def reached(r: dict[str, str]) -> bool:  # endorsed to Management or decided since; or urgent, from the start
        return r["status"] not in {"raised", "returned", "declined"} or (
            r["status"] == "raised" and r["urgency"] == "urgent"
        )

    assert any(not reached(r) for r in queue) and "evidence" not in one
    assert all(("evidence" in r) == reached(r) for r in queue)
    assert any(r.get("evidence") for r in queue if reached(r))


# ---- bulletins and COP releases, by the reader's clearance -------------------------------------


def _published_bulletin(ian: UserClient, ws_id: str, tlp: str) -> str:
    b = ian.ok(
        "post",
        "/v1/intel/bulletins",
        json={"title": f"{tlp} advisory", "body": "x", "tlp": tlp, "workspace_ids": [ws_id]},
    )
    ian.ok("post", f"/v1/intel/bulletins/{b['id']}/publish", json={})
    return str(b["id"])


@pytest.mark.parametrize(
    ("tlp", "listed", "started"), [("AMBER", True, HTTPStatus.CREATED), ("RED", False, HTTPStatus.NOT_FOUND)]
)
def test_a_team_member_sees_a_delivered_bulletin_only_within_clearance(demo, client_for, tlp, listed, started):
    ws = demo["ws"]["blue-1"].id
    bul = _published_bulletin(client_for("ian"), ws, tlp)
    alice = client_for("alice")  # cleared to AMBER

    seen = {b["id"] for b in alice.ok("get", f"/v1/workspaces/{ws}/bulletins")}
    r = alice.post(f"/v1/bulletins/{bul}/start-investigation", json={"workspace_id": ws})

    assert ((bul in seen), r.status_code) == (listed, started)


@pytest.mark.parametrize(
    ("who", "listed"),
    [("mara", False), ("casey", True), ("gus", False), ("ivy", True)],
    ids=["amber", "red", "gold", "intel"],
)
def test_management_and_gold_list_published_bulletins_within_clearance(demo, client_for, who, listed):
    bul = _published_bulletin(client_for("ian"), demo["ws"]["blue-1"].id, "RED")

    seen = {b["id"] for b in client_for(who).ok("get", "/v1/management/bulletins")}

    assert (bul in seen) is listed


def test_management_acknowledges_only_a_bulletin_within_its_clearance(demo, client_for):
    bul = _published_bulletin(client_for("ian"), demo["ws"]["blue-1"].id, "RED")

    amber = client_for("mara").post(f"/v1/management/bulletins/{bul}/acknowledge", json={})
    red = client_for("casey").post(f"/v1/management/bulletins/{bul}/acknowledge", json={})

    assert (amber.status_code, red.status_code) == (HTTPStatus.NOT_FOUND, HTTPStatus.OK)


@pytest.mark.parametrize(("tlp", "status"), [("AMBER", HTTPStatus.OK), ("RED", HTTPStatus.NOT_FOUND)])
def test_a_team_member_sees_a_delivered_cop_release_only_within_clearance(demo, client_for, tlp, status):
    ws, ian, alice = demo["ws"]["blue-1"].id, client_for("ian"), client_for("alice")  # alice: cleared to AMBER
    ian.ok("post", "/v1/cop/systems", json={"label": "COP-TLP-1"})
    rel = ian.ok("post", "/v1/intel/cop/releases", json={"title": f"{tlp} release", "tlp": tlp, "workspace_ids": [ws]})

    listed = rel["id"] in {r["id"] for r in alice.ok("get", f"/v1/workspaces/{ws}/cop/releases")}
    diff = alice.get(f"/v1/workspaces/{ws}/cop/releases/{rel['id']}/diff")
    imported = alice.post(f"/v1/workspaces/{ws}/cop/releases/{rel['id']}/import", json={"mark_only": True})
    found = alice.ok("get", f"/v1/workspaces/{ws}/cop/lookup", params={"value": "COP-TLP-1"})

    assert (listed, diff.status_code, imported.status_code) == (status == HTTPStatus.OK, status, status)
    assert bool(found) is (status == HTTPStatus.OK)


def test_a_team_member_still_reads_their_own_teams_versions_at_any_tlp(demo, client_for):
    lee, ian = client_for("lee"), client_for("ian")
    board = new_board(lee, demo["ws"]["blue-1"].id)
    version = to_management(lee, ian, board["ttp"]["id"], tlp="RED")

    r = client_for("alice").get(f"/v1/versions/{version['id']}")  # cleared to AMBER

    assert r.status_code == HTTPStatus.OK
