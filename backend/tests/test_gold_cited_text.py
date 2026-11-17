"""Gold and executors read on a board only the evidence their tasks cite (SPEC 1.3 note 3), text
evidence included. A card that is text evidence carries the evidence in its body, so it reaches them
without its text (`text_withheld`) unless a task cites the evidence, and its edit history is 404.

The walk sends every request the authorization walk sends (tests/authz_walk.py), as Gold and as an
executor, with text planted on board #2 only in evidence no task cites, and finds it in no answer."""

from __future__ import annotations

from collections.abc import Callable
from http import HTTPStatus
from typing import Any, Final

import pytest

from authz_matrix import MATRIX
from authz_requests import NOT_WALKED, route_of, walk_order
from authz_walk import EXECUTOR_COLUMN, World, build_world, send
from conftest import UserClient

UNCITED: Final = "uncited-canary-7f3a"  # in text evidence no task cites, and in its earlier text
CITED: Final = "cited-canary-91c2"  # in text evidence an approved task cites
GOLD: Final = "G"
READERS: Final = pytest.mark.parametrize("who", [GOLD, EXECUTOR_COLUMN], ids=["gold", "executor"])
GETS: Final = [key for key in MATRIX if route_of(key).startswith("GET ") and route_of(key) not in NOT_WALKED]


def _text_evidence(alice: UserClient, inv: str, text: str, *, edited: bool = False) -> tuple[str, str]:
    """A card the team turns into text evidence, as (card id, evidence id); with `edited`, its first
    text is in its edit history."""
    card = str(alice.ok("post", f"/v1/investigations/{inv}/cards", json={"body": f"{text} first draft"})["id"])
    if edited:
        alice.ok("delete", f"/v1/cards/{card}/lock")  # finished, so the edit is a session of its own
        alice.ok("patch", f"/v1/cards/{card}", json={"body": f"{text}: beacon every 60s"})
    ev = alice.ok("post", f"/v1/cards/{card}/promote-evidence", json={"caption": "Beacon log"})
    return card, str(ev["id"])


def _approve(client_for: Callable[[str], UserClient], inv: str, ev_id: str) -> None:
    """An approved task for `gold` on the board, citing the evidence."""
    body = {"action_key": "block_ip_firewall", "target": "203.0.113.90", "justification": "C2", "evidence_ids": [ev_id]}
    ar = client_for("alice").ok("post", f"/v1/investigations/{inv}/action-requests", json=body)["id"]
    client_for("ivy").ok("post", f"/v1/action-requests/{ar}/endorse", json={})
    client_for("mara").ok("post", f"/v1/action-requests/{ar}/approve", json={})


@pytest.fixture
def world(app, demo, db, client_for) -> World:
    """The authorization walk's world (Gold and the executor read board #2 for an approved task),
    with one text evidence card no task cites, edited first, and one an approved task cites."""
    w = build_world(app, demo, db, client_for)
    b2, alice = w.ids["inv_id"], client_for("alice")
    w.ids["uncited_card"], w.ids["uncited_ev"] = _text_evidence(alice, b2, UNCITED, edited=True)
    w.ids["cited_card"], cited_ev = _text_evidence(alice, b2, CITED)
    _approve(client_for, b2, cited_ev)
    return w


def _cards(c: Any, world: World) -> dict[str, Any]:
    r = c.request("GET", f"/v1/investigations/{world.ids['inv_id']}/cards")
    assert r.status_code == HTTPStatus.OK, r.text
    return {card["id"]: card for card in r.json()}


@READERS
def test_no_answer_gives_gold_or_an_executor_text_evidence_no_task_cites(world, who):
    team = world.client_for("alice")
    caller = world.caller(who)
    card, ev = world.ids["uncited_card"], world.ids["uncited_ev"]
    planted = [f"/v1/cards/{card}/revisions", f"/v1/evidence/{ev}", f"/v1/evidence/{ev}/download"]

    leaks = [key for key in walk_order(GETS) if UNCITED in send(world, caller, key).text]
    leaks += [path for path in planted if UNCITED in caller.request("GET", path).text]

    assert UNCITED in _cards(team, world)[card]["body"]  # the text is there to find
    assert UNCITED in team.ok("get", f"/v1/cards/{card}/revisions")["revisions"][0]["body"]
    assert leaks == []


@READERS
def test_a_text_evidence_card_no_task_cites_comes_without_its_text(world, who):
    card = _cards(world.caller(who), world)[world.ids["uncited_card"]]

    shown = {k: card[k] for k in ("body", "evidence", "chips", "revision_count", "text_withheld")}
    assert shown == {"body": "", "evidence": None, "chips": [], "revision_count": 0, "text_withheld": True}
    assert world.caller(who).request("GET", f"/v1/cards/{card['id']}/revisions").status_code == HTTPStatus.NOT_FOUND


@READERS
def test_a_text_evidence_card_a_task_cites_comes_whole(world, who):
    card = _cards(world.caller(who), world)[world.ids["cited_card"]]

    assert CITED in card["body"]
    assert card["evidence"] is not None and "text_withheld" not in card
    assert world.caller(who).request("GET", f"/v1/cards/{card['id']}/revisions").status_code == HTTPStatus.OK


def test_the_team_reads_every_card_whole(world):
    cards = _cards(world.client_for("alice"), world)

    assert not any("text_withheld" in c for c in cards.values())
    assert UNCITED in cards[world.ids["uncited_card"]]["body"] and CITED in cards[world.ids["cited_card"]]["body"]
