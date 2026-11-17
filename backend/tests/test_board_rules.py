"""Board rules the board's screens rely on: the coach on the board (an @coach that can't run never
blocks a card; a closed board refuses the coach), what a closed board still allows, event
endpoints, and which uploaded files can make events."""

from __future__ import annotations

import io
from types import SimpleNamespace
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.agents.coach import RATE_LIMIT_PER_10_MIN
from bluemeld.agents.coach_runs import Answer, Exchange, log_exchange
from bluemeld.boards import cards as board_cards
from bluemeld.boards.cards import EXTRACT_MAX_CHARS
from bluemeld.boards.models import Investigation
from bluemeld.integrations.models import Job

from conftest import inv_by_prefix
from helpers import new_board
from small_org import SmallOrg


def _coach_jobs(db: Session, inv_id: str, trigger: str = "on_demand") -> list[Job]:
    db.expire_all()
    return [
        j
        for j in db.scalars(select(Job).where(Job.kind == "coach")).all()
        if j.payload["investigation_id"] == inv_id and j.payload["trigger"] == trigger
    ]


def test_coach_mention_never_blocks_the_card(demo, db, client_for):
    """Defect 6: the first autosave of a card with @coach saved nothing while the coach was
    paused (409) or rate limited (429), and the composer retried on every pause."""
    lee, ivy = client_for("lee"), client_for("ivy")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    ivy.ok("post", "/v1/intel/coach-controls/pause", json={"paused": True})
    r = lee.post(f"/v1/investigations/{b['id']}/cards", json={"body": "@coach what next?"})
    assert r.status_code == 201, r.text
    card = r.json()
    assert (
        card["body"] == "@coach what next?" and card["coach_skipped"] == "The coach is paused by the Fusion cell"
    )  # the org's label
    assert not _coach_jobs(db, b["id"])
    assert any(c["id"] == card["id"] for c in lee.ok("get", f"/v1/investigations/{b['id']}/cards"))
    # an explicit @coach still says why it can't run
    r = lee.post(f"/v1/investigations/{b['id']}/coach", json={"message": "hi"})
    assert r.status_code == 409 and r.json()["detail"] == "The coach is paused by the Fusion cell"

    ivy.ok("post", "/v1/intel/coach-controls/pause", json={"paused": False})
    inv = db.get(Investigation, b["id"])
    for _ in range(RATE_LIMIT_PER_10_MIN):
        log_exchange(db, inv, Exchange("on_demand", "training", "prompt", Answer("answer", "ok")))
    db.commit()
    r = lee.post(f"/v1/investigations/{b['id']}/cards", json={"body": "@coach and now?"})
    assert r.status_code == 201, r.text
    assert "rate limited" in r.json()["coach_skipped"]
    # a card without a mention says nothing about the coach
    assert "coach_skipped" not in lee.ok("post", f"/v1/investigations/{b['id']}/cards", json={"body": "plain note"})


def test_coach_mention_queues_without_a_skip_note(demo, db, client_for):
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    card = lee.ok("post", f"/v1/investigations/{b['id']}/cards", json={"body": "@coach what next?"})
    assert "coach_skipped" not in card and _coach_jobs(db, b["id"])


def test_closed_board_refuses_the_coach(demo, db, client_for):
    """Defect 7: @coach on a closed board was accepted (202) and never answered."""
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    lee.ok("post", f"/v1/investigations/{b['id']}/close", json={"reason": "done"})
    r = lee.post(f"/v1/investigations/{b['id']}/coach", json={"message": "anything else?"})
    assert r.status_code == 409 and "closed" in r.json()["detail"]
    assert not _coach_jobs(db, b["id"])
    # merged boards too
    other = new_board(
        lee, demo["ws"]["blue-1"].id, title="Second", host="WKS-OPS-12", ip="198.51.100.98", complete=False
    )
    lee.ok(
        "post",
        f"/v1/investigations/{other['id']}/merge",
        json={"into_id": inv_by_prefix(demo, "Finance workstation").id},
    )
    assert lee.post(f"/v1/investigations/{other['id']}/coach", json={}).status_code == 409


def test_closed_board_content_is_read_only_but_organizing_continues(demo, client_for):
    """Defect 65 (decision): a closed board's content (cards, events, observables, evidence
    captions and type) is read-only; links, consolidation, and withdrawing or reopening its TTP
    reports still work."""
    lee, ian = client_for("lee"), client_for("ian")
    ws = demo["ws"]["blue-1"].id
    b = new_board(lee, ws)
    ev_id = b["evidence"]["id"]
    lee.ok("post", f"/v1/investigations/{b['id']}/close", json={"reason": "hunt finished"})
    for body in ({"evidence_type": "pcap"}, {"caption": "renamed"}):
        r = lee.patch(f"/v1/evidence/{ev_id}", json=body)
        assert r.status_code == 409 and r.json()["detail"] == "The board is closed", body
    assert lee.patch(f"/v1/investigations/{b['id']}", json={"assessment_confidence": "low"}).status_code == 409
    assert lee.post(f"/v1/investigations/{b['id']}/cards", json={"body": "late note"}).status_code == 409
    assert (
        lee.post(f"/v1/investigations/{b['id']}/observables", json={"type": "ip", "value": "198.51.100.5"}).status_code
        == 409
    )
    evidence = {e["id"]: e for e in lee.ok("get", f"/v1/investigations/{b['id']}/evidence")}
    assert evidence[ev_id]["evidence_type"] != "pcap" and evidence[ev_id]["caption"] == "proxy log"
    # the Intel lead's handling mark is not board content
    assert ian.ok("patch", f"/v1/evidence/{ev_id}", json={"management_visible": True})["management_visible"] is True
    # organizing the work still works
    other = inv_by_prefix(demo, "Finance workstation").id
    link = lee.ok("post", f"/v1/investigations/{b['id']}/links", json={"to_id": other, "relation": "related"})
    lee.ok("delete", f"/v1/links/{link['id']}")
    tid = b["ttp"]["id"]
    assert lee.ok("post", f"/v1/ttp-reports/{tid}/withdraw", json={"reason": "duplicate"})["raw_status"] == "withdrawn"
    assert lee.ok("post", f"/v1/ttp-reports/{tid}/reopen")["raw_status"] == "draft"


