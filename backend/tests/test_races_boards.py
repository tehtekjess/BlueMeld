"""Two people acting at the same instant on a team's boards and map: one card (its edit lock, and
the earlier text an editing session keeps), one merge of boards or systems, one new value named on
two boards, and one board's members.

Each test holds the requests together just past their own checks (`helpers.held_together`), then
lets them run at once in threads of their own. Exactly one edit or merge wins and the other is
refused with a 4xx that says why; what should exist once (an observable, a system, a member) is
made once, and both requests succeed.
"""

from __future__ import annotations

from functools import partial
from http import HTTPStatus

import pytest
from sqlalchemy import select

from bluemeld.boards import service as board_service
from bluemeld.boards.merge import MERGED_MEANWHILE
from bluemeld.environment import merges as system_merges
from bluemeld.environment import uploads
from bluemeld.integrations.models import Job

from agents_testkit import PNG
from conftest import Demo, UserClient
from helpers import at_once, held_together, new_board, outcomes, tab, winner

pytestmark = pytest.mark.regression


# ---- card edit locks ------------------------------------------------------------------------


def _unlocked_card(demo: Demo, lee: UserClient) -> tuple[str, str]:
    """A note on a team board whose author has let go of the edit lock: the board's id and the card's."""
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    card_id: str = lee.ok("post", f"/v1/investigations/{b['id']}/cards", json={"body": "typing…"})["id"]
    lee.ok("delete", f"/v1/cards/{card_id}/lock")
    return b["id"], card_id


def test_an_edit_and_a_lock_of_one_card_at_the_same_instant_one_holds(app, demo, client_for, monkeypatch):
    """Regression: two people editing an unlocked card at the same instant both saved; the first
    text was lost without a word, though SPEC 4.10 says an edit during the other's live lock is
    refused with 409. Only its author edits a card's text now (SPEC 2.2), so the race is the
    author's edit and a teammate taking the lock: one holds the card, and the other is told who."""
    lee, alice = client_for("lee"), client_for("alice")
    board_id, card_id = _unlocked_card(demo, lee)
    sends = [
        partial(tab(app, lee).patch, f"/v1/cards/{card_id}", json={"body": "Lee's text"}),
        partial(tab(app, alice).post, f"/v1/cards/{card_id}/lock"),
    ]

    with held_together(monkeypatch, [(board_service, "update_card"), (board_service, "lock_card")], len(sends)):
        responses = at_once(sends)

    holder = winner(responses, ["Lee Park", "Alice Hunter"])
    assert sorted(outcomes(responses)) == [
        (HTTPStatus.OK, None),
        (HTTPStatus.CONFLICT, f"{holder} is editing this card"),
    ]
    card = next(c for c in lee.ok("get", f"/v1/investigations/{board_id}/cards") if c["id"] == card_id)
    body = {"Lee Park": "Lee's text", "Alice Hunter": "typing…"}[holder]
    assert (card["body"], card["locked_by_name"]) == (body, holder)


def test_two_locks_of_one_card_at_the_same_instant_one_holds(app, demo, client_for, monkeypatch):
    """Regression: two people opening an unlocked card for editing at the same instant were both
    told they held the lock; the one who wrote first then found the other's name on it."""
    lee, alice = client_for("lee"), client_for("alice")
    _, card_id = _unlocked_card(demo, lee)

    with held_together(monkeypatch, [(board_service, "lock_card")], 2):
        responses = at_once([partial(tab(app, c).post, f"/v1/cards/{card_id}/lock") for c in (lee, alice)])

    holder = winner(responses, ["Lee Park", "Alice Hunter"])
    assert sorted(outcomes(responses)) == [
        (HTTPStatus.OK, None),
        (HTTPStatus.CONFLICT, f"{holder} is editing this card"),
    ]


