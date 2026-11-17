"""The link chart (the mind map): boards connected through the observables they share, how each
board saw each observable, suggested links, candidate campaigns with the team's theory, and the
questions the team and the Fusion cell still need answered."""

from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING, Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.agents.adapter import Result
from bluemeld.boards.models import Evidence, Investigation
from bluemeld.core.models import Organization
from bluemeld.linkchart import campaigns
from bluemeld.linkchart.models import Campaign
from bluemeld.linkchart.shapes import Chart, ChartGroup

from conftest import (
    UserClient,
    inv_by_prefix,
    run_jobs,
)
from helpers import new_board
from small_org import SmallOrg

if TYPE_CHECKING:
    from httpx2 import Response  # starlette's TestClient is built on httpx2, not httpx


def _chart(c: UserClient, ws: str, **params: object) -> Chart:
    chart: Chart = c.ok("get", f"/v1/workspaces/{ws}/chart", params=params)
    return chart


def _names(chart: Chart) -> tuple[dict[str, int], dict[str, str]]:
    num = {b["id"]: b["number"] for b in chart["boards"]}
    val = {o["id"]: o["value"] for o in chart["observables"]}
    return num, val


def _group(chart: Chart, *numbers: int) -> ChartGroup:
    num, _ = _names(chart)
    return next(g for g in chart["groups"] if {num[b] for b in g["board_ids"]} >= set(numbers))


def _techniques(c: UserClient, **params: str) -> list[Any]:
    rows: list[Any] = c.ok("get", "/v1/techniques", params=params)
    return rows


def _own(rows: list[Any]) -> set[str]:
    """The techniques with reports of their own (not only through sub-techniques)."""
    return {t["attack_id"] for t in rows if t["own_count"]}


