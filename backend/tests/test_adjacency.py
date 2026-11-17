"""Linking and consolidating investigations: adjacency by shared systems and
observables, the overlap card at the moment of overlap, peek, and consolidation."""

from __future__ import annotations

from typing import Any

import pytest

from conftest import inv_by_prefix
from helpers import new_board
from small_org import SmallOrg


def test_shared_system_makes_boards_adjacent_and_posts_a_card(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    b2 = inv_by_prefix(demo, "Suspicious scheduled task")  # has an event on WKS-HR-02
    new = lee.ok("post", f"/v1/workspaces/{ws}/investigations", json={"title": "Odd logons on the HR workstation"})[
        "investigation"
    ]["id"]
    # an event on the same machine, named by its IP address, is the same system
    lee.ok(
        "post",
        f"/v1/investigations/{new}/events",
        json={
            "occurred_at": "2026-09-23T11:00:00Z",
            "kind": "auth",
            "source": {"type": "ip", "value": "10.4.3.41"},
            "target": {"type": "ip", "value": "10.4.3.22"},
            "description_analyst": "RDP logon to WKS-HR-02",
        },
    )
    adj = lee.ok("get", f"/v1/investigations/{new}/adjacent")
    top = next(a for a in adj if a["investigation"]["id"] == b2.id)
    assert top["score"] >= 3
    assert [s["label"] for s in top["shared_systems"]] == ["WKS-HR-02"]
    cards = lee.ok("get", f"/v1/investigations/{new}/cards")
    overlap = [c for c in cards if c["meta"].get("type") == "deconfliction"]
    assert overlap and overlap[0]["meta"]["match_id"] == b2.id and "WKS-HR-02" in overlap[0]["body"]
    # a second event on the same machine does not repeat the card
    lee.ok(
        "post",
        f"/v1/investigations/{new}/events",
        json={
            "occurred_at": "2026-09-23T11:05:00Z",
            "kind": "execution",
            "target": {"type": "host", "value": "WKS-HR-02"},
            "description_analyst": "whoami",
        },
    )
    cards = lee.ok("get", f"/v1/investigations/{new}/cards")
    assert len([c for c in cards if c["meta"].get("type") == "deconfliction" and c["meta"]["match_id"] == b2.id]) == 1
    assert lee.ok("get", f"/v1/investigations/{new}")["adjacent_count"] >= 1
    # peek shows only the overlap
    peek = lee.ok("get", f"/v1/investigations/{new}/adjacent/{b2.id}/peek")
    assert peek["events"] and all(
        "WKS-HR-02" in (e["target"] or {}).get("label", "") or "WKS-HR-02" in (e["source"] or {}).get("label", "")
        for e in peek["events"]
    )
    assert any("WKS-HR-02" in c["body"] for c in peek["cards"])


def test_scores_iocs_above_plain_observables_and_skips_common(demo, client_for):
    lee, ivy = client_for("lee"), client_for("ivy")
    ws = demo["ws"]["blue-1"].id
    a = new_board(lee, ws, title="A", complete=False)["id"]
    b = new_board(lee, ws, title="B", host="WKS-FIN-03", complete=False)["id"]
    c = new_board(lee, ws, title="C", host="WKS-OPS-11", complete=False)["id"]
    for inv in (a, b):
        lee.ok(
            "post",
            f"/v1/investigations/{inv}/observables",
            json={"type": "hash", "value": "0cc175b9c0f1b6a831c399e269772661"},
        )
    for inv in (a, c):
        lee.ok("post", f"/v1/investigations/{inv}/observables", json={"type": "domain", "value": "rare-cdn.example"})
    dom = next(o for o in lee.ok("get", f"/v1/investigations/{a}/observables") if o["value"] == "rare-cdn.example")
    ivy.ok("post", f"/v1/observables/{dom['id']}/ioc", json={"action": "yes"})
    adj = {x["investigation"]["id"]: x for x in lee.ok("get", f"/v1/investigations/{a}/adjacent")}
    assert adj[c]["score"] == 2 and adj[b]["score"] == 1  # a shared IOC outweighs a plain hash
    lee.ok("patch", f"/v1/observables/{dom['id']}", json={"common": True})
    adj = {x["investigation"]["id"]: x for x in lee.ok("get", f"/v1/investigations/{a}/adjacent")}
    assert c not in adj  # muted values never count


def test_consolidate_moves_everything_and_links(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    keep = new_board(lee, ws, title="Survivor")
    dup = new_board(lee, ws, title="Duplicate", host="WKS-FIN-03", ip="198.51.100.97")
    lee.ok("patch", f"/v1/investigations/{dup['id']}", json={"summary": "The duplicate's own summary."})
    out = lee.ok("post", f"/v1/investigations/{dup['id']}/merge", json={"into_id": keep["id"]})
    assert out["into"] == keep["id"]
    obs = {o["value"] for o in lee.ok("get", f"/v1/investigations/{keep['id']}/observables")}
    assert {"WKS-FIN-03", "198.51.100.97", "WKS-OPS-11"} <= obs
    events = lee.ok("get", f"/v1/investigations/{keep['id']}/events")
    assert {e["id"] for e in events} >= {keep["event"]["id"], dup["event"]["id"]}
    merge_card = next(
        c for c in lee.ok("get", f"/v1/investigations/{keep['id']}/cards") if c["meta"].get("type") == "merge"
    )
    assert "The duplicate's own summary." in merge_card["body"]
    # the duplicate's TTP draft moved and is flagged as a likely duplicate of the survivor's
    ttps = lee.ok("get", f"/v1/investigations/{keep['id']}/ttp-reports")
    assert {t["id"] for t in ttps} == {keep["ttp"]["id"], dup["ttp"]["id"]}
    assert out["ttp_reports_moved"] == 1
    chart = lee.ok("get", f"/v1/workspaces/{ws}/chart")
    assert dup["id"] not in {b["id"] for b in chart["boards"]}


# ---- adjacency, overlap cards, peek and cross-team overlaps on a small organization (SPEC 4.6) ----

HASH = "0cc175b9c0f1b6a831c399e269772661"


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


def _board(org: SmallOrg, title: str) -> str:
    return str(
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": title})["investigation"]["id"]
    )


def _tag(org: SmallOrg, inv_id: str, type_: str, value: str, **extra: Any) -> Any:
    body = {"type": type_, "value": value, **extra}
    return org.lead.ok("post", f"/v1/investigations/{inv_id}/observables", json=body)


def _overlap_cards(org: SmallOrg, inv_id: str) -> list[Any]:
    cards = org.lead.ok("get", f"/v1/investigations/{inv_id}/cards")
    return [c for c in cards if c["meta"].get("type") == "deconfliction"]


def test_draft_and_closed_boards_are_adjacent_merged_ones_are_not(org):
    board, closed, merged = _board(org, "A"), _board(org, "Closed"), _board(org, "Merged")
    intake = {"payload": {"title": "D", "observables": [{"type": "hash", "value": HASH}]}}
    draft = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/intake", json=intake)["id"]
    for inv in (closed, merged, board):
        _tag(org, inv, "hash", HASH)
    org.lead.ok("post", f"/v1/investigations/{closed}/close", json={})
    org.lead.ok("post", f"/v1/investigations/{merged}/merge", json={"into_id": closed})

    adjacent = org.lead.ok("get", f"/v1/investigations/{board}/adjacent")

    assert {x["investigation"]["id"] for x in adjacent} == {closed, draft}


def test_a_candidate_ioc_scores_as_an_ioc(org):
    a, b = _board(org, "A"), _board(org, "B")
    for inv in (a, b):
        _tag(org, inv, "domain", "rare-cdn.example", ioc=True)

    [adjacent] = org.lead.ok("get", f"/v1/investigations/{a}/adjacent")

    assert (adjacent["score"], adjacent["shared_observables"][0]["ioc"]) == (2, "candidate")


def test_a_shared_systems_identifier_is_not_counted_again(org):
    a, b = _board(org, "A"), _board(org, "B")
    for inv in (a, b):
        body = {"kind": "connection", "target": {"type": "ip", "value": "198.51.100.7"}, "description_analyst": "x"}
        org.lead.ok("post", f"/v1/investigations/{inv}/events", json=body)  # also confirms the address

    [adjacent] = org.lead.ok("get", f"/v1/investigations/{a}/adjacent")

    assert (adjacent["score"], [s["label"] for s in adjacent["shared_systems"]], adjacent["shared_observables"]) == (
        3,
        ["198.51.100.7"],
        [],
    )


def test_peek_cuts_each_card_to_600_characters(org):
    a, b = _board(org, "A"), _board(org, "B")
    _tag(org, a, "hash", HASH)
    org.lead.ok("post", f"/v1/investigations/{b}/cards", json={"body": f"{HASH} " + "y" * 900})
    _tag(org, b, "hash", HASH)

    peek = org.lead.ok("get", f"/v1/investigations/{a}/adjacent/{b}/peek")

    assert [len(c["body"]) for c in peek["cards"]] == [600]


def test_a_linked_board_gets_no_overlap_card(org):
    a, b = _board(org, "A"), _board(org, "B")
    org.lead.ok("post", f"/v1/investigations/{a}/links", json={"to_id": b, "relation": "related"})
    _tag(org, b, "hash", HASH)

    _tag(org, a, "hash", HASH)

    assert _overlap_cards(org, a) == []


def test_a_value_a_ttp_report_confirms_posts_no_overlap_card(org):
    a = new_board(org.lead, org.ws_id, title="A")
    b = _board(org, "B")
    _tag(org, b, "hash", HASH)

    org.lead.ok("post", f"/v1/ttp-reports/{a['ttp']['id']}/observables", json={"type": "hash", "value": HASH})

    assert [c for c in _overlap_cards(org, a["id"]) if c["meta"]["match_id"] == b] == []


def test_intel_sees_values_two_teams_share_but_not_common_or_plain_ones(org):
    ws2 = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])
    boards = [
        (org.lead, _board(org, "A")),
        (lead2, lead2.ok("post", f"/v1/workspaces/{ws2}/investigations", json={"title": "B"})["investigation"]["id"]),
    ]
    for c, inv in boards:
        for type_, value in (("ip", "198.51.100.7"), ("file", "evil.dll"), ("ip", "198.51.100.8")):
            c.ok("post", f"/v1/investigations/{inv}/observables", json={"type": type_, "value": value})
    common = next(
        o for o in lead2.ok("get", f"/v1/investigations/{boards[1][1]}/observables") if o["value"] == "198.51.100.8"
    )
    lead2.ok("patch", f"/v1/observables/{common['id']}", json={"common": True})

    rows = {r["value"]: r for r in org.intel_lead.ok("get", "/v1/intel/overlaps")}

    assert set(rows) == {"198.51.100.7"}
    assert {w["name"] for w in rows["198.51.100.7"]["workspaces"]} == {"Other WS", "Second team"}
