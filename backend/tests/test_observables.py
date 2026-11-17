"""Observables: the tag menu's confirm with a card span, manual
chips surviving edits, IOC vetting in both organization modes, relations, the known index."""

from __future__ import annotations

from typing import Any

import pytest

from conftest import inv_by_prefix
from helpers import new_board
from small_org import SmallOrg

MAIL = (
    "From: Accounts <billing@invoices-portal.example>\n"
    "To: j.moreno@corp.example\n"
    "Subject: Invoice 4471 overdue\n"
    "Please review the attached statement. ja3 d41d8cd98f00b204e9800998ecf8427e\n"
)


def test_tag_a_span_and_keep_it_through_edits(demo, client_for):
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    card = lee.ok("post", f"/v1/investigations/{b['id']}/cards", json={"body": MAIL, "kind": "note"})
    auto = {(c["type"], c["subtype"], c["value"]) for c in card["chips"]}
    assert ("email_subject", "subject", "Invoice 4471 overdue") in auto
    assert ("hash", "ja3", "d41d8cd98f00b204e9800998ecf8427e") in auto  # the hash after "ja3" is a JA3
    # tag a span the extractor did not chip: "attached statement"
    start = MAIL.index("attached statement")
    tagged = lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/observables",
        json={
            "type": "file",
            "subtype": "filename",
            "value": "attached statement",
            "card_id": card["id"],
            "start": start,
            "end": start + len("attached statement"),
        },
    )
    assert tagged["type"] == "file" and tagged["mark"] == "observed"
    cards = lee.ok("get", f"/v1/investigations/{b['id']}/cards")
    chip = next(
        c for c in next(x for x in cards if x["id"] == card["id"])["chips"] if c["value"] == "attached statement"
    )
    assert chip["source"] == "manual" and chip["confirmed"]
    # editing the card re-extracts automatic chips but keeps the manual one, moved with its text
    lee.ok("delete", f"/v1/cards/{card['id']}/lock")
    edited = lee.ok("patch", f"/v1/cards/{card['id']}", json={"body": "FWD: " + MAIL})
    chip = next(c for c in edited["chips"] if c["value"] == "attached statement")
    assert edited["body"][chip["start"] : chip["end"]] == "attached statement"
    # a span outside the card is refused
    assert (
        lee.post(
            f"/v1/investigations/{b['id']}/observables",
            json={"type": "ip", "value": "1.2.3.4", "card_id": card["id"], "start": 5000, "end": 5010},
        ).status_code
        == 422
    )
    # reclassifying a subtype (md5 -> ja3 style correction) is the same gesture
    obs = next(
        o for o in lee.ok("get", f"/v1/investigations/{b['id']}/observables") if o["value"] == "attached statement"
    )
    lee.ok("patch", f"/v1/investigations/{b['id']}/observables/{obs['id']}", json={"subtype": "path"})
    assert (
        next(o for o in lee.ok("get", f"/v1/investigations/{b['id']}/observables") if o["id"] == obs["id"])["subtype"]
        == "path"
    )
    assert (
        lee.post(
            f"/v1/investigations/{b['id']}/observables", json={"type": "timestamp", "value": "2026-09-21T14:03:12Z"}
        ).status_code
        == 422
    )


def test_ioc_fusion_confirms_mode(demo, client_for):
    lee, ivy = client_for("lee"), client_for("ivy")
    b = new_board(lee, demo["ws"]["blue-1"].id, ip="198.51.100.77")
    obs = next(o for o in lee.ok("get", f"/v1/investigations/{b['id']}/observables") if o["value"] == "198.51.100.77")
    # a hunter's flag makes a candidate for the Fusion cell
    assert lee.ok("post", f"/v1/observables/{obs['id']}/ioc", json={"action": "flag"})["ioc"] == "candidate"
    assert any(o["id"] == obs["id"] for o in ivy.ok("get", "/v1/intel/iocs?state=candidate"))
    assert lee.post(f"/v1/observables/{obs['id']}/ioc", json={"action": "yes"}).status_code == 403
    assert (
        ivy.ok("post", f"/v1/observables/{obs['id']}/ioc", json={"action": "yes", "note": "C2 per sandbox"})["ioc"]
        == "yes"
    )
    # the hunter cannot clear Intel's decision; Intel can
    assert lee.post(f"/v1/observables/{obs['id']}/ioc", json={"action": "unflag"}).status_code == 403
    assert ivy.ok("post", f"/v1/observables/{obs['id']}/ioc", json={"action": "no"})["ioc"] == "no"
    # once Intel has decided, the team can't flag it again either (defect 66); Intel can
    assert lee.post(f"/v1/observables/{obs['id']}/ioc", json={"action": "flag"}).status_code == 403
    assert ivy.ok("post", f"/v1/observables/{obs['id']}/ioc", json={"action": "unassessed"})["ioc"] == "unassessed"
    assert lee.ok("post", f"/v1/observables/{obs['id']}/ioc", json={"action": "flag"})["ioc"] == "candidate"
    # Intel can mark an IOC nobody flagged
    host = next(o for o in lee.ok("get", f"/v1/investigations/{b['id']}/observables") if o["type"] == "host")
    assert ivy.ok("post", f"/v1/observables/{host['id']}/ioc", json={"action": "yes"})["ioc"] == "yes"
    assert client_for("bob").post(f"/v1/observables/{obs['id']}/ioc", json={"action": "flag"}).status_code == 404