def test_boards_connect_through_shared_observables(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    chart = _chart(lee, ws)
    num, val = _names(chart)
    # the invoice boards share the C2 domain and the HR account; spraying and Kerberoasting share d.ortiz
    groups = sorted(sorted(num[b] for b in g["board_ids"]) for g in chart["groups"])
    assert groups == [[1, 2, 5], [3, 4]]
    edges = {(num[e["board"]], val[e["observable"]]): e["role"] for e in chart["edges"]}
    assert edges[(1, "cdn-update-service.net")] == "connection destination"
    assert edges[(2, "CORP\\h.ali")] == edges[(5, "CORP\\h.ali")] == "account used"
    assert edges[(3, "192.0.2.200")] == "sign-in source"
    # blue systems' identifiers never connect boards (the network map shows where)
    assert not {"WKS-HR-02", "VPN-GW", "10.4.3.41"} & set(val.values())
    # IOCs that only one board has are listed on it, not drawn
    b1 = next(b for b in chart["boards"] if b["number"] == 1)
    assert "198.51.100.23" in {o["value"] for o in b1["iocs_here"]} and "198.51.100.23" not in val.values()
    assert b1["theory"] and b1["confidence"] == "high" and {t["key"] for t in b1["ttps"]} >= {"BLUE1-T1", "BLUE1-T3"}
    # the person link carries its note; the named campaign sits on its group
    assert chart["links"][0]["relation"] == "same_campaign" and chart["links"][0]["by"] == "Alice Hunter"
    camp = next(c for c in chart["campaigns"] if c["name"] == "Invoice lure to an HR foothold")
    assert _group(chart, 1, 2, 5)["campaign_id"] == camp["id"] and _group(chart, 3, 4)["campaign_id"] is None
    actor = camp["threat_actor"]
    assert (
        actor is not None
        and actor["name"] == "INVOICE SPIDER"
        and camp["draft"]["source"] == "outline"
        and "3 boards are connected" in camp["draft"]["text"]
    )


@pytest.mark.regression
def test_a_boards_ttp_entries_name_their_actor_without_its_id(app, db):
    """Regression for KD-13: each TTP entry on a board sent `threat_actor_id` beside
    `threat_actor`; the code meant to replace the id with the actor."""
    org = SmallOrg(app, db)
    report = new_board(org.lead, org.ws_id)["ttp"]

    chart = _chart(org.lead, org.ws_id)

    assert chart["boards"][0]["ttps"] == [
        {
            "id": report["id"],
            "key": report["key"],
            "attack_id": "T1071.001",
            "technique": "Web Protocols",
            "tactic": "command-and-control",
            "status": "draft",
            "threat_actor": {"id": report["threat_actor"]["id"], "name": "Unknown actor", "is_default": True},
        }
    ]


def test_suggested_links_accept_and_dismiss(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    chart = _chart(lee, ws)
    num, val = _names(chart)
    sugg = {(num[s["investigation_id"]], val[s["observable_id"]]): s for s in chart["suggestions"]}
    assert set(sugg) == {(5, "203.0.113.44"), (4, "192.0.2.200")}
    assert "#1 tagged it" in sugg[(5, "203.0.113.44")]["reason"]
    s5, s4 = sugg[(5, "203.0.113.44")], sugg[(4, "192.0.2.200")]
    lee.ok(
        "post",
        f"/v1/workspaces/{ws}/chart/suggestions/accept",
        json={"investigation_id": s5["investigation_id"], "observable_id": s5["observable_id"]},
    )
    lee.ok(
        "post",
        f"/v1/workspaces/{ws}/chart/suggestions/dismiss",
        json={"investigation_id": s4["investigation_id"], "observable_id": s4["observable_id"]},
    )
    after = _chart(lee, ws)
    num, val = _names(after)
    assert after["suggestions"] == []
    assert (5, "203.0.113.44") in {(num[e["board"]], val[e["observable"]]) for e in after["edges"]}
    obs = {o["value"] for o in lee.ok("get", f"/v1/investigations/{s5['investigation_id']}/observables")}
    assert "203.0.113.44" in obs  # accepting tags it on the board


def test_positions_pin_and_release(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    chart = _chart(lee, ws)
    b, o = chart["boards"][0]["id"], chart["observables"][0]["id"]
    lee.ok(
        "put",
        f"/v1/workspaces/{ws}/chart/positions",
        json={
            "positions": [
                {"node_id": b, "x": 120.5, "y": -40},
                {"node_id": o, "x": 3, "y": 4},
                {"node_id": "inv_not_mine", "x": 1, "y": 1},
            ]
        },
    )
    assert _chart(lee, ws)["positions"] == {b: {"x": 120.5, "y": -40.0}, o: {"x": 3.0, "y": 4.0}}
    lee.ok("put", f"/v1/workspaces/{ws}/chart/positions", json={"unpin": [o]})
    assert set(_chart(lee, ws)["positions"]) == {b}
    lee.ok("post", f"/v1/workspaces/{ws}/chart/positions/reset")
    assert _chart(lee, ws)["positions"] == {}


def test_campaigns_follow_their_group_and_close(demo, db, client_for):
    lee, alice = client_for("lee"), client_for("alice")
    ws = demo["ws"]["blue-1"].id
    b3, b4 = inv_by_prefix(demo, "Password spraying"), inv_by_prefix(demo, "Kerberoasting")
    assert lee.post(f"/v1/workspaces/{ws}/campaigns", json={"name": "x", "board_ids": [b3.id]}).status_code == 422
    assert (
        lee.post(
            f"/v1/workspaces/{ws}/campaigns", json={"name": "x", "board_ids": [b3.id, b4.id], "confidence": "certain"}
        ).status_code
        == 422
    )
    assert (
        lee.post(
            f"/v1/workspaces/{ws}/campaigns",
            json={"name": "x", "board_ids": [b3.id, b4.id], "threat_actor_id": "ta_nope"},
        ).status_code
        == 422
    )
    sprayer = next(a for a in lee.ok("get", "/v1/threat-actors") if a["name"].startswith("VPN sprayer"))
    c = lee.ok(
        "post",
        f"/v1/workspaces/{ws}/campaigns",
        json={
            "name": "VPN spray to a service account",
            "board_ids": [b3.id, b4.id],
            "threat_actor_id": sprayer["id"],
            "draft": True,
        },
    )
    assert c["threat_actor"]["name"].startswith("VPN sprayer") and c["draft"]["source"] == "outline"
    assert _group(_chart(lee, ws), 3, 4)["campaign_id"] == c["id"]
    # a hand-written theory; "edit as my own" starts from the draft
    own = lee.ok("patch", f"/v1/campaigns/{c['id']}", json={"theory_mode": "own"})
    assert own["theory_mode"] == "own" and own["theory_text"] == c["draft"]["text"]
    assert (
        lee.ok("patch", f"/v1/campaigns/{c['id']}", json={"theory_text": "Spray, then roast."})["theory_text"]
        == "Spray, then roast."
    )
    assert lee.ok("patch", f"/v1/campaigns/{c['id']}", json={"confidence": "likely"})["confidence"] == "likely"
    closed = lee.ok("patch", f"/v1/campaigns/{c['id']}", json={"status": "closed"})
    assert (
        closed["status"] == "closed" and closed["closed_at"] and sorted(closed["board_ids"]) == sorted([b3.id, b4.id])
    )
    # a new board joining a closed campaign's group shows as new activity
    nb = new_board(alice, ws, title="Another VPN login for d.ortiz", complete=False)
    alice.ok("post", f"/v1/investigations/{nb['id']}/observables", json={"type": "user", "value": "d.ortiz"})
    g = _group(_chart(lee, ws), 3, 4)
    assert g["closed"] and g["new_since_closed"] == [nb["id"]]
    assert lee.ok("patch", f"/v1/campaigns/{c['id']}", json={"status": "open"})["status"] == "open"
    lee.ok("delete", f"/v1/campaigns/{c['id']}")
    assert _group(_chart(lee, ws), 3, 4)["campaign_id"] is None


def test_campaign_draft_uses_the_model_when_allowed(demo, db, client_for, monkeypatch):
    class Fake:
        prompts: list[str] = []

        def __init__(self, policy, models=None):
            pass

        def complete(self, task, system, messages, schema=None, images=None):
            self.prompts.append(messages[-1]["content"])
            return Result("The team thinks an invoice lure led to a foothold in HR.", f"fake/{task}")

    monkeypatch.setattr(campaigns, "Adapter", Fake)
    org = db.get(Organization, demo["org"].id)
    org.model_policy = "cloud"
    db.commit()
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    camp = next(c for c in _chart(lee, ws)["campaigns"] if c["name"].startswith("Invoice lure"))
    assert lee.ok("post", f"/v1/campaigns/{camp['id']}/draft")["draft"]["pending"] is True
    run_jobs()
    after = next(c for c in _chart(lee, ws)["campaigns"] if c["id"] == camp["id"])
    assert (
        after["draft"]["text"].startswith("The team thinks")
        and after["draft"]["source"] == "fake/campaign_draft"
        and not after["draft"]["pending"]
    )
    assert "cdn-update-service.net" in Fake.prompts[-1] and "<untrusted>" in Fake.prompts[-1]
    db.expire_all()
    assert sorted(db.get(Campaign, camp["id"]).draft_board_ids) == sorted(after["board_ids"])


def test_chart_as_it_stood(demo, db, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    b4 = inv_by_prefix(demo, "Kerberoasting")
    opened = db.get(Investigation, b4.id).opened_at
    before = _chart(lee, ws, at=(opened - timedelta(microseconds=1)).isoformat())
    assert b4.id not in {b["id"] for b in before["boards"]} and before["suggestions"] == []
    assert all(b4.id not in g["board_ids"] for g in before["groups"])


def _ask(c: UserClient, ws: str, **question: object) -> Response:
    return c.post(f"/v1/workspaces/{ws}/questions", json=question)


def _answer(c: UserClient, question_id: str, **answer: object) -> Response:
    return c.post(f"/v1/questions/{question_id}/answer", json=answer)


def _the_fusion_cell_answers(lee: UserClient, ivy: UserClient, ws: str, about: dict[str, str]) -> str:
    """A question for the Fusion cell: Ivy sees it across teams and answers it. Returns its id."""
    q = lee.ok(
        "post",
        f"/v1/workspaces/{ws}/questions",
        json={**about, "text": "Has anyone seen upd.exe elsewhere?", "for_kind": "intel"},
    )
    assert q["for"]["kind"] == "intel" and q["asked_by"]["cell"] == "team" and q["anchor"]["label"].startswith("#2 ")
    inbox = ivy.ok("get", "/v1/intel/questions", params={"for_kind": "intel"})
    assert (
        q["id"] in {x["id"] for x in inbox}
        and next(x for x in inbox if x["id"] == q["id"])["workspace"]["name"] == "Blue team 1"
    )
    assert _answer(ivy, q["id"], status="answered", answer="").status_code == 422
    ans = ivy.ok(
        "post",
        f"/v1/questions/{q['id']}/answer",
        json={"status": "answered", "answer": "Yes, at another team; no details."},
    )
    assert ans["status"] == "answered" and ans["answered_by"]["cell"] == "intel"
    question_id: str = q["id"]
    return question_id


def _the_team_answers_with_evidence(db: Session, lee: UserClient, alice: UserClient, ws: str, board_id: str) -> None:
    """A team question answered with evidence from the board; evidence from elsewhere is refused."""
    ev = db.scalars(select(Evidence.id).where(Evidence.investigation_id == board_id)).first()
    t = lee.ok(
        "post",
        f"/v1/workspaces/{ws}/questions",
        json={
            "anchor_kind": "investigation",
            "anchor_id": board_id,
            "text": "What does upd.exe do?",
            "for_kind": "team",
        },
    )
    assert _answer(alice, t["id"], status="answered", answer="x", evidence_ids=["ev_elsewhere"]).status_code == 422
    done = alice.ok(
        "post",
        f"/v1/questions/{t['id']}/answer",
        json={"status": "answered", "answer": "Downloads a second stage.", "evidence_ids": [ev]},
    )
    assert done["evidence"][0]["id"] == ev and done["answered_by"]["name"] == "Alice Hunter"
    assert alice.ok("post", f"/v1/questions/{t['id']}/reopen")["status"] == "open"


def test_questions_for_a_person_the_team_or_the_fusion_cell(demo, db, client_for):
    c = {who: client_for(who) for who in ("lee", "alice", "ivy", "bob", "mara")}
    ws = demo["ws"]["blue-1"].id
    b2 = inv_by_prefix(demo, "Suspicious scheduled task")
    people = c["lee"].ok("get", f"/v1/workspaces/{ws}/questions/people")["people"]
    assert {(p["name"], p["cell"]) for p in people} >= {
        ("Alice Hunter", "team"),
        ("Lee Park", "team"),
        ("Ivy Chen", "intel"),
        ("Ian Walsh", "intel"),
    }
    assert "Bob Reyes" not in {p["name"] for p in people}
    about_b2 = {"anchor_kind": "investigation", "anchor_id": b2.id}
    bob_id = demo["users"]["bob"].id
    assert _ask(c["lee"], ws, **about_b2, text="x", for_kind="user", for_user_id=bob_id).status_code == 422
    assert _ask(c["lee"], ws, anchor_kind="investigation", anchor_id="inv_other", text="x").status_code == 422
    assert _ask(c["lee"], ws, **about_b2, text="  ").status_code == 422
    question_id = _the_fusion_cell_answers(c["lee"], c["ivy"], ws, about_b2)
    _the_team_answers_with_evidence(db, c["lee"], c["alice"], ws, b2.id)
    # only the asker or the lead takes a question back; other teams and Management never see them
    assert c["alice"].delete(f"/v1/questions/{question_id}").status_code == 403
    c["lee"].ok("delete", f"/v1/questions/{question_id}")
    assert c["bob"].get(f"/v1/workspaces/{ws}/questions").status_code == 404
    assert c["mara"].get(f"/v1/workspaces/{ws}/questions").status_code == 404
    assert c["mara"].get("/v1/intel/questions").status_code == 403
    counts = _chart(c["lee"], ws)["questions"]
    assert counts[f"investigation:{b2.id}"] == {"open": 1, "total": 1}


def test_returned_report_questions_can_join_the_chart(demo, client_for):
    lee, ian = client_for("lee"), client_for("ian")
    ws = demo["ws"]["blue-1"].id
    board = new_board(lee, ws, title="Beacon from WKS-OPS-11 to 198.51.100.99")
    ttp = board["ttp"]
    lee.ok("post", f"/v1/ttp-reports/{ttp['id']}/submit")
    ian.ok(
        "post",
        f"/v1/intel/ttp-reports/{ttp['id']}/return",
        json={"feedback": "Two things first.", "questions": ["Which process made the POSTs?", "Is 198.51.100.99 new?"]},
    )
    ret = next(r for r in lee.ok("get", f"/v1/workspaces/{ws}/questions/returned") if r["ttp_report_id"] == ttp["id"])
    assert [q["text"] for q in ret["questions"]] == ["Which process made the POSTs?", "Is 198.51.100.99 new?"] and ret[
        "by"
    ] == "Ian Walsh"
    q = lee.ok(
        "post",
        f"/v1/workspaces/{ws}/questions",
        json={
            "anchor_kind": "investigation",
            "anchor_id": board["id"],
            "text": "Which process made the POSTs?",
            "review_id": ret["review_id"],
        },
    )
    assert q["source"]["key"] == ret["key"] and q["source"]["type"] == "review"
    again = next(r for r in lee.ok("get", f"/v1/workspaces/{ws}/questions/returned") if r["ttp_report_id"] == ttp["id"])
    assert [x["added"] for x in again["questions"]] == [True, False]
    bad = lee.post(
        f"/v1/workspaces/{ws}/questions",
        json={
            "anchor_kind": "investigation",
            "anchor_id": board["id"],
            "text": "Not what they asked",
            "review_id": ret["review_id"],
        },
    )
    assert bad.status_code == 422


@pytest.mark.parametrize("who", ["ivy", "ian"])
def test_intel_reads_a_teams_chart_but_changes_nothing_on_it(demo, client_for, who):
    intel, ws = client_for(who), demo["ws"]["blue-1"].id

    chart = intel.ok("get", f"/v1/workspaces/{ws}/chart")
    as_of = intel.get(f"/v1/workspaces/{ws}/chart", params={"at": "2026-09-23T12:00:00Z"})
    pinned = intel.put(f"/v1/workspaces/{ws}/chart/positions", json={"positions": []})
    reset = intel.post(f"/v1/workspaces/{ws}/chart/positions/reset")

    assert chart["boards"] == _chart(client_for("lee"), ws)["boards"] and as_of.status_code == 200
    assert (pinned.status_code, reset.status_code) == (403, 403)


def test_only_the_team_uses_its_chart_and_campaign_replay_plays(demo, client_for):
    lee, ivy, mara = client_for("lee"), client_for("ivy"), client_for("mara")
    ws = demo["ws"]["blue-1"].id
    assert mara.get(f"/v1/workspaces/{ws}/chart").status_code == 404
    assert ivy.ok("get", f"/v1/workspaces/{ws}/questions")  # but the Fusion cell reads and answers questions
    camp = next(c for c in _chart(lee, ws)["campaigns"] if c["name"].startswith("Invoice lure"))
    assert ivy.get(f"/v1/campaigns/{camp['id']}").status_code in {404, 405}
    kf = lee.ok("get", f"/v1/campaigns/{camp['id']}/replay")
    assert kf["scope"]["kind"] == "campaign" and len(kf["steps"]) > 3


def test_attack_matrix_for_one_campaign_or_actor(demo, client_for):
    lee, bob = client_for("lee"), client_for("bob")
    ws = demo["ws"]["blue-1"].id
    camp = next(c for c in _chart(lee, ws)["campaigns"] if c["name"].startswith("Invoice lure"))
    everything = _own(_techniques(lee, workspace_id=ws))
    campaign = _own(_techniques(lee, workspace_id=ws, campaign_id=camp["id"]))
    assert {
        "T1566.001",
        "T1053.005",
    } <= campaign < everything and "T1110.003" not in campaign  # spraying is another group
    sprayer = next(a for a in lee.ok("get", "/v1/threat-actors") if a["name"].startswith("VPN sprayer"))
    assert _own(_techniques(lee, workspace_id=ws, actor_id=sprayer["id"])) == {"T1110.003"}
    assert bob.get("/v1/techniques", params={"workspace_id": ws, "campaign_id": camp["id"]}).status_code == 404


def test_attack_counts_roll_sub_techniques_up_and_leave_withdrawn_out(demo, client_for):
    """Regression (defect 62): a T1071.001 report did not count toward T1071, and the technique
    page listed withdrawn reports that the matrix leaves out."""
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id

    def rows() -> dict[str, Any]:
        return {t["attack_id"]: t for t in _techniques(lee, workspace_id=ws)}

    before = rows()
    kept, gone = new_board(lee, ws, host="WKS-OPS-21", ip="198.51.100.71"), new_board(
        lee, ws, host="WKS-OPS-22", ip="198.51.100.72"
    )
    lee.ok("post", f"/v1/ttp-reports/{gone['ttp']['id']}/withdraw", json={"reason": "Duplicate"})
    after = rows()
    assert after["T1071.001"]["own_count"] == before["T1071.001"]["own_count"] + 1  # the withdrawn one is left out
    assert (
        after["T1071"]["sub_count"] == before["T1071"]["sub_count"] + 1
        and after["T1071"]["own_count"] == before["T1071"]["own_count"]
    )
    assert after["T1071.001"]["sub_count"] == 0
    listed = {
        t["id"]
        for t in lee.ok(
            "get", f"/v1/workspaces/{ws}/ttp-reports", params={"attack_id": "T1071", "include_withdrawn": "false"}
        )
    }
    assert kept["ttp"]["id"] in listed and gone["ttp"]["id"] not in listed
    assert gone["ttp"]["id"] in {
        t["id"] for t in lee.ok("get", f"/v1/workspaces/{ws}/ttp-reports", params={"attack_id": "T1071"})
    }  # unchanged default


def test_question_errors_use_the_organizations_cell_label(demo, db, client_for):
    """Regression (defect 60): question errors said "Fusion cell" whatever the label."""
    org = db.get(Organization, demo["org"].id)
    org.labels_json = {**(org.labels_json or {}), "intel_cell": "Hunt desk"}
    db.commit()
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    b2 = inv_by_prefix(demo, "Suspicious scheduled task")
    r = lee.post(
        f"/v1/workspaces/{ws}/questions",
        json={"anchor_kind": "investigation", "anchor_id": b2.id, "text": "x", "for_kind": "everyone"},
    )
    assert r.status_code == 422 and r.json()["detail"] == "A question is for one person, the team, or the Hunt desk"
    r = lee.post(
        f"/v1/workspaces/{ws}/questions",
        json={
            "anchor_kind": "investigation",
            "anchor_id": b2.id,
            "text": "x",
            "for_kind": "user",
            "for_user_id": demo["users"]["bob"].id,
        },
    )
    assert r.status_code == 422 and r.json()["detail"] == "That person isn't on the team or in the Hunt desk"
