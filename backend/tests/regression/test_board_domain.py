"""Defects in the board's domain rules (boards/) found by the second bug hunt, that stay fixed:
links and merges, hypotheses, events, cards, adjacency and overlap cards, peek, and evidence
downloads. Each test's docstring names what broke."""

from __future__ import annotations

import io
import os
import stat
from typing import Any

import pytest
from fastapi.testclient import TestClient

from bluemeld import storage
from bluemeld.boards.models import Evidence
from bluemeld.storage import LocalStorage, StorageReadError

from helpers import new_board
from small_org import SmallOrg

SHARED_IP = "10.7.7.7"
OUTSIDE_IP = "198.51.100.7"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _board(org: SmallOrg, title: str = "Beacon") -> str:
    return str(
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": title})["investigation"]["id"]
    )


def _tag(org: SmallOrg, inv: str, value: str, type_: str = "ip") -> Any:
    return org.lead.ok("post", f"/v1/investigations/{inv}/observables", json={"type": type_, "value": value})


def _system(org: SmallOrg, label: str, ip: str) -> Any:
    return org.lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/systems",
        json={"label": label, "identifiers": [{"type": "ip", "value": ip}]},
    )


def _overlap_cards(org: SmallOrg, inv: str) -> list[Any]:
    cards = org.lead.ok("get", f"/v1/investigations/{inv}/cards")
    return [c for c in cards if c["meta"].get("type") == "deconfliction"]


# ---- links and merges ---------------------------------------------------------------------


def test_a_new_board_cannot_be_linked_as_a_duplicate(org):
    """Regression: creating a board with `link_relation: duplicate_of` wrote a permanent
    duplicate link without consolidating anything; the new board stayed open and the link could
    never be deleted."""
    other = _board(org, "Other board")

    r = org.lead.post(
        f"/v1/workspaces/{org.ws_id}/investigations",
        json={"title": "New board", "link_to": other, "link_relation": "duplicate_of"},
    )

    assert r.status_code == 422
    assert r.json()["detail"] == "A board becomes a duplicate only by consolidating it into the other board"
    assert [b["title"] for b in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/investigations")] == ["Other board"]


def test_a_merge_moves_the_questions_about_the_duplicate(org):
    """Regression: questions anchored to a merged board stayed on it, so they dropped off the
    survivor's link chart."""
    dup, survivor = _board(org, "Duplicate"), _board(org, "Survivor")
    org.lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/questions",
        json={"anchor_kind": "investigation", "anchor_id": dup, "text": "Who else logged on?"},
    )

    org.lead.ok("post", f"/v1/investigations/{dup}/merge", json={"into_id": survivor})

    [q] = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/questions")
    assert q["anchor"]["id"] == survivor and q["anchor"]["label"] == "#2 Survivor"


def test_a_merge_moves_the_duplicates_withdrawn_reports(org):
    """Regression: a withdrawn TTP report stayed on the merged board, where a lead could reopen it
    into a draft that no one could edit."""
    dup = new_board(org.lead, org.ws_id, title="Duplicate")
    survivor = _board(org, "Survivor")
    tid = dup["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{tid}/withdraw", json={"reason": "Filed twice"})

    out = org.lead.ok("post", f"/v1/investigations/{dup['id']}/merge", json={"into_id": survivor})

    assert out["ttp_reports_moved"] == 0  # only reports still in play count as moved
    assert org.lead.ok("get", f"/v1/ttp-reports/{tid}")["investigation_id"] == survivor
    reopened = org.lead.ok("post", f"/v1/ttp-reports/{tid}/reopen")
    assert (reopened["investigation_id"], reopened["status"]) == (survivor, "draft")
    org.lead.ok("patch", f"/v1/ttp-reports/{tid}", json={"title": "Edited on the survivor"})


def test_a_merge_keeps_the_duplicates_dismissed_suggestions(org):
    """Regression: a suggested link dismissed on the duplicate came back on the survivor."""
    dup, survivor, tagger = _board(org, "Duplicate"), _board(org, "Survivor"), _board(org, "Tagger")
    tagged = _tag(org, tagger, "evil-cdn.example.net", "domain")
    org.lead.ok("post", f"/v1/investigations/{dup}/cards", json={"body": "dns query evil-cdn.example.net"})
    org.lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/chart/suggestions/dismiss",
        json={"investigation_id": dup, "observable_id": tagged["id"]},
    )

    org.lead.ok("post", f"/v1/investigations/{dup}/merge", json={"into_id": survivor})

    chart = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/chart")
    assert [s for s in chart["suggestions"] if s["investigation_id"] == survivor] == []


