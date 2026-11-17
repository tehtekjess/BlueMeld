"""TTP authoring during an investigation: report as TTP from selected events and
cards, autofill, candidate chips, field validation, numbering, technique hints, cross-board
citations, and systems."""

from __future__ import annotations

import pytest

from bluemeld.ttp import service as ttp_service

from conftest import inv_by_prefix
from helpers import SUGGESTED_EVENT_FIELDS, RivalFirst, new_board
from small_org import SmallOrg


def test_report_as_ttp_autofills_from_events_and_cards(demo, client_for):
    lee = client_for("lee")
    b1 = inv_by_prefix(demo, "Finance workstation")
    events = {e["kind"]: e for e in lee.ok("get", f"/v1/investigations/{b1.id}/events") if e["kind"] in {"movement"}}
    t = lee.ok(
        "post",
        f"/v1/investigations/{b1.id}/ttp-reports",
        json={"attack_id": "T1021.002", "event_ids": [events["movement"]["id"]]},
    )
    assert t["first_seen"] == events["movement"]["occurred_at"] and t["threat_actor"]["is_default"] is True
    roles = {(s["role"], s["label"]) for s in t["systems"]}
    assert roles == {("source", "WKS-FIN-07"), ("target", "FS-01")}
    assert t["systems"][0]["role_label"] in {"From", "To"}  # the template's labels
    fields = {f["key"]: f for f in t["fields"]}
    assert [v["value"] for v in fields["account"]["values"]] == ["CORP\\j.moreno"]  # the event's principal
    assert fields["support"]["satisfied"] and t["evidence"]
    assert t["title"] == "SMB/Windows Admin Shares on FS-01"
    # the Unknown actor is fine; confidence is the one required core item left
    assert {g["code"] for g in t["gaps"] if g["blocking"]} == {"core_confidence"}
    assert t["completeness"]["required_met"] == t["completeness"]["required_total"] - 1


def test_candidates_field_validation_and_template_values(demo, client_for):
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, ip="198.51.100.66")
    tid = b["ttp"]["id"]
    lee.ok("post", f"/v1/investigations/{b['id']}/observables", json={"type": "domain", "value": "evil-c2.example"})
    lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/observables",
        json={"type": "hash", "value": "d41d8cd98f00b204e9800998ecf8427e", "subtype": "ja3"},
    )
    t = lee.ok("get", f"/v1/ttp-reports/{tid}")
    assert {c["value"] for c in t["candidates"]["c2_domain"]} == {"evil-c2.example"}
    assert {c["value"] for c in t["candidates"]["tls_fingerprint"]} == {"d41d8cd98f00b204e9800998ecf8427e"}
    c = t["candidates"]["c2_domain"][0]
    t = lee.ok(
        "post",
        f"/v1/ttp-reports/{tid}/observables",
        json={"observable_id": c["observable_id"], "field_key": "c2_domain"},
    )
    assert [v["value"] for v in next(f for f in t["fields"] if f["key"] == "c2_domain")["values"]] == [
        "evil-c2.example"
    ]
    # a field takes only its types, and only template fields exist
    assert (
        lee.post(
            f"/v1/ttp-reports/{tid}/observables", json={"observable_id": c["observable_id"], "field_key": "c2_ip"}
        ).status_code
        == 422
    )
    assert (
        lee.post(
            f"/v1/ttp-reports/{tid}/observables", json={"observable_id": c["observable_id"], "field_key": "nope"}
        ).status_code
        == 422
    )
    assert (
        lee.patch(f"/v1/ttp-reports/{tid}", json={"template_values": {"beacon_interval": "sixty"}}).status_code == 422
    )
    assert lee.patch(f"/v1/ttp-reports/{tid}", json={"template_values": {"c2_domain": "x"}}).status_code == 422
    assert (
        lee.ok("patch", f"/v1/ttp-reports/{tid}", json={"template_values": {"beacon_interval": "60"}})[
            "template_values"
        ]["beacon_interval"]
        == 60
    )
    # tagging with the IOC flag from the drawer makes a candidate for the Fusion cell
    t = lee.ok(
        "post",
        f"/v1/ttp-reports/{tid}/observables",
        json={
            "type": "user_agent",
            "value": "Mozilla/5.0 (compatible; beacon)",
            "field_key": "user_agent",
            "ioc": True,
        },
    )
    ua = next(o for o in t["observables"] if o["field_key"] == "user_agent")
    assert ua["ioc"] == "candidate" and ua["field_label"] == "User agent"
    # changing the technique re-resolves the form; the old field's value falls back to support
    t = lee.ok("patch", f"/v1/ttp-reports/{tid}", json={"attack_id": "T1573"})
    assert "c2_domain" not in {f["key"] for f in t["fields"]} and "tls_fingerprint" in {f["key"] for f in t["fields"]}
    assert lee.patch(f"/v1/ttp-reports/{tid}", json={"tactic": "impact"}).status_code == 422


