"""Editing and deleting events (SPEC 2.4): what deleting leaves behind, the freeze while a TTP report
that cites the event is under review, the Intel lead's management description, and containment
events that only an executed action request writes."""

from __future__ import annotations

from typing import Any

import pytest

from helpers import URGENT_BLOCK_REQUEST, new_board, to_management
from small_org import SmallOrg

FROZEN = "A TTP report under review cites this event; it is frozen until the report comes back"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _cards_about(org: SmallOrg, inv: str, event_id: str) -> list[Any]:
    cards = org.lead.ok("get", f"/v1/investigations/{inv}/cards")
    return [c for c in cards if c["meta"].get("event_id") == event_id]


def test_deleting_an_event_keeps_its_cards_marked_deleted(org):
    board = new_board(org.lead, org.ws_id)

    org.lead.ok("delete", f"/v1/events/{board['event']['id']}")

    cards = _cards_about(org, board["id"], board["event"]["id"])
    assert cards and {c["meta"].get("event_deleted") for c in cards} == {True}


def test_deleting_an_event_takes_it_off_the_reports_that_cite_it(org):
    board = new_board(org.lead, org.ws_id)

    org.lead.ok("delete", f"/v1/events/{board['event']['id']}")

    report = org.lead.ok("get", f"/v1/ttp-reports/{board['ttp']['id']}")
    assert board["event"]["id"] not in [e["id"] for e in report["events"]]


def test_deleting_an_event_is_audited(org):
    board = new_board(org.lead, org.ws_id)

    org.lead.ok("delete", f"/v1/events/{board['event']['id']}")

    audited = org.admin.ok("get", "/v1/admin/audit", params={"action": "event.deleted"})
    assert [e["target_id"] for e in audited] == [board["event"]["id"]]


def test_a_frozen_event_cannot_be_deleted(org):
    board = new_board(org.lead, org.ws_id)
    org.lead.ok("post", f"/v1/ttp-reports/{board['ttp']['id']}/submit")

    r = org.lead.delete(f"/v1/events/{board['event']['id']}")

    assert (r.status_code, r.json()["detail"]) == (409, FROZEN)


def test_the_intel_lead_edits_a_frozen_events_management_description(org):
    board = new_board(org.lead, org.ws_id)
    org.lead.ok("post", f"/v1/ttp-reports/{board['ttp']['id']}/submit")

    out = org.intel_lead.ok("patch", f"/v1/events/{board['event']['id']}", json={"description_management": "A beacon."})

    assert out["description_management"] == "A beacon."


def test_an_accepted_report_does_not_freeze_its_events(org):
    board = new_board(org.lead, org.ws_id)
    version = to_management(org.lead, org.intel_lead, board["ttp"]["id"])
    org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept")

    out = org.lead.ok("patch", f"/v1/events/{board['event']['id']}", json={"description_analyst": "Changed."})

    assert out["description_analyst"] == "Changed."


def test_a_containment_event_cannot_be_deleted(org):
    board = new_board(org.lead, org.ws_id, complete=False)
    request = org.lead.ok("post", f"/v1/investigations/{board['id']}/action-requests", json=URGENT_BLOCK_REQUEST)
    org.intel_lead.ok("post", f"/v1/action-requests/{request['id']}/endorse", json={})
    org.mgmt.ok("post", f"/v1/action-requests/{request['id']}/approve", json={})
    done = org.mgmt.ok("post", f"/v1/gold/tasks/{request['id']}/executed", json={"outcome": "Blocked."})

    r = org.lead.delete(f"/v1/events/{done['containment_event_id']}")

    assert (r.status_code, r.json()["detail"]) == (409, "Containment events are recorded from executed action requests")
