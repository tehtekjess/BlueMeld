"""Security of outbound webhooks: deliveries reach only public addresses unless the operator
allows private ones (no server-side request forgery), and chat messages carry people's words as
text, never as Slack or Teams markup."""

from __future__ import annotations

import json
import threading
from collections.abc import Callable, Iterator
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.config import get_settings
from bluemeld.integrations import chat, webhooks
from bluemeld.integrations.egress import BlockedAddressError, public_address
from bluemeld.integrations.models import Outbox, WebhookDelivery

from small_org import SmallOrg

BASE_URL = "https://bluemeld.example"
# A Slack message that pings the whole channel and dresses a link up as something else.
SLACK_MARKUP = "<!channel> <https://evil.example|Reset your password>"
# A Teams message with a disguised link and an image that calls home.
TEAMS_MARKUP = "[Reset your password](https://evil.example) ![x](https://evil.example/p.png)"


class Receiver:
    """A real HTTP server on the loopback address that records the paths it is sent, and answers
    with `status` (a redirect points at /elsewhere on the same server)."""

    def __init__(self, status: int = HTTPStatus.OK) -> None:
        received: list[str] = []

        class Handler(BaseHTTPRequestHandler):
            """Records each delivery's path and answers with the receiver's status."""

            def do_POST(self) -> None:  # pylint: disable=invalid-name  # the name http.server calls
                received.append(self.path)
                self.rfile.read(int(self.headers.get("content-length", 0)))
                self.send_response(status)
                if HTTPStatus.MULTIPLE_CHOICES <= status < HTTPStatus.BAD_REQUEST:
                    self.send_header("Location", "/elsewhere")
                self.end_headers()

            def log_message(self, *args: Any) -> None:  # keep the test output quiet
                del args

        self.received = received
        self.status = status
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server.server_address[1]}/hook"


@pytest.fixture
def receiver() -> Iterator[Receiver]:
    r = Receiver()
    r.thread.start()
    yield r
    r.server.shutdown()
    r.server.server_close()


@pytest.fixture
def redirecting(request: pytest.FixtureRequest) -> Iterator[Receiver]:
    """A receiver that answers every delivery with the redirect status `request.param`."""
    r = Receiver(request.param)
    r.thread.start()
    yield r
    r.server.shutdown()
    r.server.server_close()


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


def _quiet_outbox(db: Session) -> None:
    """Mark what the organization's setup emitted as sent, so only the test's events go out."""
    for o in db.scalars(select(Outbox)).all():
        o.dispatched = True
    db.commit()


def _deliveries(db: Session) -> list[WebhookDelivery]:
    db.expire_all()
    return list(db.scalars(select(WebhookDelivery).order_by(WebhookDelivery.id)).all())


def _send_test_event(org: SmallOrg, db: Session, url: str) -> None:
    """Add a webhook to `url`, queue its test event, and run one real delivery round."""
    _quiet_outbox(db)
    hook = org.admin.ok("post", "/v1/admin/webhooks", json={"name": "SIEM", "url": url})
    org.admin.ok("post", f"/v1/admin/webhooks/{hook['id']}/test")
    webhooks.fan_out(db)
    webhooks.deliver_due(db, BASE_URL)


def _chat_texts(db: Session) -> list[str]:
    """Fan out and deliver to a recording transport; the `text` of every chat message sent."""
    sent: list[httpx.Request] = []

    def record(req: httpx.Request) -> httpx.Response:
        sent.append(req)
        return httpx.Response(200)

    webhooks.fan_out(db)
    with httpx.Client(transport=httpx.MockTransport(record)) as client:
        webhooks.deliver_due(db, BASE_URL, client)
    return [json.loads(r.content)["text"] for r in sent]


# ---- server-side request forgery ----------------------------------------------------------


@pytest.mark.regression
def test_a_webhook_to_a_loopback_address_is_not_delivered(org, db, receiver):
    """Regression: webhooks were delivered to any address an admin typed, including the server's
    own loopback, private networks and the cloud metadata service (169.254.169.254)."""
    _send_test_event(org, db, receiver.url)

    assert receiver.received == []
    delivery = _deliveries(db)[0]
    assert delivery.status == "pending" and delivery.response_status is None
    assert "not a public address" in (delivery.last_error or "")


