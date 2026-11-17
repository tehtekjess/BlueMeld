"""The pipeline for TTP reports: the template gate with waivers, Intel and
Management decisions, version numbering across returns and reopenings, recall, withdraw,
ownership zones, and the event freeze. External stages are in test_ttp_external_stages.py."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from sqlalchemy.orm import Session

from bluemeld.reports.models import ReviewGap

from conftest import UserClient, inv_by_prefix
from helpers import Board, fill_beacon_report, new_board, outbox, prepare_version, to_management
from small_org import SmallOrg

MAIL = (
    "From: Accounts <billing@invoices-portal.example>\n"
    "To: j.moreno@corp.example\n"
    "Subject: Invoice 4471 overdue\n"
    "Date: 2026-09-24T08:01:00Z\n"
    "Please review https://invoices-portal.example/view?id=4471 today.\n"
)


def status(c: UserClient, ttp_id: str) -> Any:
    return c.ok("get", f"/v1/ttp-reports/{ttp_id}")["status_label"]


def _phishing_report(lee: UserClient, board_id: str) -> Any:
    """Report as TTP a spearphishing link from the mail card and its delivery event; the mail's
    addresses and subject are confirmed, its URL is not."""
    card = lee.ok("post", f"/v1/investigations/{board_id}/cards", json={"body": MAIL, "kind": "excerpt"})
    for t, v in (
        ("email", "billing@invoices-portal.example"),
        ("email", "j.moreno@corp.example"),
        ("email_subject", "Invoice 4471 overdue"),
    ):
        lee.ok("post", f"/v1/investigations/{board_id}/observables", json={"type": t, "value": v})
    ev = lee.ok(
        "post",
        f"/v1/investigations/{board_id}/events",
        json={
            "occurred_at": "2026-09-24T08:01:00Z",
            "kind": "delivery",
            "target": {"type": "host", "value": "MAIL-01"},
            "description_analyst": "Phishing message delivered to j.moreno",
            "card_id": card["id"],
        },
    )
    return lee.ok(
        "post",
        f"/v1/investigations/{board_id}/ttp-reports",
        json={"attack_id": "T1566.002", "event_ids": [ev["id"]], "card_ids": [card["id"]], "confidence": "medium"},
    )


def test_gate_blocks_until_template_items_filled_or_waived(demo, client_for):
    lee, ivy = client_for("lee"), client_for("ivy")
    ws = demo["ws"]["blue-1"].id
    b = new_board(lee, ws, complete=False)
    empty = lee.ok("post", f"/v1/investigations/{b['id']}/ttp-reports", json={})
    r = lee.post(f"/v1/ttp-reports/{empty['id']}/submit")
    assert r.status_code == 409
    codes = {g["code"] for g in r.json()["detail"]["gaps"]}
    assert {
        "core_technique",
        "core_first_seen",
        "core_behavior",
        "core_confidence",
        "group:endpoint",
        "field:support",
    } <= codes
    # a spearphishing-link report is blocked until the link is filled or waived
    phish = _phishing_report(lee, b["id"])
    fields = {f["key"]: f for f in phish["fields"]}
    assert [v["value"] for v in fields["sender"]["values"]] == [
        "billing@invoices-portal.example"
    ]  # From: tells sender from recipient
    assert [v["value"] for v in fields["recipients"]["values"]] == ["j.moreno@corp.example"]
    assert [v["value"] for v in fields["subject"]["values"]] == ["Invoice 4471 overdue"]
    assert not fields["link"]["satisfied"] and fields["link"]["requirement"] == "required"
    r = lee.post(f"/v1/ttp-reports/{phish['id']}/submit")
    assert r.status_code == 409
    gap = next(g for g in r.json()["detail"]["gaps"] if g["code"] == "field:link")
    assert lee.post(f"/v1/ttp-reports/{phish['id']}/gaps/{gap['id']}/waive", json={"reason": " "}).status_code == 422
    # fill it from the card instead: the URL was never tagged, so tag it into the field
    lee.ok(
        "post",
        f"/v1/ttp-reports/{phish['id']}/observables",
        json={"type": "url", "value": "https://invoices-portal.example/view?id=4471", "field_key": "link"},
    )
    assert (
        status(lee, lee.ok("post", f"/v1/ttp-reports/{phish['id']}/submit")["id"])["label"]
        == "Under review: Fusion cell"
    )
    # the other report: waive what cannot be filled
    fill_beacon_report(lee, empty["id"])
    r = lee.post(f"/v1/ttp-reports/{empty['id']}/submit")
    for g in r.json()["detail"]["gaps"]:
        lee.ok(
            "post",
            f"/v1/ttp-reports/{empty['id']}/gaps/{g['id']}/waive",
            json={"reason": "NetFlow only; no packet capture"},
        )
    lee.ok("post", f"/v1/ttp-reports/{empty['id']}/submit")
    row = next(x for x in ivy.ok("get", "/v1/intel/queue") if x["id"] == empty["id"])
    assert row["waived_gaps"] >= 2 and row["workspace_name"] == "Blue team 1"


def test_the_technique_gap_is_never_waivable(demo, db, client_for):
    """Defect 68 (decision): "Pick the ATT&CK technique" can't be waived, so no report is
    submitted without a technique. The other core gaps keep their waivers."""
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    t = lee.ok("post", f"/v1/investigations/{b['id']}/ttp-reports", json={})
    live = {g["code"]: g for g in t["gaps"]}
    assert live["core_technique"]["waivable"] is False and live["core_behavior"]["waivable"] is True
    stored = {g["code"]: g for g in lee.ok("post", f"/v1/ttp-reports/{t['id']}/check")["stored_gaps"]}
    assert stored["core_technique"]["waivable"] is False and stored["core_first_seen"]["waivable"] is True
    r = lee.post(
        f"/v1/ttp-reports/{t['id']}/gaps/{stored['core_technique']['id']}/waive", json={"reason": "we don't know yet"}
    )
    assert r.status_code == 422 and "technique" in r.json()["detail"]
    # waive everything else: the report still can't go without a technique
    for g in stored.values():
        if g["waivable"]:
            lee.ok("post", f"/v1/ttp-reports/{t['id']}/gaps/{g['id']}/waive", json={"reason": "not available"})
    r = lee.post(f"/v1/ttp-reports/{t['id']}/submit")
    assert r.status_code == 409 and [g["code"] for g in r.json()["detail"]["gaps"]] == ["core_technique"]
    # a waiver stored on it by an older build doesn't let it through either
    g = db.get(ReviewGap, stored["core_technique"]["id"])
    g.waived, g.waiver_reason = True, "old waiver"
    db.commit()
    assert lee.post(f"/v1/ttp-reports/{t['id']}/submit").status_code == 409


def test_stored_gaps_close_when_an_edit_fills_them(demo, client_for):
    """New defect A: after a failed Submit stored the gaps, filling an item left its stored gap
    open, so the drawer kept saying "Not submitted: fill or waive the 1 required item below"."""
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    t = lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/ttp-reports",
        json={"attack_id": "T1071.001", "event_ids": [b["event"]["id"]], "card_ids": [b["card"]["id"]]},
    )
    r = lee.post(f"/v1/ttp-reports/{t['id']}/submit")
    assert r.status_code == 409 and [g["code"] for g in r.json()["detail"]["gaps"]] == ["core_confidence"]
    assert [g["code"] for g in lee.ok("get", f"/v1/ttp-reports/{t['id']}/gaps") if g["blocking"]] == ["core_confidence"]
    after = lee.ok("patch", f"/v1/ttp-reports/{t['id']}", json={"confidence": "high"})
    assert not [g for g in after["stored_gaps"] if g["code"] == "core_confidence"]
    assert not [g for g in lee.ok("get", f"/v1/ttp-reports/{t['id']}/gaps") if g["code"] == "core_confidence"]
    # clearing it again shows it as a live gap (Check stores it again)
    assert any(
        g["code"] == "core_confidence"
        for g in lee.ok("patch", f"/v1/ttp-reports/{t['id']}", json={"confidence": None})["gaps"]
    )
    lee.ok("patch", f"/v1/ttp-reports/{t['id']}", json={"confidence": "high"})
    assert lee.ok("post", f"/v1/ttp-reports/{t['id']}/submit")["raw_status"] == "submitted"


def _first_version_accepted(db: Session, client_for: Callable[[str], UserClient], b: Board) -> str:
    """Submit the board's report, comment on it as Intel, forward it once the version check
    passes, and have Management accept v1; returns v1's id."""
    lee, ivy, ian, mara = client_for("lee"), client_for("ivy"), client_for("ian"), client_for("mara")
    tid = b["ttp"]["id"]
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    ivy.ok("post", f"/v1/intel/ttp-reports/{tid}/claim")
    assert ivy.ok("get", f"/v1/ttp-reports/{tid}")["raw_status"] == "intel_review"
    # Intel comments on the report (a card anchored to it on the origin board)
    card = ivy.ok(
        "post", f"/v1/intel/ttp-reports/{tid}/comments", json={"body": "Can you pull the JA3 of that session?"}
    )
    assert card["ttp_report_id"] == tid and card["kind"] == "intel"
    assert any(c["id"] == card["id"] for c in lee.ok("get", f"/v1/investigations/{b['id']}/cards"))
    # an Intel analyst cannot forward to Management; the lead is blocked by the version check
    assert ivy.post(f"/v1/intel/ttp-reports/{tid}/forward").status_code == 403
    r = ian.post(f"/v1/intel/ttp-reports/{tid}/forward")
    assert r.status_code == 409
    assert {"v_tlp", "v_management_text", "v_change_note"} <= {g["code"] for g in r.json()["detail"]["gaps"]}
    prepare_version(ian, tid)
    out = ian.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")
    assert out["version"]["number"] == 1 and out["version"]["key"] == b["ttp"]["key"]
    assert status(lee, tid)["label"] == "Under review: Management"
    assert [
        o.payload["version"]["number"] for o in outbox(db, "version.created") if o.payload["ttp_report"]["id"] == tid
    ] == [1]
    v1 = str(out["version"]["id"])
    mara.ok("post", f"/v1/management/versions/{v1}/accept")
    assert status(lee, tid)["label"] == "Accepted (v1)"
    assert lee.ok("get", f"/v1/ttp-reports/{tid}/versions")[0]["state"] == "accepted"
    return v1


