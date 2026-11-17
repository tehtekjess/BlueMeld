"""Every time the API writes, it writes one way (`serialize.iso`): ISO 8601 in UTC, ending in `Z`.

That holds for columns and for the times kept inside JSON (action request history, return
feedback, suggestion decisions, audit details, outbox events and webhook bodies, the
organization export). Rows written before this rule hold the `+00:00` form; they stay as they
are, and every reader accepts both.

Times a client sends without a zone are covered in test_props_time_windows.py."""

from __future__ import annotations

import io
import json
import re
import zipfile
from datetime import datetime, timezone
from typing import Any, Final

import pytest

from bluemeld.actions.models import ActionRequest
from bluemeld.boards.events import parse_time as parse_request_time
from bluemeld.integrations.models import Outbox, Webhook
from bluemeld.integrations.webhooks import body_for
from bluemeld.reports.keyframe_steps import parse_time as parse_snapshot_time
from bluemeld.reports.replays import in_range
from bluemeld.serialize import iso

from conftest import UserClient
from helpers import new_board, outbox, to_management
from small_org import SmallOrg

Z_TIME: Final = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")
# How rows written before the rule hold a time: Python's isoformat() of an aware UTC datetime.
STORED_WITH_OFFSET: Final = "2026-10-01T14:05:09.869441+00:00"
SAME_TIME_IN_Z: Final = "2026-10-01T14:05:09.869441Z"
A_MOMENT: Final = datetime(2026, 10, 1, 14, 5, 9, 869441, tzinfo=timezone.utc)


def _raise_action_request(c: UserClient, inv_id: str) -> Any:
    body = {"action_key": "block_ip_firewall", "target": "198.51.100.99", "justification": "C2", "urgency": "urgent"}
    return c.ok("post", f"/v1/investigations/{inv_id}/action-requests", json=body)


def _returned_feedback(c: UserClient, ttp_id: str) -> Any:
    return c.ok("get", f"/v1/ttp-reports/{ttp_id}")["returned_feedback"]


# ---- what BlueMeld writes -------------------------------------------------------------------


@pytest.mark.regression
def test_action_request_history_writes_its_times_in_z(demo, client_for):
    """Regression: each history step's `at` ended in "+00:00" while every other time ended in "Z"."""
    lee, ivy = client_for("lee"), client_for("ivy")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    ar = _raise_action_request(lee, b["id"])
    ivy.ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={})

    history = lee.ok("get", f"/v1/investigations/{b['id']}/action-requests")[0]["history"]

    assert [h["action"] for h in history] == ["raised", "endorsed"]
    assert all(Z_TIME.match(h["at"]) for h in history), history


@pytest.mark.regression
def test_a_return_by_the_intel_cell_writes_its_time_in_z(demo, client_for):
    """Regression: the return feedback's `at` ended in "+00:00"."""
    lee, ivy = client_for("lee"), client_for("ivy")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")

    ivy.ok("post", f"/v1/intel/ttp-reports/{tid}/return", json={"feedback": "Which process made the connection?"})

    assert Z_TIME.match(_returned_feedback(lee, tid)["at"])


@pytest.mark.regression
def test_a_recall_writes_its_time_in_z(demo, client_for):
    """Regression: a recall's return feedback `at` ended in "+00:00"."""
    lee, ian = client_for("lee"), client_for("ian")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    version = to_management(lee, ian, tid)

    ian.ok("post", f"/v1/intel/versions/{version['id']}/recall", json={"reason": "Wrong host."})

    assert Z_TIME.match(_returned_feedback(lee, tid)["at"])


@pytest.mark.regression
def test_a_request_for_more_information_writes_its_time_in_z(demo, client_for):
    """Regression: Management's request-update feedback `at` ended in "+00:00"."""
    lee, ian, mara = client_for("lee"), client_for("ian"), client_for("mara")
    tid = new_board(lee, demo["ws"]["blue-1"].id)["ttp"]["id"]
    version = to_management(lee, ian, tid)
    mara.ok("post", f"/v1/management/versions/{version['id']}/accept")

    mara.ok("post", f"/v1/management/versions/{version['id']}/request-update", json={"feedback": "Which host first?"})

    assert Z_TIME.match(_returned_feedback(lee, tid)["at"])


@pytest.mark.regression
def test_a_decision_on_a_suggestion_writes_its_time_in_z(demo, client_for):
    """Regression: the suggestion's `at`, set when the team or Intel decides it, ended in "+00:00"."""
    ivy, mara = client_for("ivy"), client_for("mara")
    board_id = next(i.id for title, i in demo["invs"].items() if title.startswith("Finance workstation"))
    live = mara.ok("get", f"/v1/management/investigations/{board_id}")
    report = next(r for r in live["ttp_reports"] if r["attack_id"] == "T1560.001")
    ja3 = next(o for o in live["observables"] if o["value"] == "a0e9f5d64349fb13191bc781f81f42e1")
    card = mara.ok(
        "post",
        f"/v1/management/investigations/{board_id}/comments",
        json={
            "body": "Tie this JA3 to the archive report?",
            "version_id": report["version_id"],
            "suggestion": {"type": "tie_observable", "observable_id": ja3["id"]},
        },
    )

    decided = ivy.ok("post", f"/v1/cards/{card['id']}/suggestion", json={"action": "decline", "note": "Unrelated."})

    assert Z_TIME.match(decided["meta"]["suggestion"]["at"])


