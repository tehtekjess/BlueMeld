"""Outbound webhooks and the pull feed."""

from __future__ import annotations

import json
from datetime import timedelta
from typing import Any

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.core.security import hmac_sha256
from bluemeld.db import utcnow
from bluemeld.integrations import webhooks
from bluemeld.integrations.chat import CHAT_TEMPLATES, chat_text
from bluemeld.integrations.models import WEBHOOK_EVENTS, Outbox, WebhookDelivery

from conftest import UserClient
from helpers import new_board, outbox, to_management


class Sink:
    """A webhook receiver that records every request and answers with `status`."""

    def __init__(self, status: int = 200) -> None:
        self.status = status
        self.requests: list[httpx.Request] = []

    def client(self) -> httpx.Client:
        def handler(req: httpx.Request) -> httpx.Response:
            self.requests.append(req)
            return httpx.Response(self.status)

        return httpx.Client(transport=httpx.MockTransport(handler))


def _pump(db: Session, sink: Sink) -> int:
    webhooks.fan_out(db)
    with sink.client() as c:
        return webhooks.deliver_due(db, "https://bluemeld.example", c)


def _mark_outbox_dispatched(db: Session) -> None:
    """Everything so far is already in the outbox; mark it dispatched so only new events go out."""
    for o in db.scalars(select(Outbox)).all():
        o.dispatched = True
    db.commit()


def test_signed_delivery_and_urgent_only(demo, db, client_for):
    admin, lee = client_for("admin"), client_for("lee")
    _mark_outbox_dispatched(db)
    generic = admin.ok(
        "post",
        "/v1/admin/webhooks",
        json={
            "name": "siem",
            "url": "https://hooks.example/bluemeld",
            "event_types": ["action_request.raised", "investigation.created"],
        },
    )
    pager = admin.ok(
        "post",
        "/v1/admin/webhooks",
        json={"name": "pager", "url": "https://hooks.slack.example/T/B/X", "kind": "slack", "urgent_only": True},
    )
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/action-requests",
        json={"action_key": "block_ip_firewall", "target": "198.51.100.99", "urgency": "urgent"},
    )
    lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/action-requests",
        json={"action_key": "block_dns", "target": "bad.example", "urgency": "routine"},
    )
    sink = Sink()
    n = _pump(db, sink)
    by_url: dict[str, list[httpx.Request]] = {}
    for r in sink.requests:
        by_url.setdefault(str(r.url), []).append(r)
    siem = by_url["https://hooks.example/bluemeld"]
    assert sorted(json.loads(r.content)["type"] for r in siem) == [
        "action_request.raised",
        "action_request.raised",
        "investigation.created",
    ]
    for r in siem:
        ts = r.headers["x-bluemeld-timestamp"]
        assert r.headers["x-bluemeld-signature"] == "sha256=" + hmac_sha256(
            generic["secret"], ts.encode() + b"." + r.content
        )
    slack = by_url["https://hooks.slack.example/T/B/X"]
    assert len(slack) == 1  # only the urgent request pages
    assert json.loads(slack[0].content)["text"].startswith("URGENT: Action request raised")
    assert n == 4
    assert pager["urgent_only"] is True


def test_failures_retry_with_backoff_then_fail(demo, db, client_for):
    _mark_outbox_dispatched(db)
    client_for("admin").ok(
        "post",
        "/v1/admin/webhooks",
        json={"name": "down", "url": "https://down.example/x", "event_types": ["investigation.created"]},
    )
    new_board(client_for("lee"), demo["ws"]["blue-1"].id, complete=False)
    sink = Sink(status=503)
    _pump(db, sink)
    db.expire_all()
    d = db.scalars(select(WebhookDelivery)).one()
    assert d.status == "pending" and d.attempts == 1 and d.next_attempt_at > utcnow() + timedelta(seconds=5)
    assert _pump(db, sink) == 0  # not due yet
    for _ in range(webhooks.MAX_ATTEMPTS):
        db.expire_all()
        d = db.get(WebhookDelivery, d.id)
        if d.status != "pending":
            break
        d.next_attempt_at = utcnow()
        db.commit()
        _pump(db, sink)
    db.expire_all()
    d = db.get(WebhookDelivery, d.id)
    assert d.status == "failed" and d.attempts == webhooks.MAX_ATTEMPTS and d.response_status == 503


