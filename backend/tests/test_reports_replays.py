"""Draft replays of live events (SPEC, Replays): one board, a campaign (a board and everything
linked to it same_campaign), or a workspace over a date range; their evidence captions; who may
see each; and the short-lived cache of draft documents."""

from __future__ import annotations

import io
from typing import Any

import pytest

from bluemeld.reports import replays

from conftest import UserClient
from small_org import SmallOrg, connection


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _board(c: UserClient, ws_id: str, title: str) -> str:
    return str(c.ok("post", f"/v1/workspaces/{ws_id}/investigations", json={"title": title})["investigation"]["id"])


def _event(c: UserClient, inv_id: str, at: str | None, host: str = "WKS-OPS-11", **extra: Any) -> str:
    return str(connection(c, inv_id, at, host, **extra)["id"])


def _upload(c: UserClient, inv_id: str, filename: str) -> Any:
    """Upload a file as evidence without a caption; returns the evidence (JSON)."""
    r = c.post(f"/v1/investigations/{inv_id}/evidence", files={"file": (filename, io.BytesIO(b"x"), "text/plain")})
    assert r.status_code == 201, r.text
    return r.json()["evidence"]


def _event_ids(doc: Any) -> set[str]:
    return {e for step in doc["steps"] for e in step["events"]}


def _link(c: UserClient, inv_id: str, to_id: str, relation: str = "same_campaign") -> None:
    c.ok("post", f"/v1/investigations/{inv_id}/links", json={"to_id": to_id, "relation": relation})


def _replay(c: UserClient, **params: str) -> Any:
    return c.get("/v1/replay", params=params)


# ---- one board's draft replay -------------------------------------------------------------


def test_a_boards_draft_replay_shows_its_events_as_a_draft(org):
    inv = _board(org.lead, org.ws_id, "Beacon")
    ev = _event(org.lead, inv, "2026-09-24T10:00:00Z")

    doc = org.lead.ok("get", f"/v1/investigations/{inv}/replay")

    assert doc["draft"] is True and doc["scope"] == {"kind": "investigation", "id": inv}
    assert _event_ids(doc) == {ev}


def test_an_unchanged_board_replays_the_same_cached_document(org):
    inv = _board(org.lead, org.ws_id, "Beacon")
    _event(org.lead, inv, "2026-09-24T10:00:00Z")
    first = org.lead.ok("get", f"/v1/investigations/{inv}/replay")

    again = org.lead.ok("get", f"/v1/investigations/{inv}/replay")

    assert again == first  # generated_at included: the document was not built again


def test_a_new_event_shows_in_the_next_draft_replay(org):
    inv = _board(org.lead, org.ws_id, "Beacon")
    first = _event(org.lead, inv, "2026-09-24T10:00:00Z")
    org.lead.ok("get", f"/v1/investigations/{inv}/replay")

    second = _event(org.lead, inv, "2026-09-24T11:00:00Z", host="WKS-OPS-12")

    assert _event_ids(org.lead.ok("get", f"/v1/investigations/{inv}/replay")) == {first, second}


def test_intel_reads_a_boards_draft_replay(org):
    inv = _board(org.lead, org.ws_id, "Beacon")
    ev = _event(org.lead, inv, "2026-09-24T10:00:00Z")

    doc = org.intel_lead.ok("get", f"/v1/investigations/{inv}/replay")

    assert _event_ids(doc) == {ev}


def test_management_does_not_find_a_boards_draft_replay(org):
    inv = _board(org.lead, org.ws_id, "Beacon")

    r = org.mgmt.get(f"/v1/investigations/{inv}/replay")

    assert r.status_code == 404 and r.json()["detail"] == "The investigation was not found"


def test_another_team_does_not_find_a_boards_draft_replay(org):
    inv = _board(org.lead, org.ws_id, "Beacon")
    ws2 = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])

    assert lead2.get(f"/v1/investigations/{inv}/replay").status_code == 404


def _two_minutes_apart(org: SmallOrg) -> str:
    """A board with two connections two minutes apart."""
    inv = _board(org.lead, org.ws_id, "Beacons")
    _event(org.lead, inv, "2026-09-24T10:00:00Z")
    _event(org.lead, inv, "2026-09-24T10:02:00Z")
    return inv


def test_the_organizations_step_window_joins_events_in_a_scoped_replay(org):
    inv = _two_minutes_apart(org)
    org.admin.ok("put", "/v1/admin/organization", json={"settings": {"replay_cluster_window_s": 600}})

    doc = org.lead.ok("get", "/v1/replay", params={"scope": "investigation", "investigation_id": inv})

    assert (doc["cluster_window_s"], len(doc["steps"])) == (600, 1)