def test_intel_can_clear_the_ioc_note(demo, client_for):
    """Defect 33: an explicit empty note clears the IOC note; an omitted one keeps it, and a
    team flag never wipes Intel's note."""
    lee, ivy = client_for("lee"), client_for("ivy")
    b = new_board(lee, demo["ws"]["blue-1"].id, ip="198.51.100.81")
    obs = next(o for o in lee.ok("get", f"/v1/investigations/{b['id']}/observables") if o["value"] == "198.51.100.81")
    url = f"/v1/observables/{obs['id']}/ioc"
    assert ivy.ok("post", url, json={"action": "yes", "note": "C2 per sandbox"})["ioc_note"] == "C2 per sandbox"
    assert ivy.ok("post", url, json={"action": "yes"})["ioc_note"] == "C2 per sandbox"  # omitted: kept
    assert ivy.ok("post", url, json={"action": "no", "note": "  "})["ioc_note"] == ""  # explicit empty: cleared
    ivy.ok("post", url, json={"action": "no", "note": "Shared CDN; benign"})
    assert ivy.ok("post", url, json={"action": "unassessed"})["ioc_note"] == "Shared CDN; benign"
    assert (
        lee.ok("post", url, json={"action": "flag", "note": ""})["ioc_note"] == "Shared CDN; benign"
    )  # the team's empty note keeps Intel's


def test_ioc_review_cell_mode(demo, client_for):
    admin, lee, ivy = client_for("admin"), client_for("lee"), client_for("ivy")
    admin.ok("put", "/v1/admin/organization", json={"settings": {"ioc_mode": "review_cell"}})
    b = new_board(lee, demo["ws"]["blue-1"].id, ip="198.51.100.78")
    obs = next(o for o in lee.ok("get", f"/v1/investigations/{b['id']}/observables") if o["value"] == "198.51.100.78")
    # with no mature fusion cell the team's flag counts at once, and Intel can remove it
    assert lee.ok("post", f"/v1/observables/{obs['id']}/ioc", json={"action": "flag"})["ioc"] == "yes"
    assert lee.ok("post", f"/v1/observables/{obs['id']}/ioc", json={"action": "unflag"})["ioc"] == "unassessed"
    lee.ok("post", f"/v1/observables/{obs['id']}/ioc", json={"action": "flag"})
    assert ivy.ok("post", f"/v1/observables/{obs['id']}/ioc", json={"action": "no"})["ioc"] == "no"


def test_intel_ioc_decision_is_theirs_to_change(demo, client_for):
    """Defect 66 (decision): once the Intel cell says yes or no, the team can't flag or unflag
    the value from the tag menu or the Observables tab; tagging it still works."""
    lee, ivy = client_for("lee"), client_for("ivy")
    b = new_board(lee, demo["ws"]["blue-1"].id, ip="198.51.100.81")
    obs = next(o for o in lee.ok("get", f"/v1/investigations/{b['id']}/observables") if o["value"] == "198.51.100.81")
    msg = "The Fusion cell set this IOC decision; ask them to change it"  # the demo's label for the Intel cell
    for decision in ("yes", "no"):
        ivy.ok("post", f"/v1/observables/{obs['id']}/ioc", json={"action": decision})
        for action in ("flag", "unflag", "unassessed"):
            r = lee.post(f"/v1/observables/{obs['id']}/ioc", json={"action": action})
            assert r.status_code == 403 and r.json()["detail"] == msg, (decision, action)
        # the tag menu's "flag as IOC" on another board tags the value and leaves Intel's decision
        other = new_board(lee, demo["ws"]["blue-1"].id, title="Other", complete=False)
        tagged = lee.ok(
            "post",
            f"/v1/investigations/{other['id']}/observables",
            json={"type": "ip", "value": "198.51.100.81", "ioc": True},
        )
        assert tagged["ioc"] == decision and tagged["ioc_by_role"] == "intel"