def _touch_system(org: SmallOrg, inv: str, value: str) -> None:
    org.lead.ok(
        "post",
        f"/v1/investigations/{inv}/events",
        json={"kind": "connection", "target": {"type": "ip", "value": value}},
    )


def test_a_merge_takes_out_the_two_boards_overlap_cards(org):
    """Regression: the duplicate's overlap card moved to the survivor, where it said that the board
    overlaps itself, and its button opened the board it was on."""
    survivor, dup, third = _board(org, "Survivor"), _board(org, "Duplicate"), _board(org, "Third")
    _touch_system(org, third, "203.0.113.9")
    _touch_system(org, survivor, OUTSIDE_IP)
    _touch_system(org, dup, OUTSIDE_IP)
    _touch_system(org, dup, "203.0.113.9")
    _touch_system(org, survivor, OUTSIDE_IP)  # now the survivor says it overlaps the duplicate, too
    assert {c["meta"]["match_id"] for c in _overlap_cards(org, dup)} == {survivor, third}
    assert {c["meta"]["match_id"] for c in _overlap_cards(org, survivor)} == {dup}

    org.lead.ok("post", f"/v1/investigations/{dup}/merge", json={"into_id": survivor})

    # the overlap with the third board came along with what the two share
    assert [c["meta"]["match_id"] for c in _overlap_cards(org, survivor)] == [third]


def test_a_merge_leaves_one_overlap_card_per_other_board(org):
    """Regression: with both boards told of an overlap with a third, the survivor said it twice."""
    survivor, dup, third = _board(org, "Survivor"), _board(org, "Duplicate"), _board(org, "Third")
    for inv in (third, survivor, dup):
        _touch_system(org, inv, OUTSIDE_IP)

    org.lead.ok("post", f"/v1/investigations/{dup}/merge", json={"into_id": survivor})

    assert [c["meta"]["match_id"] for c in _overlap_cards(org, survivor)] == [third]


# ---- hypotheses ---------------------------------------------------------------------------


def _hypothesis_card(org: SmallOrg, inv: str) -> Any:
    return next(c for c in org.lead.ok("get", f"/v1/investigations/{inv}/cards") if c["kind"] == "hypothesis")


def test_editing_a_hypothesis_card_changes_the_hypothesis(org):
    """Regression: editing a hypothesis card changed only the card; the header bar, the
    hypotheses list and the chart kept the old text."""
    inv = org.lead.ok(
        "post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Hyp", "hypothesis": "Phishing"}
    )["investigation"]["id"]
    card = _hypothesis_card(org, inv)

    org.lead.ok("patch", f"/v1/cards/{card['id']}", json={"body": "A USB drive"})

    assert org.lead.ok("get", f"/v1/investigations/{inv}")["hypothesis"]["text"] == "A USB drive"
    assert [h["text"] for h in org.lead.ok("get", f"/v1/investigations/{inv}/hypotheses")] == ["A USB drive"]


def test_deleting_a_hypothesis_card_removes_the_hypothesis(org):
    """Regression: deleting a hypothesis card left its hypothesis showing in the header bar."""
    inv = org.lead.ok(
        "post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Hyp", "hypothesis": "Phishing"}
    )["investigation"]["id"]
    card = _hypothesis_card(org, inv)

    org.lead.ok("delete", f"/v1/cards/{card['id']}")

    assert org.lead.ok("get", f"/v1/investigations/{inv}")["hypothesis"] is None


def test_a_hypothesis_card_cannot_be_emptied(org):
    """Regression: a hypothesis card could be edited to nothing, leaving an empty hypothesis."""
    inv = org.lead.ok(
        "post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Hyp", "hypothesis": "Phishing"}
    )["investigation"]["id"]
    card = _hypothesis_card(org, inv)

    r = org.lead.patch(f"/v1/cards/{card['id']}", json={"body": "  "})

    assert (r.status_code, r.json()["detail"]) == (422, "Write the hypothesis")


# ---- events -------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "change",
    [{"occurred_at": "2026-09-20T10:00:00Z"}, {"occurred_at": "2026-09-20T10:00:00Z", "precision": "unknown"}],
    ids=["time-only", "time-with-unknown"],
)
def test_an_untimed_event_given_a_time_is_precise_to_the_second(org, change):
    """Regression: an event created without a time kept the precision `unknown` after a time was
    added (the event form sends `unknown` back, since its menu can't show it)."""
    inv = _board(org)
    ev = org.lead.ok("post", f"/v1/investigations/{inv}/events", json={"kind": "other"})

    after = org.lead.ok("patch", f"/v1/events/{ev['id']}", json=change)

    assert (after["occurred_at"], after["precision"]) == ("2026-09-20T10:00:00Z", "second")