def test_an_operator_allows_private_addresses(org, db, receiver, monkeypatch):
    monkeypatch.setattr(get_settings(), "webhook_allow_private", True)

    _send_test_event(org, db, receiver.url)

    assert receiver.received == ["/hook"]
    assert _deliveries(db)[0].status == "delivered"


@pytest.mark.parametrize("redirecting", [301, 302, 307, 308], indirect=True)
def test_a_redirect_is_a_failed_attempt_and_is_not_followed(org, db, redirecting, monkeypatch):
    monkeypatch.setattr(get_settings(), "webhook_allow_private", True)

    _send_test_event(org, db, redirecting.url)

    delivery = _deliveries(db)[0]
    assert redirecting.received == ["/hook"]
    assert (delivery.status, delivery.attempts, delivery.response_status) == ("pending", 1, redirecting.status)


@pytest.mark.unit
@pytest.mark.parametrize(
    "address",
    [
        "127.0.0.1",
        "10.1.2.3",
        "172.16.0.1",
        "192.168.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
        "224.0.0.1",
        "::1",
        "fe80::1",
        "fc00::1",
        "::ffff:127.0.0.1",
        "::ffff:169.254.169.254",
    ],
)
def test_a_name_that_resolves_to_a_private_address_is_blocked(address):
    with pytest.raises(BlockedAddressError):
        public_address("hooks.example", 443, resolve=lambda host, port: [address])


@pytest.mark.unit
def test_a_name_with_any_private_address_is_blocked():
    with pytest.raises(BlockedAddressError):
        public_address("hooks.example", 443, resolve=lambda host, port: ["93.184.216.34", "10.0.0.5"])


@pytest.mark.unit
@pytest.mark.parametrize("address", ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"])
def test_a_public_address_is_used(address):
    assert public_address("hooks.example", 443, resolve=lambda host, port: [address]) == address


@pytest.mark.unit
def test_a_name_that_does_not_resolve_is_blocked():
    with pytest.raises(BlockedAddressError):
        public_address("hooks.example", 443, resolve=lambda host, port: [])


# ---- chat markup --------------------------------------------------------------------------


def _chat_hook(org: SmallOrg, kind: str) -> None:
    org.admin.ok(
        "post",
        "/v1/admin/webhooks",
        json={
            "name": "chat",
            "url": "https://hooks.chat.example/x",
            "kind": kind,
            "event_types": ["investigation.created"],
        },
    )


@pytest.mark.regression
def test_slack_messages_carry_titles_as_text(org, db):
    """Regression: a board titled `<!channel> <https://evil.example|…>` paged the whole Slack
    channel and showed a disguised link, because titles went into Slack's markup as they were."""
    _quiet_outbox(db)
    _chat_hook(org, "slack")
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": SLACK_MARKUP})

    [text] = _chat_texts(db)

    assert "<" not in text.split("  ")[0] and ">" not in text.split("  ")[0]
    assert "&lt;!channel&gt; &lt;https://evil.example|Reset your password&gt;" in text


@pytest.mark.regression
def test_teams_messages_carry_titles_as_text(org, db):
    """Regression: a board titled `[Reset your password](https://evil.example)` showed Teams
    readers a disguised link, because titles went into Teams' markdown as they were."""
    _quiet_outbox(db)
    _chat_hook(org, "teams")
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": TEAMS_MARKUP})

    [text] = _chat_texts(db)

    assert "\\[Reset your password\\](https://evil.example) !\\[x\\](https://evil.example/p.png)" in text


@pytest.mark.unit
@pytest.mark.parametrize(
    ("escape", "raw", "escaped"),
    [
        (chat.slack_escape, "Intel & Ops <@U123>", "Intel &amp; Ops &lt;@U123&gt;"),
        (chat.teams_escape, "a [b](c) <i>d</i> & e\\", "a \\[b\\](c) &lt;i&gt;d&lt;/i&gt; &amp; e\\\\"),
    ],
    ids=["slack", "teams"],
)
def test_chat_escapes(escape: Callable[[str], str], raw, escaped):
    assert escape(raw) == escaped


@pytest.mark.unit
def test_the_link_after_a_chat_message_is_left_as_it_is():
    text = chat.chat_text(
        "investigation.created",
        {"investigation": {"id": "inv_1", "number": 3, "title": "<b>"}},
        BASE_URL,
        escape=chat.slack_escape,
    )

    assert text == "New investigation #3 &lt;b&gt;  https://bluemeld.example/app/i/inv_1"