def test_submit_intel_management_accept_request_update_v2(demo, db, client_for):
    lee, ian, mara = client_for("lee"), client_for("ian"), client_for("mara")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    tid = b["ttp"]["id"]
    assert b["ttp"]["key"].startswith("BLUE1-T")
    v1 = _first_version_accepted(db, client_for, b)
    # ...and Management asks a day later for more information
    mara.ok(
        "post",
        f"/v1/management/versions/{v1}/request-update",
        json={"feedback": "Which host first?", "questions": ["Did anything else beacon?"]},
    )
    t = lee.ok("get", f"/v1/ttp-reports/{tid}")
    assert t["status_label"]["label"] == "Returned by Management" and t["returned_feedback"]["questions"] == [
        "Did anything else beacon?"
    ]
    lee.ok(
        "patch",
        f"/v1/ttp-reports/{tid}",
        json={"behavior": "WKS-OPS-11 beacons every 60 s; nothing else did (proxy sweep attached)."},
    )
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    prepare_version(ian, tid, note="Answered: only WKS-OPS-11.")
    out2 = ian.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")
    assert out2["version"]["number"] == 2
    history = mara.ok("get", f"/v1/management/versions/{out2['version']['id']}")["history"]
    assert [(h["number"], h["state"]) for h in history] == [(2, "pending"), (1, "accepted")]
    mara.ok(
        "post",
        f"/v1/management/versions/{out2['version']['id']}/return",
        json={"feedback": "Add the timeline for the second host", "questions": []},
    )
    assert status(lee, tid)["label"] == "Returned by Management"
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    prepare_version(ian, tid, note="Timeline.")
    out3 = ian.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")
    assert out3["version"]["number"] == 3
    mara.ok("post", f"/v1/management/versions/{out3['version']['id']}/accept")
    # a lead reopens an accepted report to update it; the next forward is v4
    assert client_for("alice").post(f"/v1/ttp-reports/{tid}/reopen").status_code == 403
    lee.ok("post", f"/v1/ttp-reports/{tid}/reopen")
    assert status(lee, tid)["code"] == "draft"
    assert to_management(lee, ian, tid, note="Update.")["number"] == 4