def test_a_new_time_keeps_the_events_precision(org):
    """Regression guard: changing the time of a timed event keeps the precision it had."""
    inv = _board(org)
    ev = org.lead.ok(
        "post",
        f"/v1/investigations/{inv}/events",
        json={"kind": "other", "occurred_at": "2026-09-20T10:00:00Z", "precision": "minute"},
    )

    after = org.lead.ok("patch", f"/v1/events/{ev['id']}", json={"occurred_at": "2026-09-21T10:00:00Z"})

    assert after["precision"] == "minute"


@pytest.mark.parametrize("confidence", ["certain", "HIGH", ""])
def test_an_event_confidence_outside_its_values_is_refused(org, confidence):
    """Regression: an event confidence other than low, medium or high was ignored silently."""
    inv = _board(org)

    r = org.lead.post(f"/v1/investigations/{inv}/events", json={"kind": "other", "confidence": confidence})

    assert (r.status_code, r.json()["detail"]) == (422, "The confidence must be one of low, medium, high")


# ---- cards and boards: limits and anchors ---------------------------------------------------


def test_a_new_boards_summary_is_cut_to_20000_characters(org):
    """Regression: a new board kept a summary of any length (an edit cut it to 20,000)."""
    r = org.lead.ok(
        "post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Long", "summary": "s" * 20_001}
    )

    assert len(r["investigation"]["summary"]) == 20_000


def test_a_new_cards_tags_are_cut_to_20_of_40_characters(org):
    """Regression: a new card kept any number of tags of any length (an edit cut them)."""
    inv = _board(org)

    card = org.lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "x", "tags": ["t" * 41] * 21})

    assert card["tags"] == ["t" * 40] * 20


def test_enrichment_cannot_reply_to_a_card_on_another_board(org):
    """Regression: Intel enrichment took a `reply_to_id` from any board."""
    a, b = _board(org, "A"), _board(org, "B")
    elsewhere = org.lead.ok("post", f"/v1/investigations/{b}/cards", json={"body": "on B"})

    r = org.intel_lead.post(f"/v1/intel/investigations/{a}/cards", json={"body": "x", "reply_to_id": elsewhere["id"]})

    assert (r.status_code, r.json()["detail"]) == (422, "That card is not on this board")


def test_asking_the_coach_cannot_reply_to_a_card_on_another_board(org):
    """Regression: `POST /investigations/{id}/coach` took a `reply_to_id` from any board, so the
    coach's card replied across boards."""
    a, b = _board(org, "A"), _board(org, "B")
    elsewhere = org.lead.ok("post", f"/v1/investigations/{b}/cards", json={"body": "on B"})

    r = org.lead.post(f"/v1/investigations/{a}/coach", json={"message": "?", "reply_to_id": elsewhere["id"]})

    assert (r.status_code, r.json()["detail"]) == (422, "That card is not on this board")


def test_a_card_cannot_anchor_to_a_report_on_another_board(org):
    """Regression: a card could anchor to a TTP report of another board in the workspace, where
    the report's discussion never shows it."""
    a = _board(org, "A")
    b = new_board(org.lead, org.ws_id, title="B")

    r = org.lead.post(f"/v1/investigations/{a}/cards", json={"body": "x", "ttp_report_id": b["ttp"]["id"]})

    assert (r.status_code, r.json()["detail"]) == (422, "That TTP report is not on this board")


def test_enrichment_cannot_anchor_to_a_report_on_another_board(org):
    """Regression: Intel enrichment checked only that the report was in the board's workspace."""
    a = _board(org, "A")
    b = new_board(org.lead, org.ws_id, title="B")

    r = org.intel_lead.post(f"/v1/intel/investigations/{a}/cards", json={"body": "x", "ttp_report_id": b["ttp"]["id"]})

    assert (r.status_code, r.json()["detail"]) == (422, "That TTP report is not on this board")
    assert not [c for c in org.lead.ok("get", f"/v1/investigations/{a}/cards") if c["kind"] == "intel"]


# ---- adjacency, overlap cards, peek ---------------------------------------------------------


