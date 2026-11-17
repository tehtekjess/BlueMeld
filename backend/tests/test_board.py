"""Board suite."""

from __future__ import annotations

import pytest
from sqlalchemy import select

from bluemeld.integrations.models import Job

from conftest import inv_by_prefix
from helpers import SUGGESTED_EVENT_FIELDS, new_board
from small_org import SmallOrg

LOG = (
    "2026-09-22T08:14:03Z WKS-OPS-11 Sysmon EventID=3 Image=C:\\Users\\Public\\svch0st.exe"
    " dst=198.51.100.140 dport=443 user=CORP\\r.lopez\n"
    "2026-09-22T08:15:03Z WKS-OPS-11 Sysmon EventID=3 Image=C:\\Users\\Public\\svch0st.exe"
    " dst=198.51.100.140 dport=443 user=CORP\\r.lopez\n"
)
# What the board sends to turn a suggestion into an event.
SUGGESTION_FIELDS = (*SUGGESTED_EVENT_FIELDS, "card_id")


def test_paste_confirm_and_event_in_three_calls(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    inv = lee.ok("post", f"/v1/workspaces/{ws}/investigations", json={"title": "svch0st beacon"})["investigation"]["id"]
    # paste: the card lands with chips already extracted
    card = lee.ok("post", f"/v1/investigations/{inv}/cards", json={"body": LOG, "kind": "excerpt"})
    assert {
        ("host", "WKS-OPS-11"),
        ("ip", "198.51.100.140"),
        ("process", "svch0st.exe"),
        ("user", "CORP\\r.lopez"),
    } <= {(c["type"], c["value"]) for c in card["chips"]}
    # 1: confirm a chip
    lee.ok("post", f"/v1/investigations/{inv}/observables", json={"type": "ip", "value": "198.51.100.140"})
    # 2: event suggestions from the card's timestamps
    sug = lee.ok("post", f"/v1/investigations/{inv}/events/suggest", json={"card_id": card["id"]})
    assert len(sug) == 2 and sug[0]["occurred_at"] == "2026-09-22T08:14:03Z"
    s = sug[0]
    assert s["source"] == {"type": "host", "value": "WKS-OPS-11"} and s["target"] == {
        "type": "ip",
        "value": "198.51.100.140",
    }
    # 3: one click turns the suggestion into an event
    ev = lee.ok("post", f"/v1/investigations/{inv}/events", json={k: s[k] for k in SUGGESTION_FIELDS})
    assert ev["source"]["label"] == "WKS-OPS-11" and ev["target"]["label"] == "198.51.100.140"
    assert ev["principal"]["value"] == "CORP\\r.lopez"
    assert ev["evidence_ids"], "the pasted excerpt is promoted to evidence behind the event"
    cards = lee.ok("get", f"/v1/investigations/{inv}/cards")
    pasted = next(c for c in cards if c["id"] == card["id"])
    assert pasted["evidence"] and any(ch["confirmed"] for ch in pasted["chips"] if ch["value"] == "198.51.100.140")
    assert any(c["kind"] == "event" and c["event_id"] == ev["id"] for c in cards)
    # the edge appears on the network map immediately; the external address lands in grey
    m = lee.ok("get", f"/v1/workspaces/{ws}/map")
    ids = {n["label"]: n for n in m["nodes"]}
    assert ids["198.51.100.140"]["band"] == "grey" and ids["WKS-OPS-11"]["band"] == "blue"
    assert any(
        line["layer"] == "events"
        and line["from"] == ids["WKS-OPS-11"]["id"]
        and line["to"] == ids["198.51.100.140"]["id"]
        for line in m["lines"]
    )
    again = lee.ok("post", f"/v1/investigations/{inv}/events/suggest", json={"card_id": card["id"]})
    assert again[0]["already_added"] is True


def test_deconfliction_on_open_and_on_confirm(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    matches = lee.ok(
        "post",
        f"/v1/workspaces/{ws}/investigations/deconflict",
        json={"title": "Beaconing from a finance workstation", "text": "seen on WKS-FIN-07 to 203.0.113.44"},
    )
    top = matches[0]
    assert top["investigation"]["title"].startswith("Finance workstation beaconing")
    assert "WKS-FIN-07" in top["shared_observables"] or "203.0.113.44" in top["shared_observables"]
    b = new_board(lee, ws, title="New hunt", complete=False)
    lee.ok("post", f"/v1/investigations/{b['id']}/observables", json={"type": "user", "value": "CORP\\j.moreno"})
    cards = lee.ok("get", f"/v1/investigations/{b['id']}/cards")
    overlap = [c for c in cards if c["kind"] == "system" and c["meta"].get("type") == "deconfliction"]
    assert overlap and overlap[0]["meta"]["match_number"] == inv_by_prefix(demo, "Finance workstation").number
    # other workspaces never match
    bob = client_for("bob")
    other = bob.ok(
        "post",
        f"/v1/workspaces/{demo['ws']['blue-2'].id}/investigations/deconflict",
        json={"title": "Finance workstation beaconing", "text": "WKS-FIN-07"},
    )
    assert other == []


def test_card_level_locking(demo, client_for):
    lee, alice = client_for("lee"), client_for("alice")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    card = lee.ok("post", f"/v1/investigations/{b['id']}/cards", json={"body": "typing…"})
    r = alice.post(f"/v1/cards/{card['id']}/lock")
    assert r.status_code == 409 and "Lee Park" in r.text
    assert alice.ok("get", f"/v1/investigations/{b['id']}/cards")[-1]["locked_by_name"] == "Lee Park"
    # other cards are unaffected (never page-level)
    other = alice.ok("post", f"/v1/investigations/{b['id']}/cards", json={"body": "parallel note"})
    assert other["id"] != card["id"]
    lee.ok("delete", f"/v1/cards/{card['id']}/lock")
    assert alice.ok("post", f"/v1/cards/{card['id']}/lock")["locked_until"]
    lee.ok("post", f"/v1/investigations/{b['id']}/presence", json={"card_id": card["id"]})
    assert any(p["name"] == "Lee Park" for p in alice.ok("get", f"/v1/investigations/{b['id']}/presence"))


def test_merge_preserves_cards_and_evidence(demo, client_for):
    lee, alice = client_for("lee"), client_for("alice")
    ws = demo["ws"]["blue-1"].id
    keep = new_board(lee, ws, title="Survivor", complete=False)
    dup = new_board(lee, ws, title="Duplicate", host="WKS-FIN-03", ip="198.51.100.97", complete=False)
    assert alice.post(f"/v1/investigations/{dup['id']}/merge", json={"into_id": keep["id"]}).status_code == 403
    lee.ok("post", f"/v1/investigations/{dup['id']}/merge", json={"into_id": keep["id"]})
    cards = lee.ok("get", f"/v1/investigations/{keep['id']}/cards")
    assert any(c["id"] == dup["card"]["id"] for c in cards)
    assert any(c["kind"] == "system" and c["meta"].get("type") == "merge" for c in cards)
    evidence = lee.ok("get", f"/v1/investigations/{keep['id']}/evidence")
    assert {e["id"] for e in evidence} >= {dup["evidence"]["id"], keep["evidence"]["id"]}
    d = lee.ok("get", f"/v1/investigations/{dup['id']}")
    assert d["investigation"]["status"]["code"] == "merged" and d["investigation"]["merged_into_id"] == keep["id"]
    assert any(l["relation"] == "duplicate_of" for l in d["links"])


def test_report_locks_under_review_but_the_board_flows(demo, client_for):
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    lee.ok("post", f"/v1/ttp-reports/{b['ttp']['id']}/submit")
    assert lee.patch(f"/v1/ttp-reports/{b['ttp']['id']}", json={"behavior": "changed"}).status_code == 409
    # the investigation itself is never submitted: summary, cards, and new events keep going
    assert (
        lee.ok("patch", f"/v1/investigations/{b['id']}", json={"summary": "changed"})["investigation"]["summary"]
        == "changed"
    )
    lee.ok("post", f"/v1/investigations/{b['id']}/cards", json={"body": "answer to the question"})
    lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/events",
        json={
            "occurred_at": "2026-09-20T10:05:00Z",
            "kind": "connection",
            "source": {"type": "host", "value": "WKS-OPS-11"},
            "target": {"type": "ip", "value": "198.51.100.99"},
            "description_analyst": "again",
        },
    )


def test_coach_mention_queues_a_job(demo, db, client_for):
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    lee.ok("post", f"/v1/investigations/{b['id']}/cards", json={"body": "@coach what next?"})
    db.expire_all()
    jobs = db.scalars(select(Job).where(Job.kind == "coach")).all()
    assert any(j.payload["investigation_id"] == b["id"] and j.payload["trigger"] == "on_demand" for j in jobs)
    assert any(j.payload["investigation_id"] == b["id"] and j.payload["trigger"] == "open" for j in jobs)


def test_list_filters(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    rows = lee.ok("get", f"/v1/workspaces/{ws}/investigations?status=under_review")
    assert rows and all(r["ttp_counts"]["under_review"] >= 1 for r in rows)
    rows = lee.ok("get", f"/v1/workspaces/{ws}/investigations?technique=T1558.003")
    assert [r["title"] for r in rows] == ["Kerberoasting from WKS-FIN-03"]
    rows = lee.ok("get", f"/v1/workspaces/{ws}/investigations?host=wks-hr-02")
    assert {r["title"] for r in rows} == {
        "Suspicious scheduled task on WKS-HR-02",
        "RDP from an operations workstation to WKS-HR-02",
    }
    b1 = next(r for r in lee.ok("get", f"/v1/workspaces/{ws}/investigations") if r["title"].startswith("Finance"))
    assert b1["event_count"] >= 8 and b1["observable_count"] >= 9 and b1["status"]["label"] == "Open"
    assert b1["ttp_counts"]["accepted"] == 4 and "T1566.001" in b1["techniques"]


def test_remediations_are_listed_with_their_target_system(demo, client_for):
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    sys_id = next(
        s["id"]
        for s in lee.ok("get", f"/v1/workspaces/{demo['ws']['blue-1'].id}/systems")
        if s["label"] == "WKS-FIN-07"
    )
    r = lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/remediations",
        json={"text": "Reimage the workstation", "target": "WKS-FIN-07", "target_system_id": sys_id},
    )
    rows = lee.ok("get", f"/v1/investigations/{b['id']}/remediations")
    assert [x["id"] for x in rows] == [r["id"]] and rows[0]["target_system"]["label"] == "WKS-FIN-07"
    assert client_for("bob").get(f"/v1/investigations/{b['id']}/remediations").status_code == 404


@pytest.mark.parametrize(
    ("change", "shown", "coach_on"),
    [
        ({}, {"ioc_mode": "fusion_confirms", "network_model": "separate_enclaves", "next_steps": True}, False),
        (
            {
                "model_policy": "cloud",
                "next_steps_strip": False,
                "settings": {"ioc_mode": "review_cell", "network_model": "shared_network"},
            },
            {"ioc_mode": "review_cell", "network_model": "shared_network", "next_steps": False},
            True,
        ),
    ],
    ids=["defaults", "changed"],
)
def test_board_header_reports_the_settings_and_the_coach_state(app, db, change, shown, coach_on):
    org = SmallOrg(app, db)
    org.admin.ok("put", "/v1/admin/organization", json=change)
    inv = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})["investigation"]

    head = org.lead.ok("get", f"/v1/investigations/{inv['id']}")

    assert (head["settings"], head["coach"]["enabled"]) == (shown, coach_on)
