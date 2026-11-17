"""The webhook events added with the product decisions (SPEC 4.18): action requests returned,
declined and denied; boards closed, reopened and merged; and a scheduled bulletin's release. Each
is written to the outbox with the change, carries the payload SPEC lists, and reaches a webhook."""

from __future__ import annotations

import json
from datetime import timedelta
from typing import Any, Final
from unittest.mock import patch

import httpx
import pytest
from sqlalchemy.orm import Session

from bluemeld import worker
from bluemeld.db import utcnow
from bluemeld.integrations import webhooks
from bluemeld.integrations.models import Outbox

from helpers import outbox
from small_org import SmallOrg

AR_FIELDS: Final = {
    "id",
    "action",
    "label",
    "target",
    "target_system_id",
    "target_observable_id",
    "urgency",
    "status",
    "executor_group",
}
INV_FIELDS: Final = {"id", "number", "title", "workspace_id", "status"}


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


def _board(org: SmallOrg, title: str = "Beacon") -> str:
    return str(
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": title})["investigation"]["id"]
    )


def _raised(org: SmallOrg, urgency: str = "routine") -> tuple[str, str]:
    """A board and an action request the team raised on it: (board id, request id)."""
    inv = _board(org)
    body = {"action_key": "block_dns", "target": "bad.example", "urgency": urgency}
    ar = org.lead.ok("post", f"/v1/investigations/{inv}/action-requests", json=body)
    return inv, str(ar["id"])


def _only(db: Session, event_type: str) -> Outbox:
    [event] = outbox(db, event_type)
    return event