def test_mac_is_not_an_event_endpoint(demo, client_for):
    """Defect 67: event endpoints are ip, host, domain, or url (the extractor's and the event
    form's list); a system named by a MAC address is picked as a system."""
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    b = new_board(lee, ws, complete=False)
    body = {
        "occurred_at": "2026-09-20T10:00:00Z",
        "kind": "connection",
        "target": {"type": "host", "value": "WKS-OPS-11"},
    }
    r = lee.post(
        f"/v1/investigations/{b['id']}/events", json={**body, "source": {"type": "mac", "value": "00:11:22:33:44:55"}}
    )
    assert (
        r.status_code == 422
        and r.json()["detail"] == "Source and target must be a system, or an ip, host, domain, or url"
    )
    sys = lee.ok(
        "post",
        f"/v1/workspaces/{ws}/systems",
        json={"label": "Badge reader", "identifiers": [{"type": "mac", "value": "00:11:22:33:44:56"}]},
    )
    ev = lee.ok("post", f"/v1/investigations/{b['id']}/events", json={**body, "source": {"system_id": sys["id"]}})
    assert ev["source"]["label"] == "Badge reader"


def test_uploaded_text_files_can_make_events(demo, client_for):
    """Defect 29: uploaded .log/.txt/.csv/.json files never showed "Make events"; the card now
    says whether its evidence has readable text."""
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)

    def upload(name: str, data: bytes, mime: str) -> Any:
        r = lee.post(
            f"/v1/investigations/{b['id']}/evidence",
            files={"file": (name, io.BytesIO(data), mime)},
            data={"caption": ""},
        )
        assert r.status_code == 201, r.text
        return r.json()["card"]

    log = upload(
        "proxy.log",
        b"2026-09-20T10:00:00Z proxy src=WKS-OPS-11 dst=198.51.100.99 method=POST\n",
        "application/octet-stream",
    )
    assert log["evidence"]["has_text"] is True and log["body"] == ""
    assert lee.ok("post", f"/v1/investigations/{b['id']}/events/suggest", json={"card_id": log["id"]})
    png = upload("shot.png", b"\x89PNG\r\n\x1a\nnot text", "image/png")
    assert png["evidence"]["has_text"] is False
    listed = {c["id"]: c for c in lee.ok("get", f"/v1/investigations/{b['id']}/cards")}
    assert listed[log["id"]]["evidence"]["has_text"] is True and listed[b["card"]["id"]]["evidence"]["has_text"] is True


# ---- chips (SPEC 4.3, the extractor) --------------------------------------------------------


@pytest.fixture
def small_board(app, db) -> tuple[SmallOrg, str]:
    """A small organization and a board of its team."""
    org = SmallOrg(app, db)
    inv = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Odd outbound traffic"})
    return org, inv["investigation"]["id"]


def _chip_values(card: Any) -> set[str]:
    return {c["value"] for c in card["chips"]}


def test_chips_come_from_an_uploaded_files_text(small_board):
    org, inv = small_board
    log = io.BytesIO(b"2026-09-20 proxy dst=198.51.100.41\n")

    r = org.lead.post(f"/v1/investigations/{inv}/evidence", files={"file": ("p.log", log, "application/octet-stream")})

    assert r.status_code == 201
    assert "198.51.100.41" in _chip_values(r.json()["card"])


def test_only_the_first_200000_characters_of_a_card_are_searched(small_board):
    org, inv = small_board
    body = "198.51.100.41 " + "x" * (EXTRACT_MAX_CHARS - 14) + " 198.51.100.42"

    card = org.lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": body})

    assert _chip_values(card) == {"198.51.100.41"}


def test_a_known_host_without_a_digit_is_chipped_in_any_case(small_board):
    org, inv = small_board
    org.lead.ok("post", f"/v1/investigations/{inv}/observables", json={"type": "host", "value": "FILESRV"})

    card = org.lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "share mounted from filesrv by svc"})

    assert ("host", "filesrv") in {(c["type"], c["value"].lower()) for c in card["chips"]}


@pytest.mark.parametrize(("after", "chipped"), [(29.9, False), (30.1, True)])
def test_a_new_host_name_is_known_after_thirty_seconds(small_board, monkeypatch, after, chipped):
    org, inv = small_board
    clock = SimpleNamespace(now=1000.0)
    monkeypatch.setattr(board_cards, "time", SimpleNamespace(monotonic=lambda: clock.now))
    org.lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "warm the cache"})
    org.lead.ok("post", f"/v1/investigations/{inv}/observables", json={"type": "host", "value": "FILESRV"})
    clock.now += after

    card = org.lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "share on filesrv"})

    assert ("host" in {c["type"] for c in card["chips"]}) is chipped