def test_numbering_is_per_workspace_and_hints_follow_the_coach_mode(demo, db, client_for):
    lee, bob, admin = client_for("lee"), client_for("bob"), client_for("admin")
    a = new_board(lee, demo["ws"]["blue-1"].id)
    b = new_board(bob, demo["ws"]["blue-2"].id)
    assert a["ttp"]["key"].startswith("BLUE1-T") and b["ttp"]["key"] == "BLUE2-T1"  # counts never leak between teams
    b1 = inv_by_prefix(demo, "Finance workstation")
    # the demo runs the coach in training mode: no technique suggestions
    assert lee.ok("get", f"/v1/investigations/{b1.id}/technique-hints") == []
    admin.ok("put", "/v1/admin/organization", json={"coach_mode": "guided"})
    hints = {h["attack_id"] for h in lee.ok("get", f"/v1/investigations/{b1.id}/technique-hints")}
    assert {"T1059.001", "T1021.002", "T1560.001", "T1048", "T1087.002"} <= hints


def test_technique_hints_carry_their_tactics(demo, client_for):
    """Defect 26: a hint had no tactics, so picking one for a multi-tactic technique made a
    report with no tactic. Hints now carry the technique's tactics."""
    lee, admin = client_for("lee"), client_for("admin")
    admin.ok("put", "/v1/admin/organization", json={"coach_mode": "guided"})
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    card = lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/cards",
        json={"body": "schtasks /create /tn UpdateCheck /tr upd.exe on WKS-HR-02", "kind": "excerpt"},
    )
    hints = {
        h["attack_id"]: h for h in lee.ok("get", f"/v1/investigations/{b['id']}/technique-hints?card_ids={card['id']}")
    }
    tech = lee.ok("get", "/v1/techniques/T1053.005")
    assert len(tech["tactics"]) > 1 and hints["T1053.005"]["tactics"] == tech["tactics"]


def test_cite_an_event_from_an_adjacent_board_and_set_systems(demo, client_for):
    lee, bob = client_for("lee"), client_for("bob")
    b2 = inv_by_prefix(demo, "Suspicious scheduled task")
    b6 = inv_by_prefix(demo, "RDP from an operations workstation")
    rdp = lee.ok("get", f"/v1/investigations/{b6.id}/events")[0]
    ttp = lee.ok("get", f"/v1/investigations/{b2.id}/ttp-reports")[0]
    t = lee.ok("post", f"/v1/ttp-reports/{ttp['id']}/events", json={"id": rdp["id"]})
    assert {i["title"] for i in t["investigations"]} >= {
        "Suspicious scheduled task on WKS-HR-02",
        "RDP from an operations workstation to WKS-HR-02",
    }
    assert t["first_seen"] == rdp["occurred_at"]  # the earlier event widens the time range
    # the other team's events are never citable
    other = bob.ok("post", f"/v1/workspaces/{demo['ws']['blue-2'].id}/investigations", json={"title": "x"})[
        "investigation"
    ]["id"]
    ev = bob.ok(
        "post",
        f"/v1/investigations/{other}/events",
        json={"occurred_at": "2026-09-24T10:00:00Z", "kind": "other", "description_analyst": "y"},
    )
    assert lee.post(f"/v1/ttp-reports/{ttp['id']}/events", json={"id": ev["id"]}).status_code == 422
    t = lee.ok(
        "put",
        f"/v1/ttp-reports/{ttp['id']}/systems",
        json={
            "systems": [
                {"type": "ip", "value": "10.4.3.41", "role": "source"},
                {"type": "host", "value": "WKS-HR-02", "role": "target"},
                {"type": "host", "value": "WKS-HR-02", "role": "target"},
            ]
        },
    )
    assert sorted((s["role"], s["label"]) for s in t["systems"]) == [("source", "WKS-OPS-11"), ("target", "WKS-HR-02")]
    assert (
        lee.put(
            f"/v1/ttp-reports/{ttp['id']}/systems", json={"systems": [{"type": "host", "value": "X", "role": "victim"}]}
        ).status_code
        == 422
    )