def test_pull_feed_with_cursor(app, demo, db, client_for):
    admin = client_for("admin")
    cl = admin.ok("post", "/v1/admin/api-clients", json={"name": "poller", "scopes": ["feed:read"]})
    anon = UserClient(app)
    tok = anon.http.post(
        "/v1/oauth/token",
        data={"grant_type": "client_credentials", "client_id": cl["client_id"], "client_secret": cl["client_secret"]},
    ).json()["access_token"]
    h = {"Authorization": f"Bearer {tok}"}
    first = anon.http.get("/v1/events?since=0&limit=5", headers=h).json()
    assert len(first["events"]) == 5 and first["next"] == first["events"][-1]["cursor"]
    second = anon.http.get(f"/v1/events?since={first['next']}&limit=5", headers=h).json()
    assert second["events"][0]["cursor"] > first["next"]
    assert client_for("lee").get("/v1/events").status_code == 403
    bad = anon.http.post(
        "/v1/oauth/token",
        data={"grant_type": "client_credentials", "client_id": cl["client_id"], "client_secret": "wrong"},
    )
    assert bad.status_code == 401


# Payloads shaped like the ones outbox.emit() writes for each event (SPEC 4.18).
_TTP = {
    "id": "ttp_1",
    "key": "BLUE1-T3",
    "number": 3,
    "attack_id": "T1071.001",
    "title": "Web Protocols on WKS-OPS-11",
    "workspace_id": "ws_1",
    "investigation_id": "inv_1",
    "status": "intel_review",
}
_INV = {"id": "inv_1", "number": 7, "title": "Beacon from WKS-OPS-11", "workspace_id": "ws_1", "status": "open"}
_AR = {
    "id": "ar_1",
    "action": "block_dns",
    "label": "Block a domain at DNS",
    "target": "bad.example",
    "target_system_id": None,
    "target_observable_id": None,
    "urgency": "routine",
    "status": "raised",
    "executor_group": "netops",
}
_VER = {"id": "ver_1", "number": 2, "tlp": "AMBER"}
SAMPLE_PAYLOADS: dict[str, dict[str, Any]] = {
    "investigation.created": {"investigation": _INV, "origin": "manual"},
    "investigation.closed": {"investigation": {**_INV, "status": "closed"}, "reason": "Contained"},
    "investigation.reopened": {"investigation": _INV},
    "investigation.merged": {
        "investigation": {**_INV, "status": "merged"},
        "into": {"id": "inv_2", "number": 5, "title": "Beacons", "workspace_id": "ws_1", "status": "open"},
        "ttp_reports_moved": 1,
    },
    "ttp_report.created": {
        "ttp_report": {k: _TTP[k] for k in ("id", "number", "attack_id", "workspace_id", "investigation_id")}
    },
    "ttp_report.submitted": {"ttp_report": _TTP, "waived_gaps": 1},
    "ttp_report.stage_changed": {
        "ttp_report": _TTP,
        "stage": {"key": "judging", "label": "Judging", "kind": "external"},
        "review_id": "rev_1",
    },
    "ttp_report.returned": {"ttp_report": _TTP, "stage": {"key": "intel", "label": "Fusion cell"}, "questions": 2},
    "ttp_report.withdrawn": {"ttp_report": _TTP, "reason": "Duplicate of BLUE1-T2"},
    "ttp_report.reattributed": {
        "ttp_report": _TTP,
        "from": {"id": "ta_1", "name": "INVOICE SPIDER"},
        "to": {"id": "ta_2", "name": "VPN SPRAYER"},
        "attribution_confidence": "medium",
        "version": {"id": "ver_3", "number": 3, "state": "pending"},
    },
    "version.created": {"ttp_report": _TTP, "version": _VER},
    "version.accepted": {"ttp_report": _TTP, "version": _VER},
    "version.returned": {"ttp_report": _TTP, "version": {"id": "ver_1", "number": 2}},
    "version.recalled": {"ttp_report": _TTP, "version": {"id": "ver_1", "number": 2}, "reason": "Wrong host"},
    "bulletin.published": {
        "bulletin": {"id": "bul_1", "title": "Invoice lure", "tlp": "AMBER", "workspaces": 2, "scheduled_for": None}
    },
    "actor_brief.published": {
        "threat_actor": {"id": "ta_1", "name": "INVOICE SPIDER"},
        "brief_version": {"id": "abv_1", "number": 2, "tlp": "AMBER", "reports": 3},
    },
    "cop.released": {
        "release": {"id": "rel_1", "number": 4, "layers": ["systems"], "workspaces": 2, "management_only": False}
    },
    "action_request.raised": {"investigation": _INV, "action_request": _AR},
    "action_request.endorsed": {"investigation": _INV, "action_request": {**_AR, "status": "endorsed"}},
    "action_request.approved": {
        "investigation": _INV,
        "action_request": {**_AR, "status": "approved"},
        "approved_scope": None,
    },
    "action_request.executed": {
        "investigation": _INV,
        "action_request": {**_AR, "status": "executed"},
        "success": True,
    },
    "action_request.returned": {
        "investigation": _INV,
        "action_request": {**_AR, "status": "returned"},
        "note": "Add the proxy log",
    },
    "action_request.declined": {"investigation": _INV, "action_request": {**_AR, "status": "declined"}, "note": ""},
    "action_request.denied": {
        "investigation": _INV,
        "action_request": {**_AR, "status": "denied"},
        "note": "Too broad",
    },
    "assistance_request.opened": {"investigation": _INV, "assistance_request": {"id": "asr_1", "platform": "splunk"}},
}