def test_without_a_window_a_small_replay_keeps_each_time_its_own_step(org):
    inv = _two_minutes_apart(org)

    doc = org.lead.ok("get", f"/v1/investigations/{inv}/replay")

    assert (doc["cluster_window_s"], len(doc["steps"])) == (0, 2)


def test_a_replay_card_carries_live_evidence_with_its_caption(org):
    inv = _board(org.lead, org.ws_id, "Beacon")
    card = org.lead.ok(
        "post", f"/v1/investigations/{inv}/cards", json={"body": "proxy src=WKS-OPS-11 dst=198.51.100.99"}
    )
    shown = org.lead.ok("post", f"/v1/cards/{card['id']}/promote-evidence", json={"caption": "proxy log"})
    named = _upload(org.lead, inv, "edr-export.txt")
    gone = _upload(org.lead, inv, "duplicate.txt")
    org.lead.ok("post", f"/v1/evidence/{gone['id']}/tombstone", json={"reason": "Duplicate upload"})
    _event(org.lead, inv, "2026-09-24T10:00:00Z", evidence_ids=[shown["id"], named["id"], gone["id"]])

    doc = org.lead.ok("get", "/v1/replay", params={"scope": "investigation", "investigation_id": inv})

    thumbs = {t["id"]: t["caption"] for s in doc["steps"] for t in s["card"]["evidence_thumbs"]}
    assert thumbs == {shown["id"]: "proxy log", named["id"]: "edr-export.txt"}


# ---- campaigns ----------------------------------------------------------------------------


def test_a_campaign_replay_follows_same_campaign_links_both_ways_and_transitively(org):
    a, b, c, d = (_board(org.lead, org.ws_id, t) for t in ("A", "B", "C", "D"))
    events = {x: _event(org.lead, x, "2026-09-24T10:00:00Z", host=f"WKS-{i}") for i, x in enumerate((a, b, c, d))}
    _link(org.lead, a, b)
    _link(org.lead, c, b)
    _link(org.lead, a, d, relation="related")

    doc = _replay(org.lead, scope="campaign", investigation_id=c).json()

    assert _event_ids(doc) == {events[a], events[b], events[c]}
    assert doc["scope"] == {"kind": "campaign", "id": c}


def test_a_campaign_replay_stays_in_the_root_boards_workspace(org):
    ws2 = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])
    mine, theirs = _board(org.lead, org.ws_id, "Ours"), _board(lead2, ws2, "Theirs")
    ours = _event(org.lead, mine, "2026-09-24T10:00:00Z")
    _event(lead2, theirs, "2026-09-24T10:00:00Z")
    _link(org.intel_lead, mine, theirs)

    doc = _replay(org.intel_lead, scope="campaign", investigation_id=mine).json()

    assert _event_ids(doc) == {ours}


# ---- workspaces over a date range ---------------------------------------------------------


@pytest.fixture
def day(org) -> dict[str, str]:
    """Events at 09:00, 10:00 and 11:00 on two boards, and one of unknown time."""
    one, two = _board(org.lead, org.ws_id, "One"), _board(org.lead, org.ws_id, "Two")
    return {
        "09": _event(org.lead, one, "2026-09-24T09:00:00Z", host="WKS-09"),
        "10": _event(org.lead, two, "2026-09-24T10:00:00Z", host="WKS-10"),
        "11": _event(org.lead, one, "2026-09-24T11:00:00Z", host="WKS-11"),
        "unknown": _event(org.lead, two, None, host="WKS-XX"),
    }


@pytest.mark.parametrize(
    ("bounds", "kept"),
    [
        ({}, ["09", "10", "11", "unknown"]),
        ({"from": "2026-09-24T10:00:00Z"}, ["10", "11"]),
        ({"to": "2026-09-24T10:00:00Z"}, ["09", "10"]),
        ({"from": "2026-09-24T10:00:00Z", "to": "2026-09-24T10:00:00Z"}, ["10"]),
        ({"from": "2026-09-24T10:00:01Z", "to": "2026-09-24T10:59:59Z"}, []),
    ],
    ids=["open", "from only", "to only", "exactly one instant", "between events"],
)
def test_a_workspace_replay_keeps_the_events_in_its_range(org, day, bounds, kept):
    doc = _replay(org.lead, scope="workspace", workspace_id=org.ws_id, **bounds).json()

    assert _event_ids(doc) == {day[k] for k in kept}
    assert doc["scope"] == {"kind": "workspace", "id": org.ws_id}


def test_a_workspace_replay_names_each_events_board(org, day):
    doc = _replay(org.lead, scope="workspace", workspace_id=org.ws_id, **{"from": "2026-09-24T10:00:00Z"}).json()

    titles = {s["card"]["investigation"]["title"] for s in doc["steps"]}
    assert titles == {"One", "Two"}