def test_tag_with_ioc_flag_and_relations_and_index(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    b = new_board(lee, ws, complete=False)
    d = lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/observables",
        json={"type": "domain", "value": "evil-update[.]example", "ioc": True},
    )
    assert d["value"] == "evil-update.example" and d["ioc"] == "candidate"
    ip = lee.ok("post", f"/v1/investigations/{b['id']}/observables", json={"type": "ip", "value": "198.51.100.79"})
    lee.ok("post", f"/v1/observables/{d['id']}/relations", json={"to_id": ip["id"], "verb": "resolves_to"})
    assert lee.post(f"/v1/observables/{d['id']}/relations", json={"to_id": ip["id"], "verb": "owns"}).status_code == 422
    detail = lee.ok("get", f"/v1/observables/{d['id']}")
    assert (
        detail["relations"][0]["verb"] == "resolves_to" and detail["relations"][0]["other"]["value"] == "198.51.100.79"
    )
    assert any(i["id"] == b["id"] for i in detail["investigations"])
    index = lee.ok("get", f"/v1/workspaces/{ws}/observables/index")["items"]
    assert ["domain", "fqdn", "evil-update.example"] in index
    got = lee.ok("post", "/v1/observable-classify", json={"text": "evil-update.example", "workspace_id": ws})[
        "candidates"
    ]
    assert got[0]["type"] == "domain" and got[0]["score"] >= 110  # the known-value boost
    # a lead can mute a noisy value for adjacency
    assert client_for("alice").patch(f"/v1/observables/{ip['id']}", json={"common": True}).status_code == 403
    assert lee.ok("patch", f"/v1/observables/{ip['id']}", json={"common": True})["common"] is True


def test_bulletin_from_boards_carries_only_iocs(demo, client_for):
    ivy = client_for("ivy")
    b1 = inv_by_prefix(demo, "Finance workstation")
    ttps = ivy.ok("get", f"/v1/investigations/{b1.id}/ttp-reports")
    draft = ivy.ok("post", "/v1/intel/bulletins/from-ttp-reports", json={"ttp_report_ids": [t["id"] for t in ttps]})
    values = {i["value"] for i in draft["indicators"]}
    assert {"203.0.113.44", "cdn-update-service.net"} <= values
    assert (
        "powershell.exe" not in values and "WKS-FIN-07" not in values
    )  # observables that are not IOCs stay in the cell


def test_nested_tag_keeps_the_enclosing_chip_and_a_retype_replaces_it(demo, client_for):
    lee = client_for("lee")
    b = lee.ok("post", f"/v1/workspaces/{demo['ws']['blue-1'].id}/investigations", json={"title": "Nested spans"})[
        "investigation"
    ]["id"]
    body = "From: Accounts <ap@invoice-settlement.example> hash d41d8cd98f00b204e9800998ecf8427e"
    card = lee.ok("post", f"/v1/investigations/{b}/cards", json={"body": body, "kind": "excerpt"})
    s = body.index("invoice-settlement.example")
    lee.ok(
        "post",
        f"/v1/investigations/{b}/observables",
        json={
            "type": "domain",
            "value": "invoice-settlement.example",
            "card_id": card["id"],
            "start": s,
            "end": s + len("invoice-settlement.example"),
        },
    )
    h = body.index("d41d8")
    lee.ok(
        "post",
        f"/v1/investigations/{b}/observables",
        json={
            "type": "hash",
            "subtype": "ja3",
            "value": body[h : h + 32],
            "card_id": card["id"],
            "start": h,
            "end": h + 32,
        },
    )
    chips = {
        (c["type"], c["subtype"], c["value"], c["source"])
        for c in next(c for c in lee.ok("get", f"/v1/investigations/{b}/cards") if c["id"] == card["id"])["chips"]
    }
    assert ("email", "address", "ap@invoice-settlement.example", "auto") in chips  # nested: both stay
    assert ("domain", "fqdn", "invoice-settlement.example", "manual") in chips
    assert {c for c in chips if c[0] == "hash"} == {
        ("hash", "ja3", "d41d8cd98f00b204e9800998ecf8427e", "manual")
    }  # retyped: the auto md5 is gone


# ---- IP values ------------------------------------------------------------------------------