def test_two_saves_of_one_editing_session_at_the_same_instant_keep_one_earlier_text(app, demo, client_for, monkeypatch):
    """Two saves of one editing session at the same instant (an autosave and Done, or two tabs): the
    card is held while the first keeps the text from before the session, so the second finds it kept
    and keeps nothing (SPEC 2.2, 4.22)."""
    lee = client_for("lee")
    board_id, card_id = _unlocked_card(demo, lee)
    lee.ok("post", f"/v1/cards/{card_id}/lock")
    sends = [
        partial(tab(app, lee).patch, f"/v1/cards/{card_id}", json={"body": text})
        for text in ("typing more", "typing more still")
    ]

    with held_together(monkeypatch, [(board_service, "update_card")], len(sends)):
        responses = at_once(sends)

    assert outcomes(responses) == [(HTTPStatus.OK, None), (HTTPStatus.OK, None)]
    history = lee.ok("get", f"/v1/cards/{card_id}/revisions")
    card = next(c for c in lee.ok("get", f"/v1/investigations/{board_id}/cards") if c["id"] == card_id)
    assert ([r["body"] for r in history["revisions"]], card["revision_count"]) == (["typing…"], 1)


# ---- merges ---------------------------------------------------------------------------------


def _two_boards(demo: Demo, lee: UserClient) -> tuple[str, str]:
    ws = demo["ws"]["blue-1"].id
    first = new_board(lee, ws, title="First sighting", complete=False)["id"]
    second = new_board(lee, ws, title="Second sighting", host="WKS-FIN-03", ip="198.51.100.97", complete=False)["id"]
    return first, second


def test_two_boards_merged_into_each_other_at_the_same_instant_one_survives(app, demo, client_for, monkeypatch):
    """Regression: merging A into B and B into A at the same instant merged both, each into the
    other: neither board was open, and their cards were split between two merged boards."""
    lee = client_for("lee")
    a, b = _two_boards(demo, lee)
    sends = [
        partial(tab(app, lee).post, f"/v1/investigations/{a}/merge", json={"into_id": b}),
        partial(tab(app, client_for("ian")).post, f"/v1/investigations/{b}/merge", json={"into_id": a}),
    ]

    with held_together(monkeypatch, [(board_service, "merge_into")], len(sends)):
        responses = at_once(sends)

    survivor = winner(responses, [b, a])
    assert sorted(outcomes(responses)) == [(HTTPStatus.OK, None), (HTTPStatus.CONFLICT, MERGED_MEANWHILE)]
    statuses = {i: lee.ok("get", f"/v1/investigations/{i}")["investigation"]["status"]["code"] for i in (a, b)}
    assert statuses == {b: {a: "merged", b: "open"}, a: {a: "open", b: "merged"}}[survivor]


def test_a_board_merged_twice_at_the_same_instant_is_merged_once(app, demo, client_for, monkeypatch):
    """Regression: a double click on Merge moved the board twice and left two merge cards on the
    survivor, or failed with a 500 on the second `duplicate_of` link."""
    lee = client_for("lee")
    a, b = _two_boards(demo, lee)
    tabs = [tab(app, lee), tab(app, lee)]

    with held_together(monkeypatch, [(board_service, "merge_into")], len(tabs)):
        responses = at_once([partial(c.post, f"/v1/investigations/{a}/merge", json={"into_id": b}) for c in tabs])

    assert sorted(outcomes(responses)) == [(HTTPStatus.OK, None), (HTTPStatus.CONFLICT, MERGED_MEANWHILE)]
    cards = lee.ok("get", f"/v1/investigations/{b}/cards")
    assert [c["meta"].get("type") for c in cards if c["kind"] == "system"].count("merge") == 1


def test_two_systems_merged_into_each_other_at_the_same_instant_stay_one_machine(app, demo, client_for, monkeypatch):
    """Regression: merging system A into B and B into A at the same instant pointed each at the
    other, and the machine vanished from the team's map (both were merged away)."""
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    nodes = {n["label"]: n["id"] for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}
    ip, dom = nodes["203.0.113.44"], nodes["cdn-update-service.net"]
    sends = [
        partial(tab(app, lee).post, f"/v1/systems/{ip}/merge", json={"system_ids": [dom]}),
        partial(tab(app, client_for("alice")).post, f"/v1/systems/{dom}/merge", json={"system_ids": [ip]}),
    ]

    with held_together(monkeypatch, [(system_merges, "merge")], len(sends)):
        responses = at_once(sends)

    assert [r.status_code for r in responses] == [HTTPStatus.OK, HTTPStatus.OK]
    on_map = {n["id"] for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]} & {ip, dom}
    assert {r.json()["id"] for r in responses} == on_map
    assert len(on_map) == 1