def test_intel_return_hold_labels_and_zones(demo, client_for):
    lee, ivy, ian = client_for("lee"), client_for("ivy"), client_for("ian")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    tid = b["ttp"]["id"]
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    # under review the team edits nothing; Intel edits only its zone
    assert lee.patch(f"/v1/ttp-reports/{tid}", json={"behavior": "x"}).status_code == 409
    assert ivy.patch(f"/v1/intel/ttp-reports/{tid}", json={"behavior": "x"}).status_code == 403
    actors = ivy.ok("get", "/v1/threat-actors")
    spider = next(a for a in actors if a["name"] == "INVOICE SPIDER")
    t = ivy.ok(
        "patch",
        f"/v1/intel/ttp-reports/{tid}",
        json={
            "threat_actor_id": spider["id"],
            "attribution_confidence": "likely",
            "attribution_rationale": "Same beacon interval and URI.",
            "intel_assessment": "Consistent with the cluster's C2.",
        },
    )
    assert t["threat_actor"]["name"] == "INVOICE SPIDER" and t["attribution_by_role"] == "intel"
    assert (
        ivy.patch(f"/v1/intel/ttp-reports/{tid}", json={"management_text": "x"}).status_code == 403
    )  # the lead finalizes
    assert ian.ok(
        "patch",
        f"/v1/intel/ttp-reports/{tid}",
        json={"management_text": "An operations workstation talked to an outside server."},
    )["management_text"].startswith("An operations")
    team_view = lee.ok("get", f"/v1/ttp-reports/{tid}")
    assert (
        team_view["intel_assessment"] == "Consistent with the cluster's C2."
        and "stage" not in team_view
        and "held" not in team_view
    )
    ivy.ok("post", f"/v1/intel/ttp-reports/{tid}/hold", json={"held": True, "note": "waiting on another team"})
    assert ivy.ok("get", f"/v1/ttp-reports/{tid}")["held"] is True
    assert status(lee, tid)["label"] == "Under review: Fusion cell"
    assert ivy.post(f"/v1/intel/ttp-reports/{tid}/return", json={"feedback": "", "questions": []}).status_code == 422
    ivy.ok(
        "post",
        f"/v1/intel/ttp-reports/{tid}/return",
        json={"feedback": "Need the process", "questions": ["Which process made the connection?"]},
    )
    assert status(lee, tid)["label"] == "Returned by Fusion cell"
    assert lee.ok("patch", f"/v1/ttp-reports/{tid}", json={"behavior": "svch0st.exe made the connection."})[
        "behavior"
    ].startswith("svch0st")
    cards = lee.ok("get", f"/v1/investigations/{b['id']}/cards")
    assert any(c["meta"].get("type") == "returned" and c["ttp_report_id"] == tid for c in cards)