def test_every_webhook_event_has_a_chat_template():
    """Slack and Teams get a sentence and a deep link for every event, worded with the labels
    (regression: ttp_report.* and version.* messages were bare)."""
    assert set(CHAT_TEMPLATES) == set(WEBHOOK_EVENTS)
    assert set(SAMPLE_PAYLOADS) == set(WEBHOOK_EVENTS), "add a sample payload for the new event"
    labels = {
        "management": "Exercise control",
        "intel_cell": "Fusion cell",
        "gold": "Gold cell",
        "bulletin": "Advisory",
        "workspace": "Blue team",
        "workspaces": "Blue teams",
    }
    texts = {}
    for event in WEBHOOK_EVENTS:
        text = chat_text(event, SAMPLE_PAYLOADS[event], "https://bluemeld.example/", labels)
        sentence, _, link = text.partition("  https://bluemeld.example")
        assert sentence and event not in sentence and "None" not in text and "{" not in text, (event, text)
        assert link.startswith("/") and len(link) > 1 and "None" not in link, (event, text)
        texts[event] = (sentence, link)
    for event in WEBHOOK_EVENTS:
        if event.startswith(("ttp_report.", "version.")):
            assert "BLUE1-T3" in texts[event][0] or event == "ttp_report.created", texts[event]
    assert texts["ttp_report.submitted"] == (
        'TTP report BLUE1-T3 "Web Protocols on WKS-OPS-11" (T1071.001) was submitted for review with 1 waived gap',
        "/intel/t/ttp_1",
    )
    assert texts["ttp_report.returned"][1] == "/app/i/inv_1?ttp=ttp_1"
    assert texts["version.created"] == (
        'v2 of BLUE1-T3 "Web Protocols on WKS-OPS-11" (T1071.001) is ready for Exercise control (TLP:AMBER)',
        "/management/v/ver_1",
    )
    assert texts["version.recalled"][0].startswith("The Fusion cell recalled v2")
    assert (
        "Fusion cell" in texts["action_request.endorsed"][0]
        and "Exercise control" in texts["action_request.endorsed"][0]
    )
    assert texts["assistance_request.opened"] == (
        "New question for the Gold cell on #7 Beacon from WKS-OPS-11",
        "/gold/assistance/asr_1",
    )
    assert texts["bulletin.published"][0].startswith("Advisory published: Invoice lure")
    assert texts["cop.released"][0] == "Common operating picture release 4 published to 2 blue teams"
    assert texts["investigation.closed"][0] == "Investigation #7 Beacon from WKS-OPS-11 was closed: Contained"
    assert texts["investigation.merged"][0] == "Investigation #7 Beacon from WKS-OPS-11 was merged into #5 Beacons"
    assert texts["action_request.returned"][0] == (
        "The Fusion cell returned an action request for more evidence: Block a domain at DNS on bad.example "
        "(#7 Beacon from WKS-OPS-11): Add the proxy log"
    )
    assert texts["action_request.declined"][0].endswith("(#7 Beacon from WKS-OPS-11)")
    assert texts["action_request.denied"][0].startswith("Exercise control denied an action request: ")
    # the old investigation.* review events no longer exist
    assert not {"investigation.submitted", "investigation.returned", "investigation.stage_changed"} & set(
        CHAT_TEMPLATES
    )