class _Receiver:
    """A webhook receiver: keeps each event's type and body, and answers 200."""

    def __init__(self) -> None:
        self.bodies: list[tuple[str, dict[str, Any]]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.bodies.append((request.headers["x-bluemeld-event"], json.loads(request.content)))
        return httpx.Response(200)


def _delivered_to_a_hook(db: Session, event_type: str) -> list[dict[str, Any]]:
    """Fan out and deliver what is in the outbox to a receiver; the bodies of `event_type` it got."""
    receiver = _Receiver()
    webhooks.fan_out(db)
    with httpx.Client(transport=httpx.MockTransport(receiver)) as client:
        webhooks.deliver_due(db, "https://bluemeld.example", client)
    return [body for event, body in receiver.bodies if event == event_type]


# ---- action requests ----------------------------------------------------------------------


def test_returning_an_action_request_emits_action_request_returned(db, org):
    inv, ar = _raised(org)

    org.intel_lead.ok("post", f"/v1/action-requests/{ar}/return", json={"note": "Add the proxy log"})

    event = _only(db, "action_request.returned")
    assert event.payload["investigation"]["id"] == inv and set(event.payload["investigation"]) == INV_FIELDS
    assert set(event.payload["action_request"]) == AR_FIELDS
    assert (event.payload["action_request"]["status"], event.payload["note"]) == ("returned", "Add the proxy log")
    assert (event.workspace_id, event.urgent) == (org.ws_id, False)


def test_declining_an_action_request_emits_action_request_declined(db, org):
    _, ar = _raised(org)

    org.intel_lead.ok("post", f"/v1/action-requests/{ar}/decline", json={"note": "Not ours to block"})

    event = _only(db, "action_request.declined")
    assert (event.payload["action_request"]["status"], event.payload["note"]) == ("declined", "Not ours to block")


def test_denying_an_action_request_emits_action_request_denied(db, org):
    _, ar = _raised(org)
    org.intel_lead.ok("post", f"/v1/action-requests/{ar}/endorse", json={})

    org.mgmt.ok("post", f"/v1/action-requests/{ar}/deny", json={"note": "Too broad"})

    event = _only(db, "action_request.denied")
    assert (event.payload["action_request"]["status"], event.payload["note"]) == ("denied", "Too broad")


def test_an_urgent_requests_refusal_is_urgent(db, org):
    _, ar = _raised(org, urgency="urgent")

    org.intel_lead.ok("post", f"/v1/action-requests/{ar}/decline", json={})

    assert _only(db, "action_request.declined").urgent is True


def test_a_refused_request_reaches_a_hook_subscribed_to_it(db, org):
    org.admin.ok(
        "post",
        "/v1/admin/webhooks",
        json={"name": "SIEM", "url": "https://hooks.example/x", "event_types": ["action_request.returned"]},
    )
    _, ar = _raised(org)

    org.intel_lead.ok("post", f"/v1/action-requests/{ar}/return", json={"note": "Add the proxy log"})

    [body] = _delivered_to_a_hook(db, "action_request.returned")
    assert body["data"]["action_request"]["id"] == ar


# ---- boards -------------------------------------------------------------------------------


def test_closing_a_board_emits_investigation_closed_with_the_reason(db, org):
    inv = _board(org)

    org.lead.ok("post", f"/v1/investigations/{inv}/close", json={"reason": "Contained"})

    event = _only(db, "investigation.closed")
    assert (event.payload["investigation"]["id"], event.payload["investigation"]["status"]) == (inv, "closed")
    assert (event.payload["reason"], event.workspace_id) == ("Contained", org.ws_id)


def test_reopening_a_board_emits_investigation_reopened(db, org):
    inv = _board(org)
    org.lead.ok("post", f"/v1/investigations/{inv}/close", json={"reason": ""})

    org.lead.ok("post", f"/v1/investigations/{inv}/reopen")

    event = _only(db, "investigation.reopened")
    assert (event.payload["investigation"]["id"], event.payload["investigation"]["status"]) == (inv, "open")


def test_a_refused_close_emits_nothing(db, org):
    inv = _board(org)
    org.lead.ok("post", f"/v1/investigations/{inv}/close", json={"reason": ""})

    r = org.lead.post(f"/v1/investigations/{inv}/close", json={"reason": "again"})

    assert r.status_code == 409 and len(outbox(db, "investigation.closed")) == 1


def test_merging_a_board_emits_investigation_merged_naming_both(db, org):
    dup, survivor = _board(org, "Beacon (copy)"), _board(org, "Beacon")

    org.lead.ok("post", f"/v1/investigations/{dup}/merge", json={"into_id": survivor})

    event = _only(db, "investigation.merged")
    assert (event.payload["investigation"]["id"], event.payload["investigation"]["status"]) == (dup, "merged")
    assert (event.payload["into"]["id"], event.payload["ttp_reports_moved"]) == (survivor, 0)
    assert set(event.payload["into"]) == INV_FIELDS and event.workspace_id == org.ws_id


# ---- a scheduled bulletin -----------------------------------------------------------------


def _scheduled_bulletin(org: SmallOrg) -> tuple[str, str]:
    """A bulletin the Intel lead scheduled for tomorrow: (id, the time it is scheduled for)."""
    created = org.intel_lead.ok("post", "/v1/intel/bulletins", json={"title": "Invoice lure", "all_workspaces": True})
    when = (utcnow() + timedelta(days=1)).replace(microsecond=0)
    org.intel_lead.ok("post", f"/v1/intel/bulletins/{created['id']}/publish", json={"scheduled_for": when.isoformat()})
    return str(created["id"]), when.isoformat().replace("+00:00", "Z")


def test_scheduling_a_bulletin_emits_nothing_until_it_is_released(db, org):
    _scheduled_bulletin(org)

    assert not outbox(db, "bulletin.published")


def test_the_workers_release_of_a_scheduled_bulletin_reaches_a_hook(db, org):
    org.admin.ok(
        "post",
        "/v1/admin/webhooks",
        json={"name": "SIEM", "url": "https://hooks.example/x", "event_types": ["bulletin.published"]},
    )
    bulletin, when = _scheduled_bulletin(org)

    with patch.object(worker, "utcnow", return_value=utcnow() + timedelta(days=2)):
        worker.publish_scheduled_bulletins()

    [body] = _delivered_to_a_hook(db, "bulletin.published")
    assert body["data"]["bulletin"]["id"] == bulletin
    assert body["data"]["bulletin"]["scheduled_for"] == when


def test_a_bulletin_published_at_once_says_it_was_not_scheduled(db, org):
    created = org.intel_lead.ok("post", "/v1/intel/bulletins", json={"title": "Invoice lure", "all_workspaces": True})

    org.intel_lead.ok("post", f"/v1/intel/bulletins/{created['id']}/publish")

    assert _only(db, "bulletin.published").payload["bulletin"]["scheduled_for"] is None