@pytest.mark.regression
def test_a_scheduled_bulletin_records_its_time_in_utc_z(app, db):
    """Regression: the `bulletin.scheduled` audit entry kept the time as sent, ending in "+00:00"
    (or in the sender's own offset)."""
    org = SmallOrg(app, db)
    b = org.intel_lead.ok("post", "/v1/intel/bulletins", json={"title": "Invoice lure", "all_workspaces": True})

    out = org.intel_lead.ok(
        "post", f"/v1/intel/bulletins/{b['id']}/publish", json={"scheduled_for": "2030-01-01T12:00:00+02:00"}
    )

    entry = org.admin.ok("get", "/v1/admin/audit?action=bulletin.scheduled")[0]
    assert out["scheduled_for"] == entry["detail"]["at"] == "2030-01-01T10:00:00Z"


@pytest.mark.regression
def test_outbox_events_write_their_time_in_z(demo, db, client_for):
    """Regression: every outbox event's `occurred_at`, which webhooks and the feed carry, ended in "+00:00"."""
    lee = client_for("lee")

    new_board(lee, demo["ws"]["blue-1"].id, complete=False)

    times = [ob.payload["occurred_at"] for ob in outbox(db)]
    assert times and all(Z_TIME.match(t) for t in times), times


@pytest.mark.regression
def test_a_webhook_body_writes_its_time_in_z():
    """Regression: the JSON webhook body's `created_at` ended in "+00:00"."""
    hook = Webhook(kind="generic", url="https://hooks.example/bluemeld", secret="s", event_types=[])
    ob = Outbox(id=7, org_id="org_1", event_type="investigation.created", urgent=False, payload={}, created_at=A_MOMENT)

    body = json.loads(body_for(hook, ob, "https://bluemeld.example"))

    assert body["created_at"] == SAME_TIME_IN_Z


@pytest.mark.regression
def test_the_organization_export_writes_times_in_z(demo, client_for):
    """Regression: the export wrote times with str(), as "2026-10-01 14:05:09.869441+00:00"."""
    r = client_for("admin").get(f"/v1/organizations/{demo['org'].id}/export")

    with zipfile.ZipFile(io.BytesIO(r.content)) as z:
        boards = json.loads(z.read("tables/investigations.json"))

    assert boards and all(Z_TIME.match(b["opened_at"]) for b in boards)


# ---- times clients send ---------------------------------------------------------------------


@pytest.mark.regression
def test_an_event_time_sent_with_an_offset_comes_back_in_utc(demo, client_for):
    """Regression: the response repeated the sender's offset ("+02:00"); only a later read said "Z"."""
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)

    ev = lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/events",
        json={"occurred_at": "2026-09-20T12:00:00+02:00", "kind": "other", "description_analyst": "Seen"},
    )

    assert ev["occurred_at"] == "2026-09-20T10:00:00Z"


# ---- what older rows hold -------------------------------------------------------------------


def test_a_history_step_stored_with_an_offset_is_served_as_stored(demo, db, client_for):
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    ar = db.get(ActionRequest, _raise_action_request(lee, b["id"])["id"])
    assert ar is not None
    ar.history = [{**ar.history[0], "at": STORED_WITH_OFFSET}]
    db.commit()

    history = lee.ok("get", f"/v1/investigations/{b['id']}/action-requests")[0]["history"]

    assert history[0]["at"] == STORED_WITH_OFFSET


@pytest.mark.unit
@pytest.mark.parametrize("stored", [STORED_WITH_OFFSET, SAME_TIME_IN_Z], ids=["offset", "z"])
@pytest.mark.parametrize("read", [parse_request_time, parse_snapshot_time], ids=["request time", "snapshot time"])
def test_readers_take_a_stored_time_in_either_form(read, stored):
    assert read(stored) == A_MOMENT


@pytest.mark.unit
@pytest.mark.parametrize("stored", [STORED_WITH_OFFSET, SAME_TIME_IN_Z], ids=["offset", "z"])
def test_a_replay_range_takes_a_stored_time_in_either_form(stored):
    item = {"id": "evt_1", "occurred_at": stored}

    assert in_range([item], A_MOMENT, A_MOMENT) == [item]


@pytest.mark.unit
@pytest.mark.parametrize(
    "dt, written",
    [
        (A_MOMENT, SAME_TIME_IN_Z),
        (datetime.fromisoformat("2026-10-01T16:05:09.869441+02:00"), SAME_TIME_IN_Z),
        (datetime(2026, 10, 1, 14, 5, 9, 869441), SAME_TIME_IN_Z),
        (None, None),
    ],
    ids=["utc", "another zone", "no zone", "none"],
)
def test_iso_writes_every_time_in_utc_z(dt, written):
    assert iso(dt) == written
