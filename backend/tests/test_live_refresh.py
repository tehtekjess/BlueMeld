"""What a board's workspace is told when the board changes: the `ws:` message names the change
(`what`), so pages open on the workspace's other boards can skip a card post, which changes
nothing they show (DEV.md quirk 19; the load test, DEV.md "Load test")."""

from __future__ import annotations

from typing import Any

import pytest

from bluemeld import realtime

from helpers import add_connection, new_board

pytestmark = pytest.mark.regression


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, dict[str, Any]]]:
    """Every message the bus broadcasts during the test: (topic, payload)."""
    out: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(realtime.bus, "broadcast", lambda topic, payload: out.append((topic, dict(payload))))
    return out


def _workspace_messages(sent: list[tuple[str, dict[str, Any]]], ws: str) -> list[dict[str, Any]]:
    return [m for topic, m in sent if topic == f"ws:{ws}" and m["type"] == "investigation"]


def test_a_card_post_tells_the_workspace_it_was_a_card(demo, client_for, sent):
    """Regression: the workspace message said only "investigation", so every board open in the
    workspace refetched everything it shows for every card posted on any board."""
    lee, ws = client_for("lee"), demo["ws"]["blue-1"].id
    b = new_board(lee, ws, complete=False)
    sent.clear()

    lee.ok("post", f"/v1/investigations/{b['id']}/cards", json={"body": "Checked the proxy logs.", "kind": "note"})

    assert _workspace_messages(sent, ws) == [{"type": "investigation", "investigation_id": b["id"], "what": "card"}]


def test_an_event_tells_the_workspace_it_was_an_event(demo, client_for, sent):
    lee, ws = client_for("lee"), demo["ws"]["blue-1"].id
    b = new_board(lee, ws, complete=False)
    sent.clear()

    add_connection(lee, b["id"], "WKS-OPS-11", "198.51.100.99")

    assert {m["what"] for m in _workspace_messages(sent, ws)} == {"events", "card"}  # the event's own card