def test_slack_messages_for_reports_and_versions(demo, db, client_for):
    _mark_outbox_dispatched(db)
    admin, lee, ian = client_for("admin"), client_for("lee"), client_for("ian")
    admin.ok(
        "post",
        "/v1/admin/webhooks",
        json={
            "name": "chat",
            "url": "https://hooks.slack.example/T/B/Y",
            "kind": "slack",
            "event_types": ["ttp_report.submitted", "ttp_report.stage_changed", "version.created", "version.recalled"],
        },
    )
    b = new_board(lee, demo["ws"]["blue-1"].id)
    ver = to_management(lee, ian, b["ttp"]["id"])
    ian.ok("post", f"/v1/intel/versions/{ver['id']}/recall", json={"reason": "Wrong host"})
    sink = Sink()
    _pump(db, sink)
    texts = [json.loads(r.content)["text"] for r in sink.requests]
    ttp = b["ttp"]["id"]
    assert any(
        t.startswith("TTP report BLUE1-T")
        and "was submitted for review" in t
        and t.endswith(f"https://bluemeld.example/intel/t/{ttp}")
        for t in texts
    ), texts
    assert any("is now with Fusion cell" in t for t in texts), texts  # the demo's intel_cell label
    assert any(
        t.startswith(f"v{ver['number']} of BLUE1-T")
        and "is ready for Management" in t
        and t.endswith(f"https://bluemeld.example/management/v/{ver['id']}")
        for t in texts
    ), texts
    assert any(t.startswith(f"The Fusion cell recalled v{ver['number']}") and ": Wrong host" in t for t in texts), texts
    assert not any(t.split("  ")[0] in {"ttp_report.submitted", "version.created", "version.recalled"} for t in texts)


# ---- the generic body, retries and chat links (SPEC 4.18) ---------------------------------------

BASE_URL = "https://bluemeld.example"
# Where each event's chat message links, for the sample payloads above.
CHAT_LINKS = {
    "investigation.created": "/app/i/inv_1",
    "investigation.closed": "/app/i/inv_1",
    "investigation.reopened": "/app/i/inv_1",
    "investigation.merged": "/app/i/inv_2",
    "action_request.executed": "/app/i/inv_1",
    "action_request.returned": "/app/i/inv_1",
    "action_request.declined": "/app/i/inv_1",
    "action_request.denied": "/app/i/inv_1",
    "ttp_report.created": "/app/i/inv_1?ttp=ttp_1",
    "ttp_report.returned": "/app/i/inv_1?ttp=ttp_1",
    "ttp_report.withdrawn": "/app/i/inv_1?ttp=ttp_1",
    "ttp_report.submitted": "/intel/t/ttp_1",
    "ttp_report.stage_changed": "/intel/t/ttp_1",
    "ttp_report.reattributed": "/intel/t/ttp_1",
    "version.returned": "/intel/t/ttp_1",
    "version.created": "/management/v/ver_1",
    "version.accepted": "/management/v/ver_1",
    "version.recalled": "/management/v/ver_1",
    "bulletin.published": "/intel/bulletins/bul_1",
    "actor_brief.published": "/management/briefs/abv_1",
    "cop.released": "/intel/cop?tab=releases",
    "action_request.raised": "/intel/actions",
    "action_request.endorsed": "/management/actions",
    "action_request.approved": "/gold/tasks",
    "assistance_request.opened": "/gold/assistance/asr_1",
}
TTP_REPORT_FIELDS = {"id", "key", "number", "attack_id", "title", "workspace_id", "investigation_id", "status"}


def _one_delivery(db: Session) -> WebhookDelivery:
    db.expire_all()
    return db.scalars(select(WebhookDelivery)).one()


