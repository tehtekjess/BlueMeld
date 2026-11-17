"""Re-attribution: the Intel cell moves TTP reports to another threat actor, at any stage, without
the team resubmitting. Reports with Management get a new version for a decision; actor views
count a report under its latest version's actor only; published briefs say what moved."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.reports.models import Version

from conftest import UserClient
from helpers import new_board, outbox, to_management
from small_org import SmallOrg

if TYPE_CHECKING:
    from httpx2 import Response  # starlette's TestClient is built on httpx2


def _actor(c: UserClient, name: str) -> Any:
    return next(a for a in c.ok("get", "/v1/threat-actors") if a["name"].startswith(name))


def _ttp(c: UserClient, key: str) -> Any:
    return next(t for t in c.ok("get", "/v1/intel/ttp-reports") if t["key"] == key)


def _new_actor(ivy: UserClient, name: str = "GHOST FINCH") -> Any:
    return ivy.ok(
        "post",
        "/v1/threat-actors",
        json={"name": name, "kind": "cluster", "description": "Second actor in the same campaign."},
    )


def _move(
    c: UserClient,
    ids: list[str],
    actor_id: str,
    rationale: str = "Different infrastructure and tooling from the SPIDER reports.",
    confidence: str = "likely",
) -> Response:
    return c.post(
        "/v1/intel/ttp-reports/reattribute",
        json={
            "ttp_report_ids": ids,
            "threat_actor_id": actor_id,
            "attribution_confidence": confidence,
            "rationale": rationale,
        },
    )


def test_reports_in_review_move_in_place_and_the_team_is_told(demo, db, client_for):
    ivy, lee = client_for("ivy"), client_for("lee")
    finch = _new_actor(ivy)
    t6 = _ttp(ivy, "BLUE1-T6")  # in Fusion review
    out = _move(ivy, [t6["id"]], finch["id"]).json()
    r = out["results"][0]
    assert r["outcome"] == "updated" and r["version"] is None
    full = ivy.ok("get", f"/v1/ttp-reports/{t6['id']}")
    assert (
        full["threat_actor"]["name"] == "GHOST FINCH"
        and full["attribution_by_role"] == "intel"
        and full["attribution_confidence"] == "likely"
    )
    assert full["status"] == "intel_review"  # still with the Fusion cell, no resubmission
    card = next(
        c
        for c in lee.ok("get", f"/v1/investigations/{full['investigation_id']}/cards")
        if c["meta"].get("type") == "reattributed"
    )
    assert "INVOICE SPIDER to GHOST FINCH" in card["body"] and card["ttp_report_id"] == t6["id"]
    ev = [o for o in outbox(db, "ttp_report.reattributed") if o.payload["ttp_report"]["id"] == t6["id"]]
    assert ev and ev[0].payload["from"]["name"] == "INVOICE SPIDER" and ev[0].payload["to"]["name"] == "GHOST FINCH"
    # moving it again to where it is changes nothing
    assert _move(ivy, [t6["id"]], finch["id"]).json()["results"][0]["outcome"] == "unchanged"


def _move_for_management(db: Session, ivy: UserClient, ian: UserClient, ids: list[str], actor_id: str) -> None:
    """Only the Intel lead moves reports Management has; each gets a new pending version (a pending
    one is superseded). `ids` are BLUE1-T1 (accepted v1) and BLUE1-T5 (pending v1)."""
    # an analyst cannot create versions for Management
    skipped = _move(ivy, ids, actor_id).json()["results"]
    assert {r["outcome"] for r in skipped} == {"skipped"} and "Intel lead" in skipped[0]["reason"]
    res = {r["key"]: r for r in _move(ian, ids, actor_id).json()["results"]}
    assert res["BLUE1-T1"]["outcome"] == res["BLUE1-T5"]["outcome"] == "new_version"
    assert res["BLUE1-T1"]["version"]["number"] == 2 and res["BLUE1-T1"]["version"]["state"] == "pending"
    db.expire_all()
    t5_versions = {v.number: v.state for v in db.scalars(select(Version).where(Version.ttp_report_id == ids[1])).all()}
    assert t5_versions == {1: "superseded", 2: "pending"}


def _awaiting_under_new_actor(mara: UserClient, finch_id: str, spider_id: str) -> dict[str, Any]:
    """Management's dashboard groups the re-attributed versions under the new actor, awaiting a
    decision; returns them by report key."""
    dash = mara.ok("get", "/v1/management/dashboard")
    finch_group = next(g for g in dash["actors"] if g["actor"] and g["actor"]["id"] == finch_id)
    waiting = {v["key"]: v for v in finch_group["awaiting_decision"]}
    assert (
        set(waiting) == {"BLUE1-T1", "BLUE1-T5"}
        and waiting["BLUE1-T1"]["reattributed_from"]["name"] == "INVOICE SPIDER"
    )
    assert waiting["BLUE1-T1"]["change_note"].startswith("Re-attributed from INVOICE SPIDER to GHOST FINCH")
    spider_group = next(g for g in dash["actors"] if g["actor"] and g["actor"]["id"] == spider_id)
    assert "BLUE1-T1" not in {v["key"] for v in spider_group["accepted"] + spider_group["awaiting_decision"]}
    return waiting


def test_accepted_and_pending_reports_get_a_new_version_for_management(demo, db, client_for):
    ivy, ian, mara, lee = client_for("ivy"), client_for("ian"), client_for("mara"), client_for("lee")
    finch = _new_actor(ivy)
    spider = _actor(ivy, "INVOICE SPIDER")
    t1 = _ttp(ivy, "BLUE1-T1")  # accepted v1; BLUE1-T5 is with Management (pending v1)
    _move_for_management(db, ivy, ian, [t1["id"], _ttp(ivy, "BLUE1-T5")["id"]], finch["id"])
    # the team sees the accepted report back with Management; nothing asks them to resubmit
    t1_team = lee.ok("get", f"/v1/ttp-reports/{t1['id']}")
    assert t1_team["status"] == "with_management" and t1_team["status_label"]["code"] == "under_review"
    # Management decides on the re-attributed versions, grouped under the new actor
    waiting = _awaiting_under_new_actor(mara, finch["id"], spider["id"])
    # until Management accepts, SPIDER's accepted picture still holds v1 of T1
    assert "T1566.001" in [
        t["id"] for t in mara.ok("get", f"/v1/threat-actors/{spider['id']}")["summary"]["techniques"]
    ]
    mara.ok("post", "/v1/management/versions/accept", json={"version_ids": [v["id"] for v in waiting.values()]})
    spider_now = mara.ok("get", f"/v1/threat-actors/{spider['id']}")
    finch_now = mara.ok("get", f"/v1/threat-actors/{finch['id']}")
    assert "T1566.001" not in [t["id"] for t in spider_now["summary"]["techniques"]]
    assert {"T1566.001", "T1560.001"} <= {t["id"] for t in finch_now["summary"]["techniques"]}
    assert lee.ok("get", f"/v1/ttp-reports/{t1['id']}")["status_label"]["label"] == "Accepted (v2)"
    # the published SPIDER brief is unchanged, and says what moved
    bv = spider_now["brief_versions"][0]
    assert bv["number"] == 1 and bv["report_count"] == 4
    assert [m["key"] for m in bv["moved"]] == ["BLUE1-T1"] and bv["moved"][0]["to"]["name"] == "GHOST FINCH"
    assert [m["key"] for m in mara.ok("get", f"/v1/actor-brief-versions/{bv['id']}")["moved"]] == ["BLUE1-T1"]


def test_actor_views_count_a_moved_report_once(demo, db, client_for):
    """The bug: filtering by actor before picking the latest version left an accepted report
    under both its old and its new actor."""
    ivy, ian, mara = client_for("ivy"), client_for("ian"), client_for("mara")
    finch = _new_actor(ivy)
    spider = _actor(ivy, "INVOICE SPIDER")
    t2 = _ttp(ivy, "BLUE1-T2")
    ver = _move(ian, [t2["id"]], finch["id"]).json()["results"][0]["version"]
    mara.ok("post", f"/v1/management/versions/{ver['id']}/accept")
    spider_steps = mara.ok("get", f"/v1/threat-actors/{spider['id']}/replay")["enclaves"][0]["keyframes"]["steps"]
    finch_steps = mara.ok("get", f"/v1/threat-actors/{finch['id']}/replay")["enclaves"][0]["keyframes"]["steps"]
    assert "T1059.001" not in [s["card"]["ttp"]["attack_id"] for s in spider_steps]
    assert [s["card"]["ttp"]["attack_id"] for s in finch_steps] == ["T1059.001"]
    # the COP's actor filter follows the latest version too
    spider_lines = mara.ok("get", f"/v1/cop/map?actor_id={spider['id']}")["lines"]
    assert all(line["actor"]["id"] == spider["id"] for line in spider_lines)
    # a new SPIDER brief no longer includes it
    v2 = ian.ok(
        "post",
        f"/v1/intel/threat-actors/{spider['id']}/brief/publish",
        json={"change_note": "T2 moved to GHOST FINCH."},
    )
    assert v2["report_count"] == 3


def test_validation_and_permissions(demo, db, client_for):
    ivy, lee, gus = client_for("ivy"), client_for("lee"), client_for("gus")
    finch = _new_actor(ivy)
    t6 = _ttp(ivy, "BLUE1-T6")
    assert _move(ivy, [t6["id"]], finch["id"], rationale="  ").status_code == 422
    assert _move(ivy, [t6["id"]], finch["id"], confidence="certain").status_code == 422
    assert _move(ivy, [], finch["id"]).status_code == 422
    assert _move(lee, [t6["id"]], finch["id"]).status_code == 403  # teams propose; Intel decides
    assert _move(gus, [t6["id"]], finch["id"]).status_code == 403
    sprayer = _actor(ivy, "VPN sprayer")  # a team proposal, not yet curated
    assert _move(ivy, [t6["id"]], sprayer["id"]).status_code == 409
    # the default actor is always a valid target ("we no longer know who this is")
    unknown = _actor(ivy, "Unknown actor")
    assert _move(ivy, [t6["id"]], unknown["id"]).json()["results"][0]["outcome"] == "updated"


# ---- on a small organization (SPEC 4.16) ------------------------------------------------------


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


@pytest.mark.parametrize("count", [0, 201])
def test_reattribution_takes_between_1_and_200_reports(org, count):
    finch = _new_actor(org.intel_lead)

    r = _move(org.intel_lead, [f"ttp_{i:04d}" for i in range(count)], finch["id"])

    assert (r.status_code, r.json()["detail"]) == (422, "Pick between 1 and 200 reports")


def test_reattribution_rationale_is_required(org):
    finch = _new_actor(org.intel_lead)
    tid = new_board(org.lead, org.ws_id)["ttp"]["id"]

    r = _move(org.intel_lead, [tid], finch["id"], rationale="   ")

    assert (r.status_code, r.json()["detail"]) == (422, "Say why these reports belong to that actor")


def test_reattribution_rationale_is_kept_to_4000_characters(org):
    finch = _new_actor(org.intel_lead)
    tid = new_board(org.lead, org.ws_id)["ttp"]["id"]

    _move(org.intel_lead, [tid], finch["id"], rationale="r" * 4001)

    assert len(org.lead.ok("get", f"/v1/ttp-reports/{tid}")["attribution_rationale"]) == 4000


def test_reattribution_follows_a_merged_actor_to_its_survivor(org):
    finch, wren = _new_actor(org.intel_lead), _new_actor(org.intel_lead, "IRON WREN")
    org.intel_lead.ok("post", f"/v1/threat-actors/{finch['id']}/merge", json={"into_id": wren["id"]})
    tid = new_board(org.lead, org.ws_id)["ttp"]["id"]

    _move(org.intel_lead, [tid], finch["id"])

    assert org.lead.ok("get", f"/v1/ttp-reports/{tid}")["threat_actor"]["id"] == wren["id"]


def test_a_withdrawn_report_keeps_its_attribution(org):
    finch = _new_actor(org.intel_lead)
    tid = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{tid}/withdraw", json={"reason": "Wrong technique"})

    [result] = _move(org.intel_lead, [tid], finch["id"]).json()["results"]

    assert (result["outcome"], result["reason"]) == ("skipped", "Withdrawn reports keep their attribution")


def test_a_draft_is_reattributed_in_place_by_the_intel_cell(org):
    finch = _new_actor(org.intel_lead)
    tid = new_board(org.lead, org.ws_id)["ttp"]["id"]

    _move(org.intel_lead, [tid], finch["id"])

    t = org.lead.ok("get", f"/v1/ttp-reports/{tid}")
    assert (t["raw_status"], t["threat_actor"]["id"], t["attribution_by_role"]) == ("draft", finch["id"], "intel")


def test_the_origin_board_is_told_who_moved_the_report(org):
    finch = _new_actor(org.intel_lead)
    b = new_board(org.lead, org.ws_id)

    _move(org.intel_lead, [b["ttp"]["id"]], finch["id"])

    cards = org.lead.ok("get", f"/v1/investigations/{b['id']}/cards")
    [card] = [c for c in cards if c["meta"].get("type") == "reattributed"]
    assert card["body"].startswith(f"Intel cell re-attributed {b['ttp']['key']} from Unknown actor to GHOST FINCH.")


def test_with_no_management_stage_an_accepted_report_is_accepted_again_at_once(org):
    intel_only = [{"key": "intel", "kind": "internal", "owner_role": "intel"}]
    org.admin.ok("put", "/v1/admin/pipeline", json={"stages": intel_only})
    tid = new_board(org.lead, org.ws_id)["ttp"]["id"]
    org.lead.ok("post", f"/v1/ttp-reports/{tid}/submit")
    org.intel_lead.ok("post", f"/v1/intel/ttp-reports/{tid}/forward")
    finch = _new_actor(org.intel_lead)

    [result] = _move(org.intel_lead, [tid], finch["id"]).json()["results"]

    t = org.lead.ok("get", f"/v1/ttp-reports/{tid}")
    assert (result["outcome"], result["version"]["state"]) == ("new_version", "accepted")
    assert (t["raw_status"], t["threat_actor"]["id"]) == ("accepted", finch["id"])


def test_reattributing_a_report_whose_board_closed_posts_no_card(org):
    b = new_board(org.lead, org.ws_id)
    version = to_management(org.lead, org.intel_lead, b["ttp"]["id"])
    org.mgmt.ok("post", f"/v1/management/versions/{version['id']}/accept")
    org.lead.ok("post", f"/v1/investigations/{b['id']}/close", json={"reason": "Done"})
    finch = _new_actor(org.intel_lead)

    [result] = _move(org.intel_lead, [b["ttp"]["id"]], finch["id"]).json()["results"]

    cards = org.lead.ok("get", f"/v1/investigations/{b['id']}/cards")
    assert result["outcome"] == "new_version"
    assert [c for c in cards if c["meta"].get("type") == "reattributed"] == []