def test_report_from_an_email_event_alone_fills_sender_and_recipients(demo, client_for):
    """The walkthrough path: paste an email, make its delivery event, Report as TTP from the
    event only. The card behind the event supplies the From:/To: context."""
    lee = client_for("lee")
    b = lee.ok("post", f"/v1/workspaces/{demo['ws']['blue-1'].id}/investigations", json={"title": "Phishing link"})[
        "investigation"
    ]["id"]
    body = (
        "Date: 2026-09-25T08:41:12Z\nFrom: Accounts Payable <ap@invoice-settlement.example>\nTo: r.chen@corp.example\n"
        "Subject: Remittance advice 88213\nPlease review https://invoice-settlement.example/remit?id=88213 before noon."
    )
    card = lee.ok("post", f"/v1/investigations/{b}/cards", json={"body": body, "kind": "excerpt"})
    s = lee.ok("post", f"/v1/investigations/{b}/events/suggest", json={"card_id": card["id"]})[0]
    assert s["kind"] == "delivery"
    ev = lee.ok(
        "post",
        f"/v1/investigations/{b}/events",
        json={
            **{k: s[k] for k in (*SUGGESTED_EVENT_FIELDS, "observables")},
            "card_id": card["id"],
        },
    )
    t = lee.ok("post", f"/v1/investigations/{b}/ttp-reports", json={"attack_id": "T1566.002", "event_ids": [ev["id"]]})
    filed = {o["field_key"]: o["value"] for o in t["observables"] if o["field_key"]}
    # one field per observable: the sender is not also a recipient
    assert sorted(o["field_key"] for o in t["observables"] if o["value"] == "ap@invoice-settlement.example") == [
        "sender"
    ]
    assert filed.get("sender") == "ap@invoice-settlement.example", t["observables"]
    assert filed.get("recipients") == "r.chen@corp.example"
    assert filed.get("link") == "https://invoice-settlement.example/remit?id=88213"
    assert not any(g["code"] in {"field:sender", "field:recipients", "field:link"} for g in t["gaps"] if g["blocking"])


@pytest.mark.regression
def test_two_reports_drafted_at_the_same_instant_get_their_own_numbers(app, db, monkeypatch):
    """Regression (found while fixing SPEC A.1 #1): two TTP reports drafted in one workspace at the
    same instant took the same number, and the second failed with a 500 on the unique number. The
    rival's request runs as this one takes its number: between reading the counter and writing it."""
    org = SmallOrg(app, db)
    inv = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})["investigation"]
    url = f"/v1/investigations/{inv['id']}/ttp-reports"
    first = org.lead.ok("post", url, json={})
    rival = RivalFirst(ttp_service.next_ttp_number, lambda: org.lead.post(url, json={}))
    monkeypatch.setattr(ttp_service, "next_ttp_number", rival)

    mine = org.lead.post(url, json={})

    theirs = rival.rival_response
    assert (mine.status_code, theirs.status_code) == (201, 201)
    assert [first["number"], theirs.json()["number"], mine.json()["number"]] == [1, 2, 3]


# ---- what the team may write, and how much is kept (SPEC 1.3, 6.1) -------------------------------

TTP_TITLE_LIMIT, TTP_TEXT_LIMIT = 300, 20_000


def test_a_reports_title_is_kept_to_300_characters(app, db):
    org = SmallOrg(app, db)
    board = new_board(org.lead, org.ws_id, complete=False)

    report = org.lead.ok(
        "post", f"/v1/investigations/{board['id']}/ttp-reports", json={"title": "t" * (TTP_TITLE_LIMIT + 1)}
    )

    assert len(report["title"]) == TTP_TITLE_LIMIT


def test_a_reports_behavior_is_kept_to_20000_characters(app, db):
    org = SmallOrg(app, db)
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]

    org.lead.ok("patch", f"/v1/ttp-reports/{ttp}", json={"behavior": "b" * (TTP_TEXT_LIMIT + 1)})

    assert len(org.lead.ok("get", f"/v1/ttp-reports/{ttp}")["behavior"]) == TTP_TEXT_LIMIT


def test_the_team_cannot_edit_the_intel_zone(app, db):
    org = SmallOrg(app, db)
    ttp = new_board(org.lead, org.ws_id)["ttp"]["id"]

    r = org.lead.patch(f"/v1/ttp-reports/{ttp}", json={"intel_assessment": "Ours"})

    assert (r.status_code, r.json()["detail"]) == (403, "You can't edit these fields at this stage: intel_assessment")