def test_event_freeze_while_under_review(demo, client_for):
    lee, ivy = client_for("lee"), client_for("ivy")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    tid = b["ttp"]["id"]
    eid = b["event"]["id"]
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    r = lee.patch(f"/v1/events/{eid}", json={"description_analyst": "changed"})
    assert r.status_code == 409 and "frozen" in r.text
    assert lee.ok("get", f"/v1/investigations/{b['id']}/events")[0]["frozen_by"] == tid
    # the board itself keeps moving
    lee.ok("post", f"/v1/investigations/{b['id']}/cards", json={"body": "still hunting"})
    ivy.ok("post", f"/v1/intel/ttp-reports/{tid}/return", json={"feedback": "fix the time"})
    assert (
        lee.ok("patch", f"/v1/events/{eid}", json={"description_analyst": "changed"})["description_analyst"]
        == "changed"
    )


def test_recall_notifies_management(demo, db, client_for):
    lee, ian, mara = client_for("lee"), client_for("ian"), client_for("mara")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    tid = b["ttp"]["id"]
    ver = to_management(lee, ian, tid)
    assert client_for("ivy").post(f"/v1/intel/versions/{ver['id']}/recall", json={"reason": "x"}).status_code == 403
    assert ian.post(f"/v1/intel/versions/{ver['id']}/recall", json={"reason": ""}).status_code == 422
    ian.ok("post", f"/v1/intel/versions/{ver['id']}/recall", json={"reason": "Wrong host in event 2"})
    ev = [o for o in outbox(db, "version.recalled") if o.payload["version"]["id"] == ver["id"]]
    assert ev and ev[0].payload["reason"] == "Wrong host in event 2"
    assert status(lee, tid)["label"] == "Returned by Fusion cell"
    seen = mara.ok("get", f"/v1/management/versions/{ver['id']}")
    assert seen["state"] == "recalled" and seen["recall_reason"] == "Wrong host in event 2"
    assert mara.post(f"/v1/management/versions/{ver['id']}/accept").status_code == 409
    assert to_management(lee, ian, tid, note="Corrected event 2")["number"] == 2