def test_a_workspace_without_boards_replays_as_empty(org):
    doc = _replay(org.lead, scope="workspace", workspace_id=org.ws_id).json()

    assert doc["steps"] == [] and doc["draft"] is True


def test_intel_replays_any_workspace(org, day):
    assert _event_ids(_replay(org.intel_lead, scope="workspace", workspace_id=org.ws_id).json()) == set(day.values())


# ---- who may ask, and what they must say ---------------------------------------------------


@pytest.mark.parametrize(
    ("params", "detail"),
    [
        ({"scope": "campaign"}, "Give the investigation to replay (investigation_id)"),
        ({"scope": "investigation"}, "Give the investigation to replay (investigation_id)"),
        ({"scope": "workspace"}, "Give the workspace to replay (workspace_id)"),
    ],
)
def test_a_scoped_replay_needs_what_it_starts_from(org, params, detail):
    r = _replay(org.lead, **params)

    assert r.status_code == 422 and r.json()["detail"] == detail


@pytest.mark.parametrize("scope", ["organization", ""])
def test_an_unknown_scope_is_refused(org, scope):
    assert _replay(org.lead, scope=scope, workspace_id=org.ws_id).status_code == 422


def test_management_does_not_find_a_workspace_to_replay(org):
    r = _replay(org.mgmt, scope="workspace", workspace_id=org.ws_id)

    assert r.status_code == 404 and r.json()["detail"] == "The workspace was not found"


def test_management_does_not_find_a_campaign_to_replay(org):
    inv = _board(org.lead, org.ws_id, "Beacon")

    r = _replay(org.mgmt, scope="campaign", investigation_id=inv)

    assert r.status_code == 404 and r.json()["detail"] == "The investigation was not found"


def test_a_service_account_with_events_read_replays_a_workspace_and_a_board(org, day):
    headers = org.bearer(org.api_client(["events:read", "reports:read"]))
    inv = _board(org.lead, org.ws_id, "Beacon")
    ev = _event(org.lead, inv, "2026-09-24T12:00:00Z")

    ws = org.anon.get("/v1/replay", headers=headers, params={"scope": "workspace", "workspace_id": org.ws_id})
    board = org.anon.get("/v1/replay", headers=headers, params={"scope": "investigation", "investigation_id": inv})

    assert ws.status_code == 200 and _event_ids(ws.json()) == {*day.values(), ev}
    assert board.status_code == 200 and _event_ids(board.json()) == {ev}


def test_a_service_account_without_events_read_may_not_replay(org):
    headers = org.bearer(org.api_client(["reports:read"]))

    r = org.anon.get("/v1/replay", headers=headers, params={"scope": "workspace", "workspace_id": org.ws_id})

    assert (
        r.status_code == 403
        and r.json()["detail"] == "The token lacks the events:read scope; give the API client that scope"
    )


# ---- the cache of draft documents (unit) ---------------------------------------------------


class Clock:
    """A fake `time` module: `time()` is whatever the test set."""

    def __init__(self) -> None:
        self.now = 1_000_000.0

    def time(self) -> float:
        return self.now


class Builder:
    """A replay builder that counts how often it is asked."""

    def __init__(self) -> None:
        self.calls = 0

    def __call__(self) -> dict[str, Any]:
        self.calls += 1
        return {"build": self.calls}


@pytest.fixture
def clock(monkeypatch) -> Clock:
    fake = Clock()
    monkeypatch.setattr(replays, "time", fake)
    monkeypatch.setattr(replays, "_replay_cache", {})
    return fake


@pytest.mark.unit
@pytest.mark.parametrize(("age", "builds"), [(299.0, 1), (300.0, 2)], ids=["just inside 5 minutes", "at 5 minutes"])
def test_a_cached_draft_lasts_five_minutes(clock, age, builds):
    build = Builder()
    replays.cached(("draft", "inv_1", "stamp"), build)
    clock.now += age

    doc = replays.cached(("draft", "inv_1", "stamp"), build)

    assert build.calls == builds and doc == {"build": builds}


@pytest.mark.unit
def test_a_full_cache_drops_its_oldest_documents(clock, monkeypatch):
    monkeypatch.setattr(replays, "MAX_CACHED_REPLAYS", 3)
    monkeypatch.setattr(replays, "EVICT_BATCH", 2)
    builds = {k: Builder() for k in "abcd"}
    for k in "abcd":  # the fourth overfills the cache, which drops a and b
        replays.cached((k,), builds[k])
        clock.now += 1

    replays.cached(("c",), builds["c"])
    replays.cached(("a",), builds["a"])

    assert (builds["a"].calls, builds["c"].calls) == (2, 1)