# ---- what exists once -----------------------------------------------------------------------


def test_two_events_naming_one_new_address_at_the_same_instant_both_land(app, demo, client_for, monkeypatch):
    """Regression: two boards of one team naming the same new address at the same instant both
    created the workspace's observable for it (and a system for it); the second event failed on a
    unique key."""
    lee, alice = client_for("lee"), client_for("alice")
    ws = demo["ws"]["blue-1"].id
    boards = [
        new_board(c, ws, title=f"Beacon seen by {n}", complete=False)["id"] for c, n in ((lee, "Lee"), (alice, "Alice"))
    ]
    event = {
        "occurred_at": "2026-09-24T10:00:00Z",
        "kind": "connection",
        "source": {"type": "host", "value": "WKS-OPS-11"},
        "target": {"type": "ip", "value": "198.51.100.150"},
        "description_analyst": "Beacon to a new address",
    }
    sends = [
        partial(tab(app, c).post, f"/v1/investigations/{b}/events", json=event) for c, b in zip((lee, alice), boards)
    ]

    with held_together(monkeypatch, [(board_service, "create_event")], len(sends)):
        responses = at_once(sends)

    assert [r.status_code for r in responses] == [HTTPStatus.CREATED, HTTPStatus.CREATED]
    tagged = [lee.ok("get", f"/v1/investigations/{b}/observables") for b in boards]
    assert len({o["id"] for obs in tagged for o in obs if o["value"] == "198.51.100.150"}) == 1
    assert [n["label"] for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]].count("198.51.100.150") == 1


def test_two_cards_from_someone_new_to_a_board_at_the_same_instant_add_them_once(app, demo, client_for, monkeypatch):
    """Regression: posting adds a team author to the board's members; two posts at the same instant
    by someone new to the board both added them, and the second failed on the member's key."""
    lee, alice = client_for("lee"), client_for("alice")
    board = new_board(lee, demo["ws"]["blue-1"].id, complete=False)["id"]
    sends = [partial(tab(app, alice).post, f"/v1/investigations/{board}/cards", json={"body": n}) for n in ("a", "b")]

    with held_together(monkeypatch, [(board_service, "post_card")], len(sends)):
        responses = at_once(sends)

    assert [r.status_code for r in responses] == [HTTPStatus.CREATED, HTTPStatus.CREATED]
    assert sorted(m["name"] for m in lee.ok("get", f"/v1/investigations/{board}/members")) == [
        "Alice Hunter",
        "Lee Park",
    ]


def test_a_diagram_built_twice_at_the_same_instant_is_read_once(app, db, demo, client_for, monkeypatch):
    """Regression: SPEC says building a map from a diagram that is being read is refused ("Already
    processing", so a second click queues no second job); two clicks at the same instant (two
    tabs) both passed that check and queued the map agent twice."""
    lee = client_for("lee")
    client_for("admin").ok("put", "/v1/admin/organization", json={"model_policy": "cloud"})
    diagram = {"file": ("net.png", PNG, "image/png")}
    upload = lee.ok("post", f"/v1/workspaces/{demo['ws']['blue-1'].id}/environment/uploads", files=diagram)
    tabs = [tab(app, lee), tab(app, lee)]

    with held_together(monkeypatch, [(uploads, "rebuild")], len(tabs)):
        responses = at_once([partial(c.post, f"/v1/environment/uploads/{upload['id']}/build-map") for c in tabs])

    assert sorted(outcomes(responses)) == [
        (HTTPStatus.OK, None),
        (HTTPStatus.CONFLICT, "This upload is already being processed"),
    ]
    assert len(db.scalars(select(Job).where(Job.kind == "map_agent")).all()) == 1