def test_withdraw_close_and_return_reopens_origin(demo, client_for):
    lee, ivy = client_for("lee"), client_for("ivy")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    tid = b["ttp"]["id"]
    dup = lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/ttp-reports",
        json={"attack_id": "T1071.001", "event_ids": [b["event"]["id"]]},
    )
    assert lee.post(f"/v1/ttp-reports/{dup['id']}/withdraw", json={"reason": ""}).status_code == 422
    assert (
        lee.ok("post", f"/v1/ttp-reports/{dup['id']}/withdraw", json={"reason": f"Duplicate of {b['ttp']['key']}"})[
            "raw_status"
        ]
        == "withdrawn"
    )
    assert all(r["id"] != dup["id"] for r in lee.ok("get", f"/v1/investigations/{b['id']}/ttp-reports"))
    lee.ok("post", f"/v1/ttp-reports/{tid}/submit")
    # the board closes while its report is in review; a return reopens it
    lee.ok("post", f"/v1/investigations/{b['id']}/close", json={"reason": "hunt finished"})
    assert lee.post(f"/v1/investigations/{b['id']}/cards", json={"body": "x"}).status_code == 409
    ivy.ok("post", f"/v1/intel/ttp-reports/{tid}/return", json={"feedback": "one more check"})
    assert lee.ok("get", f"/v1/investigations/{b['id']}")["investigation"]["status"]["code"] == "open"
    lee.ok("post", f"/v1/investigations/{b['id']}/close")
    lee.ok("post", f"/v1/investigations/{b['id']}/reopen")
    assert lee.ok("get", f"/v1/investigations/{b['id']}")["investigation"]["status"]["code"] == "open"


def test_demo_reports_and_replay(demo, db, client_for):
    lee, mara = client_for("lee"), client_for("mara")
    b1 = inv_by_prefix(demo, "Finance workstation")
    rows = {r["attack_id"]: r for r in lee.ok("get", f"/v1/investigations/{b1.id}/ttp-reports")}
    assert set(rows) == {"T1566.001", "T1059.001", "T1071.001", "T1021.002", "T1560.001", "T1048"}
    assert {rows[a]["status"] for a in ("T1566.001", "T1059.001", "T1071.001", "T1021.002")} == {"accepted"}
    assert rows["T1560.001"]["status"] == "with_management" and rows["T1048"]["status"] == "intel_review"
    phish = lee.ok("get", f"/v1/ttp-reports/{rows['T1566.001']['id']}/versions")[0]
    kf = mara.ok("get", f"/v1/management/versions/{phish['id']}/replay")
    assert (
        len(kf["steps"]) == 1
        and kf["first_contact_step"] == 1
        and kf["steps"][0]["card"]["technique"]["id"] == "T1566.001"
    )
    board = lee.ok("get", f"/v1/investigations/{b1.id}")
    assert board["ttp_counts"]["accepted"] == 4 and board["ttp_counts"]["under_review"] == 2


def test_with_the_intel_cell_as_the_only_stage_its_forward_accepts(app, db):
    org = SmallOrg(app, db)
    org.admin.ok(
        "put", "/v1/admin/pipeline", json={"stages": [{"key": "intel", "kind": "internal", "owner_role": "intel"}]}
    )
    tid = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{tid}/submit")

    out = org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")

    assert (out["ttp_report"]["raw_status"], out["version"]["state"]) == ("accepted", "accepted")