def test_a_common_value_naming_a_system_makes_no_boards_adjacent(org):
    """Regression: a value marked common still made boards adjacent (and posted overlap cards)
    through the system it identifies."""
    dns = _system(org, "DNS-01", SHARED_IP)
    a, b, c = _board(org, "A"), _board(org, "B"), _board(org, "C")
    link = _tag(org, a, SHARED_IP)
    _tag(org, b, SHARED_IP)
    org.lead.ok("patch", f"/v1/observables/{link['id']}", json={"common": True})

    org.lead.ok(
        "post", f"/v1/investigations/{c}/events", json={"kind": "connection", "target": {"system_id": dns["id"]}}
    )

    assert org.lead.ok("get", f"/v1/investigations/{a}/adjacent") == []
    assert _overlap_cards(org, c) == []


def test_a_widespread_value_naming_a_system_makes_no_boards_adjacent(org):
    """Regression: a value on so many boards that it is noise still made them adjacent through the
    system it identifies."""
    _system(org, "PROXY-01", SHARED_IP)
    boards = [_board(org, f"Board {n}") for n in range(5)]
    for inv in boards:
        _tag(org, inv, SHARED_IP)

    assert org.lead.ok("get", f"/v1/investigations/{boards[0]}/adjacent") == []


def test_an_overlap_card_names_a_shared_address_once(org):
    """Regression: an address that names a shared system was listed twice on the overlap card and
    scored as a system and an observable (4 instead of 3)."""
    b = _board(org, "B")
    org.lead.ok(
        "post",
        f"/v1/investigations/{b}/events",
        json={"kind": "connection", "target": {"type": "ip", "value": OUTSIDE_IP}},
    )
    a = _board(org, "A")

    _tag(org, a, OUTSIDE_IP)

    [card] = _overlap_cards(org, a)
    assert card["body"] == f"This board overlaps #1 B (shared: {OUTSIDE_IP})."
    assert card["meta"]["score"] == 3


def test_peek_shows_no_reports_when_only_an_observable_is_shared(org):
    """Regression: with only an observable shared, peek listed every one of the other board's TTP
    reports, although it shows only reports on shared systems (SPEC 4.6)."""
    a = _board(org, "A")
    b = new_board(org.lead, org.ws_id, title="B")
    for inv in (a, b["id"]):
        _tag(org, inv, "0cc175b9c0f1b6a831c399e269772661", "hash")

    peek = org.lead.ok("get", f"/v1/investigations/{a}/adjacent/{b['id']}/peek")

    assert (peek["shared_systems"], peek["ttp_reports"]) == ([], [])


def test_cross_team_overlaps_list_only_workspaces_with_boards(org):
    """Regression: a cross-team overlap listed a workspace that knew the value but had it on no
    board (only as a system identifier)."""
    ws2, ws3 = org.workspace("Second team"), org.workspace("Third team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])
    lead3 = org.person("lead3@other.test", [{"role": "lead", "workspace_id": ws3}])
    _tag(org, _board(org), OUTSIDE_IP)
    b = lead2.ok("post", f"/v1/workspaces/{ws2}/investigations", json={"title": "B"})["investigation"]["id"]
    lead2.ok("post", f"/v1/investigations/{b}/observables", json={"type": "ip", "value": OUTSIDE_IP})
    lead3.ok(
        "post",
        f"/v1/workspaces/{ws3}/systems",
        json={"label": "X", "identifiers": [{"type": "ip", "value": OUTSIDE_IP}]},
    )

    rows = org.intel_lead.ok("get", "/v1/intel/overlaps")

    row = next(r for r in rows if r["value"] == OUTSIDE_IP)
    assert {w["id"] for w in row["workspaces"]} == {org.ws_id, ws2}


# ---- evidence -----------------------------------------------------------------------------


class _S3LikeStorage(LocalStorage):
    """Local files, but a missing object fails as `S3Storage.get` fails (`StorageReadError`)."""

    def get(self, key: str) -> bytes:
        try:
            return super().get(key)
        except FileNotFoundError as e:
            raise StorageReadError(key) from e


def test_a_missing_object_on_s3_is_gone(org, app, db, tmp_env):
    """Regression: an evidence object missing from S3 answered 500 instead of 410."""
    storage.set_storage(_S3LikeStorage(tmp_env["objects"]))
    inv = _board(org)
    up = org.lead.post(
        f"/v1/investigations/{inv}/evidence", files={"file": ("a.txt", io.BytesIO(b"hello"), "text/plain")}
    ).json()["evidence"]
    path = tmp_env["objects"] / db.get(Evidence, up["id"]).storage_key
    os.chmod(path, stat.S_IWRITE | stat.S_IREAD)
    path.unlink()
    raw = TestClient(app, raise_server_exceptions=False, cookies=org.lead.http.cookies)

    r = raw.get(f"/v1/evidence/{up['id']}/download")

    assert r.status_code == 410