def test_a_generic_delivery_carries_the_outbox_event_and_names_itself_in_its_headers(demo, db, client_for):
    _mark_outbox_dispatched(db)
    client_for("admin").ok(
        "post",
        "/v1/admin/webhooks",
        json={"name": "siem", "url": "https://hooks.example/x", "event_types": ["investigation.created"]},
    )
    client_for("lee").ok("post", f"/v1/workspaces/{demo['ws']['blue-1'].id}/investigations", json={"title": "Odd"})
    sink = Sink()

    _pump(db, sink)

    request = sink.requests[-1]
    body = json.loads(request.content)
    event = outbox(db, "investigation.created")[-1]
    delivery = _one_delivery(db)
    assert len(sink.requests) == 1 and set(body) == {"id", "type", "urgent", "created_at", "data"}
    assert (body["id"], body["type"], body["urgent"], body["data"]) == (
        event.id,
        "investigation.created",
        False,
        event.payload,
    )
    assert (request.headers["x-bluemeld-event"], request.headers["x-bluemeld-delivery"]) == (
        "investigation.created",
        str(delivery.id),
    )
    assert (delivery.status, delivery.response_status) == ("delivered", 200)


@pytest.mark.parametrize(("tried", "wait"), [(0, 10), (1, 20), (2, 40)])
def test_a_failed_delivery_waits_twice_as_long_after_each_attempt(demo, db, client_for, tried, wait):
    _mark_outbox_dispatched(db)
    client_for("admin").ok(
        "post",
        "/v1/admin/webhooks",
        json={"name": "down", "url": "https://down.example/x", "event_types": ["investigation.created"]},
    )
    client_for("lee").ok("post", f"/v1/workspaces/{demo['ws']['blue-1'].id}/investigations", json={"title": "Odd"})
    webhooks.fan_out(db)
    _one_delivery(db).attempts = tried
    db.commit()
    before = utcnow()

    with Sink(status=503).client() as client:
        webhooks.deliver_due(db, BASE_URL, client)

    assert round((_one_delivery(db).next_attempt_at - before).total_seconds()) == wait


@pytest.mark.unit
@pytest.mark.parametrize(("event", "link"), sorted(CHAT_LINKS.items()))
def test_each_chat_message_links_where_spec_says(event, link):
    text = chat_text(event, SAMPLE_PAYLOADS[event], BASE_URL)

    assert text.endswith(f"  {BASE_URL}{link}")


@pytest.mark.unit
@pytest.mark.parametrize("event", ["action_request.endorsed", "action_request.approved"])
def test_an_urgent_request_pages_as_urgent_when_endorsed_and_approved(event):
    text = chat_text(event, {**SAMPLE_PAYLOADS[event], "urgent": True}, BASE_URL)

    assert text.startswith("URGENT: ")


def test_report_and_version_payloads_carry_what_spec_4_18_lists(demo, db, client_for):
    lee, ian, mara = client_for("lee"), client_for("ian"), client_for("mara")
    board = new_board(lee, demo["ws"]["blue-1"].id)
    version = to_management(lee, ian, board["ttp"]["id"])
    mara.ok("post", f"/v1/management/versions/{version['id']}/return", json={"feedback": "Say which host."})

    lee.ok("post", f"/v1/ttp-reports/{board['ttp']['id']}/withdraw", json={"reason": "Duplicate"})

    last = {o.event_type: o for o in db.scalars(select(Outbox).order_by(Outbox.id)).all()}
    created = {"id", "number", "attack_id", "workspace_id", "investigation_id"}
    assert set(last["ttp_report.created"].payload["ttp_report"]) == created
    assert set(last["ttp_report.submitted"].payload["ttp_report"]) == TTP_REPORT_FIELDS
    assert last["ttp_report.submitted"].payload["waived_gaps"] == 0
    assert set(last["ttp_report.stage_changed"].payload["stage"]) == {"key", "label", "kind"}
    assert set(last["ttp_report.returned"].payload["stage"]) == {"key", "label"}
    assert set(last["version.created"].payload["version"]) == {"id", "number", "tlp"}
    assert set(last["version.returned"].payload["version"]) == {"id", "number"}
    assert last["ttp_report.withdrawn"].payload["reason"] == "Duplicate"
    assert last["ttp_report.withdrawn"].workspace_id == demo["ws"]["blue-1"].id
