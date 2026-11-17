"""Admin -> webhooks (SPEC Part 13, Integrations): creating one with its signing secret, editing,
pausing, deleting, test events (to the tested hook alone, never through the outbox), and the
recent deliveries the list shows."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.integrations import webhooks
from bluemeld.integrations.models import WebhookDelivery

from conftest import UserClient
from helpers import outbox
from small_org import PASSWORD, SmallOrg, another_org

HOOK_ROUTES = [
    ("patch", "/v1/admin/webhooks/{id}"),
    ("delete", "/v1/admin/webhooks/{id}"),
    ("post", "/v1/admin/webhooks/{id}/test"),
]
REQUIRED = "Name and an http(s) URL are required"
TEST_MESSAGE = "BlueMeld test message (version.created): this webhook works."


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _hook(org: SmallOrg, **fields: Any) -> Any:
    return org.admin.ok("post", "/v1/admin/webhooks", json={"name": "SIEM", "url": "https://hooks.example/x", **fields})


def _listed(org: SmallOrg, hook_id: str) -> Any:
    return next(h for h in org.admin.ok("get", "/v1/admin/webhooks") if h["id"] == hook_id)


def test_a_new_webhook_comes_back_with_its_signing_secret(org):
    r = org.admin.post("/v1/admin/webhooks", json={"name": "SIEM", "url": "https://hooks.example/bluemeld"})

    assert r.status_code == 201
    body = r.json()
    assert body["secret"] and body["kind"] == "generic" and body["event_types"] == []
    assert body["urgent_only"] is False and body["active"] is True and body["recent"] == []


def test_the_signing_secret_is_never_listed_again(org):
    created = _hook(org)

    listed = _listed(org, created["id"])

    assert "secret" not in listed and created["secret"] not in str(org.admin.ok("get", "/v1/admin/webhooks"))


@pytest.mark.parametrize(("kind", "stored"), [("slack", "slack"), ("teams", "teams"), ("discord", "generic")])
def test_the_kind_is_slack_teams_or_else_generic(org, kind, stored):
    assert _hook(org, kind=kind)["kind"] == stored


@pytest.mark.parametrize("url", ["http://hooks.example/x", "https://hooks.example/x"])
def test_http_and_https_urls_are_accepted(org, url):
    assert _hook(org, url=url)["url"] == url


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        ({"url": "https://hooks.example/x"}, REQUIRED),
        ({"name": "", "url": "https://hooks.example/x"}, REQUIRED),
        ({"name": "SIEM"}, REQUIRED),
        ({"name": "SIEM", "url": "ftp://hooks.example/x"}, REQUIRED),
        ({"name": "SIEM", "url": "hooks.example/x"}, REQUIRED),
        (
            {"name": "SIEM", "url": "https://hooks.example/x", "event_types": ["version.created", "x.y", "a.b"]},
            "These are not events BlueMeld sends: a.b, x.y",
        ),
    ],
    ids=["no name", "empty name", "no url", "ftp url", "url without scheme", "unknown events"],
)
def test_a_webhook_needs_a_name_an_http_url_and_known_events(org, body, detail):
    r = org.admin.post("/v1/admin/webhooks", json=body)

    assert r.status_code == 422 and r.json()["detail"] == detail
    assert org.admin.ok("get", "/v1/admin/webhooks") == []


def test_editing_changes_only_the_fields_sent(org):
    created = _hook(org, kind="slack", event_types=["version.created"])

    edited = org.admin.ok("patch", f"/v1/admin/webhooks/{created['id']}", json={"name": "Pager", "urgent_only": True})

    assert edited["name"] == "Pager" and edited["urgent_only"] is True
    assert edited["url"] == "https://hooks.example/x" and edited["kind"] == "slack"
    assert edited["event_types"] == ["version.created"] and edited["active"] is True
    assert _listed(org, created["id"]) == edited


def test_editing_is_audited_against_the_webhook(org):
    created = _hook(org)

    org.admin.ok("patch", f"/v1/admin/webhooks/{created['id']}", json={"active": False})

    entry = org.admin.ok("get", "/v1/admin/audit?action=admin.webhook.updated")[0]
    assert entry["target_type"] == "webhook" and entry["target_id"] == created["id"]


@pytest.mark.parametrize(
    "event_types", [["version.created", "x.y"], ["nope"]], ids=["one unknown among known", "only unknown"]
)
def test_editing_a_webhook_checks_its_event_types_as_creating_one_does(org, event_types):
    created = _hook(org, event_types=["version.created"])

    r = org.admin.patch(f"/v1/admin/webhooks/{created['id']}", json={"name": "Renamed", "event_types": event_types})

    unknown = ", ".join(sorted(set(event_types) - {"version.created"}))
    assert (r.status_code, r.json()["detail"]) == (422, f"These are not events BlueMeld sends: {unknown}")
    listed = _listed(org, created["id"])
    assert (listed["name"], listed["event_types"]) == ("SIEM", ["version.created"])  # nothing was saved


def test_editing_a_webhook_to_known_events_saves_them(org):
    created = _hook(org, event_types=["version.created"])

    edited = org.admin.ok("patch", f"/v1/admin/webhooks/{created['id']}", json={"event_types": ["cop.released"]})

    assert edited["event_types"] == ["cop.released"]


@pytest.mark.regression
def test_creating_a_webhook_is_audited_against_it(org):
    """Regression for KD-2: the audit row was written before the webhook had an id, so it had no target."""
    created = _hook(org)

    entry = org.admin.ok("get", "/v1/admin/audit?action=admin.webhook.created")[0]

    assert entry["target_id"] == created["id"]


def test_a_test_event_is_queued_for_the_tested_hook_alone(db, org):
    tested = _hook(org, name="Tested", event_types=["bulletin.published", "version.created"])
    other = _hook(org, name="Other", event_types=["bulletin.published"])
    everything = _hook(org, name="Everything")

    r = org.admin.post(f"/v1/admin/webhooks/{tested['id']}/test")
    webhooks.fan_out(db)

    assert r.status_code == 200 and r.json() == {"queued": True}
    assert len(_listed(org, tested["id"])["recent"]) == 1
    assert _listed(org, other["id"])["recent"] == [] and _listed(org, everything["id"])["recent"] == []


def test_a_test_event_never_enters_the_outbox_or_the_event_feed(db, org):
    created = _hook(org, event_types=["bulletin.published"])
    before = org.admin.ok("get", "/v1/events")

    org.admin.ok("post", f"/v1/admin/webhooks/{created['id']}/test")

    assert not outbox(db, "bulletin.published")
    assert org.admin.ok("get", f"/v1/events?since={before['next']}")["events"] == []


def test_a_test_event_reaches_the_hook_as_a_pending_delivery(org):
    created = _hook(org)

    org.admin.ok("post", f"/v1/admin/webhooks/{created['id']}/test")

    recent = _listed(org, created["id"])["recent"]
    assert len(recent) == 1 and recent[0]["status"] == "pending" and recent[0]["attempts"] == 0


def test_an_urgent_only_hook_receives_its_own_test_event(org):
    pager = _hook(org, urgent_only=True)

    org.admin.ok("post", f"/v1/admin/webhooks/{pager['id']}/test")

    assert len(_listed(org, pager["id"])["recent"]) == 1


def test_a_paused_hook_cannot_be_tested(org):
    paused = _hook(org)
    org.admin.ok("patch", f"/v1/admin/webhooks/{paused['id']}", json={"active": False})

    r = org.admin.post(f"/v1/admin/webhooks/{paused['id']}/test")

    assert (r.status_code, r.json()["detail"]) == (409, "This webhook is paused; resume it to send a test event")
    assert _listed(org, paused["id"])["recent"] == []


def test_testing_a_webhook_is_audited_with_the_event_it_sends(org):
    created = _hook(org, event_types=["cop.released"])

    org.admin.ok("post", f"/v1/admin/webhooks/{created['id']}/test")

    entry = org.admin.ok("get", "/v1/admin/audit?action=admin.webhook.tested")[0]
    assert (entry["target_type"], entry["target_id"], entry["detail"]) == (
        "webhook",
        created["id"],
        {"event": "cop.released"},
    )


def test_a_paused_hook_gets_no_new_deliveries(db, org):
    paused, live = _hook(org, name="Paused"), _hook(org, name="Live")
    org.admin.ok("patch", f"/v1/admin/webhooks/{paused['id']}", json={"active": False})
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})

    webhooks.fan_out(db)

    assert _listed(org, paused["id"])["recent"] == [] and len(_listed(org, live["id"])["recent"]) >= 1


def test_the_list_shows_the_ten_most_recent_deliveries_newest_first(db, org):
    created = _hook(org)
    for _ in range(11):
        org.admin.ok("post", f"/v1/admin/webhooks/{created['id']}/test")
    webhooks.fan_out(db)

    recent = _listed(org, created["id"])["recent"]

    ids = [d["id"] for d in recent]
    assert len(ids) == 10 and ids == sorted(ids, reverse=True)


def test_deleting_a_webhook_removes_it_and_is_audited(org):
    created, kept = _hook(org, name="Gone"), _hook(org, name="Kept")

    r = org.admin.delete(f"/v1/admin/webhooks/{created['id']}")

    assert r.status_code == 200 and r.json() == {"ok": True}
    assert [h["id"] for h in org.admin.ok("get", "/v1/admin/webhooks")] == [kept["id"]]
    entry = org.admin.ok("get", "/v1/admin/audit?action=admin.webhook.deleted")[0]
    assert entry["target_id"] == created["id"]


@pytest.mark.parametrize(("method", "path"), HOOK_ROUTES)
def test_a_deleted_webhook_is_not_found(org, method, path):
    created = _hook(org)
    org.admin.ok("delete", f"/v1/admin/webhooks/{created['id']}")

    r = org.admin.request(method.upper(), path.format(id=created["id"]), json={"name": "Back"})

    assert r.status_code == 404


@pytest.mark.parametrize(("method", "path"), HOOK_ROUTES)
def test_another_organizations_webhook_is_not_found(app, db, org, method, path):
    another_org(db, "third", "admin@third.test", "pw-third")
    theirs = UserClient(app, "admin@third.test", "pw-third")
    foreign = theirs.ok("post", "/v1/admin/webhooks", json={"name": "Theirs", "url": "https://hooks.example/t"})

    r = org.admin.request(method.upper(), path.format(id=foreign["id"]), json={"name": "Mine now"})

    assert r.status_code == 404
    assert [h["name"] for h in theirs.ok("get", "/v1/admin/webhooks")] == ["Theirs"]
    assert org.admin.ok("get", "/v1/admin/webhooks") == []


@pytest.mark.parametrize(
    ("method", "path"), [("get", "/v1/admin/webhooks"), ("post", "/v1/admin/webhooks")] + HOOK_ROUTES
)
@pytest.mark.parametrize("who", ["intel@other.test", "inv@other.test"], ids=["intel lead", "team lead"])
def test_only_an_admin_manages_webhooks(app, org, method, path, who):
    created = _hook(org)
    c = UserClient(app, who, PASSWORD)

    r = c.request(method.upper(), path.format(id=created["id"]), json={"name": "Mine", "url": "https://x.example"})

    assert r.status_code == 403 and r.json()["detail"] == "Only an administrator can do this"
    assert [h["name"] for h in org.admin.ok("get", "/v1/admin/webhooks")] == ["SIEM"]


# ---- delivering a test event --------------------------------------------------------------------


def _deliver(db: Session) -> list[httpx.Request]:
    """Run one delivery round against a recording transport; the requests it sent."""
    sent: list[httpx.Request] = []

    def record(req: httpx.Request) -> httpx.Response:
        sent.append(req)
        return httpx.Response(200)

    with httpx.Client(transport=httpx.MockTransport(record)) as client:
        webhooks.deliver_due(db, "https://bluemeld.example", client)
    return sent


def _delivery_states(db: Session, hook_id: str) -> list[tuple[str, int]]:
    db.expire_all()
    rows = db.scalars(select(WebhookDelivery).where(WebhookDelivery.webhook_id == hook_id)).all()
    return [(d.status, d.attempts) for d in rows]


def test_a_generic_test_event_is_marked_as_a_test_in_its_body_and_its_header(db, org):
    created = _hook(org)
    org.admin.ok("post", f"/v1/admin/webhooks/{created['id']}/test")

    sent = _deliver(db)

    body = json.loads(sent[0].content)
    assert len(sent) == 1
    assert (sent[0].headers["x-bluemeld-test"], sent[0].headers["x-bluemeld-event"]) == (
        "true",
        "investigation.created",
    )
    assert set(body) == {"id", "type", "urgent", "created_at", "data", "test"}
    assert (body["id"], body["type"], body["urgent"], body["test"]) == (None, "investigation.created", False, True)
    assert body["data"]["test"] is True and body["data"]["investigation"]["title"] == "Webhook test"
    assert _delivery_states(db, created["id"]) == [("delivered", 1)]


def test_a_real_event_carries_no_test_marks(db, org):
    _hook(org)
    webhooks.fan_out(db)  # the organization's setup events
    _deliver(db)
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})
    webhooks.fan_out(db)

    sent = _deliver(db)

    assert len(sent) == 1
    assert "x-bluemeld-test" not in sent[0].headers and "test" not in json.loads(sent[0].content)


def test_a_chat_test_event_says_the_hook_works_and_links_to_the_integrations_page(db, org):
    created = _hook(org, kind="slack", event_types=["version.created"])
    org.admin.ok("post", f"/v1/admin/webhooks/{created['id']}/test")
    webhooks.fan_out(db)

    sent = _deliver(db)

    assert [json.loads(r.content)["text"] for r in sent] == [
        f"{TEST_MESSAGE}  https://bluemeld.example/admin/integrations"
    ]


def test_a_delivery_to_a_hook_paused_after_fan_out_fails_unsent(db, org):
    created = _hook(org, event_types=["version.created"])
    org.admin.ok("post", f"/v1/admin/webhooks/{created['id']}/test")
    webhooks.fan_out(db)
    org.admin.ok("patch", f"/v1/admin/webhooks/{created['id']}", json={"active": False})

    sent = _deliver(db)

    assert not sent
    assert _delivery_states(db, created["id"]) == [("failed", 0)]