@pytest.fixture
def board(app, db) -> tuple[SmallOrg, str]:
    """A small organization and a board of its team."""
    org = SmallOrg(app, db)
    inv = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Odd outbound traffic"})
    return org, inv["investigation"]["id"]


def _tag(board: tuple[SmallOrg, str], value: str) -> Any:
    org, inv_id = board
    return org.lead.post(f"/v1/investigations/{inv_id}/observables", json={"type": "ip", "value": value})


def _stored(board: tuple[SmallOrg, str]) -> list[str]:
    org, inv_id = board
    return [o["value"] for o in org.lead.ok("get", f"/v1/investigations/{inv_id}/observables")]


@pytest.mark.regression
@pytest.mark.parametrize(
    "value",
    ["10.4.2.300", "010.4.2.1", "10.4.2", "10.4.2.0/33", "10.4.2.0/255.255.255.0", "2001:db8::1::1", "2001:db8::/129"],
    ids=["octet-300", "leading-zero", "three-octets", "prefix-33", "netmask", "two-double-colons", "prefix-129"],
)
def test_an_ip_that_is_not_an_address_or_a_range_is_refused(board, value):
    """Regression (known defects, "Validation"): the observables API accepted "ip" values that
    are not addresses, such as 10.4.2.300."""
    r = _tag(board, value)

    assert (r.status_code, r.json()["detail"]) == (422, f"{value} is not an IPv4 or IPv6 address, or a CIDR range")
    assert _stored(board) == []


@pytest.mark.parametrize(
    ("value", "stored"),
    [
        ("10.4.2.17", "10.4.2.17"),
        ("10[.]4[.]2[.]17", "10.4.2.17"),
        ("10.4.2.7/24", "10.4.2.0/24"),
        ("2001:DB8:0:0:0:0:0:1", "2001:db8::1"),
        ("2001:db8::1/64", "2001:db8::/64"),
    ],
    ids=["ipv4", "defanged", "ipv4-range", "ipv6-full", "ipv6-range"],
)
def test_an_address_or_a_range_is_stored_in_its_normal_form(board, value, stored):
    assert _tag(board, value).status_code < 300

    assert _stored(board) == [stored]


def test_a_system_cannot_be_named_by_an_ip_that_is_not_an_address(board):
    org, _ = board

    r = org.lead.post(
        f"/v1/workspaces/{org.ws_id}/systems",
        json={"label": "DC-9", "identifiers": [{"type": "ip", "value": "10.9.0.300"}]},
    )

    assert (r.status_code, r.json()["detail"]) == (422, "10.9.0.300 is not an IPv4 or IPv6 address, or a CIDR range")
    assert org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["nodes"] == []


def test_an_identifier_that_is_not_an_address_is_refused(board):
    org, _ = board
    s = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json={"label": "DC-9"})

    r = org.lead.post(f"/v1/systems/{s['id']}/identifiers", json={"type": "ip", "value": "10.9.0.300"})

    assert (r.status_code, r.json()["detail"]) == (422, "10.9.0.300 is not an IPv4 or IPv6 address, or a CIDR range")
    assert org.lead.ok("get", f"/v1/systems/{s['id']}")["identifiers"] == []


def test_an_event_endpoint_that_is_not_an_address_is_refused(board):
    org, inv_id = board
    event = {"kind": "connection", "target": {"type": "ip", "value": "10.4.2.300"}, "description_analyst": "x"}

    r = org.lead.post(f"/v1/investigations/{inv_id}/events", json=event)

    assert (r.status_code, r.json()["detail"]) == (422, "10.4.2.300 is not an IPv4 or IPv6 address, or a CIDR range")
    assert org.lead.ok("get", f"/v1/investigations/{inv_id}/events") == []
    assert org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["nodes"] == []


def test_a_value_of_1000_characters_is_tagged(board):
    org, inv_id = board

    org.lead.ok("post", f"/v1/investigations/{inv_id}/observables", json={"type": "file", "value": "a" * 1000})

    assert [len(o["value"]) for o in org.lead.ok("get", f"/v1/investigations/{inv_id}/observables")] == [1000]


def test_a_value_of_1001_characters_is_refused(board):
    org, inv_id = board

    r = org.lead.post(f"/v1/investigations/{inv_id}/observables", json={"type": "file", "value": "a" * 1001})

    assert (r.status_code, r.json()["detail"]) == (
        422,
        "The observable value is too long; the limit is 1,000 characters",
    )
    assert org.lead.ok("get", f"/v1/investigations/{inv_id}/observables") == []
