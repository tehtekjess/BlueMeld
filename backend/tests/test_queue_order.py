"""The order of the action request and Ask-Gold queues (SPEC Parts 10, 11 and 12): the Intel cell
works urgent requests first, then the oldest raised; Management sees urgent ones first, then the
newest raised; executors get urgent tasks first, then the oldest approval; Gold's questions come
oldest first.

The times are set in the database after the API made each item, so the order does not depend on
how fast the test runs."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import update

from bluemeld.actions.models import ActionRequest, AssistanceRequest

from small_org import SmallOrg

T0 = datetime(2026, 9, 20, 8, 0, tzinfo=UTC)
# Each request: its urgency, and how many hours after T0 it was raised and approved. Raised in the
# order A, B, C, D; approved in the order A, C, D, B.
REQUESTS = {
    "A": ("routine", 0, 10),
    "B": ("urgent", 1, 13),
    "C": ("routine", 2, 11),
    "D": ("urgent", 3, 12),
}


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def board(org: SmallOrg) -> str:
    board = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})
    return str(board["investigation"]["id"])


@pytest.fixture
def requests(org, db, board) -> dict[str, str]:
    """Four requests the team raised, Intel endorsed and Management approved, by name: their ids."""
    ids: dict[str, str] = {}
    for n, (name, (urgency, raised, approved)) in enumerate(REQUESTS.items(), start=1):
        body = {"action_key": "block_ip_firewall", "target": f"198.51.100.{n}", "urgency": urgency}
        ar = org.lead.ok("post", f"/v1/investigations/{board}/action-requests", json=body)
        org.intel_lead.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={})
        org.mgmt.ok("post", f"/v1/action-requests/{ar['id']}/approve", json={})
        db.execute(
            update(ActionRequest)
            .where(ActionRequest.id == ar["id"])
            .values(raised_at=T0 + timedelta(hours=raised), decided_at=T0 + timedelta(hours=approved))
        )
        db.commit()  # before the next request: SQLite lets one writer in at a time
        ids[name] = ar["id"]
    return ids


@pytest.mark.parametrize(
    ("who", "path", "order"),
    [
        ("intel_lead", "/v1/intel/action-requests?status=all", ["B", "D", "A", "C"]),
        ("mgmt", "/v1/management/action-requests?status=all", ["D", "B", "C", "A"]),
        ("mgmt", "/v1/gold/tasks?status=all", ["D", "B", "A", "C"]),
    ],
    ids=[
        "intel: urgent, then oldest raised",
        "management: urgent, then newest raised",
        "gold: urgent, then oldest approval",
    ],
)
def test_each_action_queue_lists_in_its_order(org, requests, who, path, order):
    listed = getattr(org, who).ok("get", path)

    assert [a["id"] for a in listed] == [requests[name] for name in order]


def test_golds_questions_come_oldest_first(org, db, board):
    asked = {}
    for hours, question in [(2, "Asked last"), (0, "Asked first"), (1, "Asked second")]:
        asr = org.lead.ok(
            "post",
            f"/v1/investigations/{board}/assistance-requests",
            json={"platform": "CrowdStrike", "question": question},
        )
        db.execute(
            update(AssistanceRequest)
            .where(AssistanceRequest.id == asr["id"])
            .values(created_at=T0 + timedelta(hours=hours))
        )
        db.commit()
        asked[question] = asr["id"]

    listed = org.mgmt.ok("get", "/v1/gold/assistance?status=all")

    assert [a["id"] for a in listed] == [asked["Asked first"], asked["Asked second"], asked["Asked last"]]
