"""Threat actors and Management by actor: the catalog with a
default actor, team proposals, Intel curation and merges, published briefs and acknowledgement,
the dashboard by actor, bulk accept, actor replay, and Management's live view and suggestions."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import func, select

from bluemeld.ttp.models import ActorBrief

from conftest import UserClient, inv_by_prefix
from helpers import client_token, new_board, outbox, to_management


def _actor(c: UserClient, name: str) -> Any:
    return next(a for a in c.ok("get", "/v1/threat-actors") if a["name"].startswith(name))


def test_catalog_proposals_curation_and_merge(demo, db, client_for):
    lee, bob, ivy = client_for("lee"), client_for("bob"), client_for("ivy")
    unknown = _actor(lee, "Unknown actor")
    assert unknown["is_default"] and unknown["kind"] == "unknown"
    # a team proposes; Intel curates; duplicates are refused
    p = bob.ok(
        "post",
        "/v1/threat-actors",
        json={"name": "DNS tunneller", "kind": "cluster", "workspace_id": demo["ws"]["blue-2"].id},
    )
    assert p["curation"] == "proposed"
    assert (
        bob.post(
            "/v1/threat-actors", json={"name": "dns TUNNELLER", "workspace_id": demo["ws"]["blue-2"].id}
        ).status_code
        == 409
    )
    assert lee.post("/v1/threat-actors", json={"name": "Nope"}).status_code == 403  # no workspace, not Intel
    assert bob.patch(f"/v1/threat-actors/{p['id']}", json={"curation": "curated"}).status_code == 403
    cur = ivy.ok("patch", f"/v1/threat-actors/{p['id']}", json={"curation": "curated", "aliases": ["TX-CDN"]})
    assert cur["curation"] == "curated" and cur["proposed_workspace_id"] is None
    assert any(a["id"] == p["id"] for a in lee.ok("get", "/v1/threat-actors"))  # now everyone sees it
    # merging moves live reports and keeps the name as an alias
    sprayer = _actor(ivy, "VPN sprayer")
    spider = _actor(ivy, "INVOICE SPIDER")
    b3 = inv_by_prefix(demo, "Password spraying")
    out = ivy.ok("post", f"/v1/threat-actors/{sprayer['id']}/merge", json={"into_id": spider["id"]})
    assert "VPN sprayer (192.0.2.x)" in out["aliases"]
    t = lee.ok("get", f"/v1/investigations/{b3.id}/ttp-reports")[0]
    assert t["threat_actor"]["name"] == "INVOICE SPIDER"
    assert ivy.post(f"/v1/threat-actors/{unknown['id']}/merge", json={"into_id": spider["id"]}).status_code == 409
    assert ivy.patch(f"/v1/threat-actors/{unknown['id']}", json={"name": "Renamed"}).status_code == 409


def test_brief_publish_read_acknowledge_and_replay(demo, db, client_for):
    ivy, ian, mara, casey = client_for("ivy"), client_for("ian"), client_for("mara"), client_for("casey")
    spider = _actor(ivy, "INVOICE SPIDER")
    prof = mara.ok("get", f"/v1/threat-actors/{spider['id']}")
    assert prof["brief_versions"][0]["number"] == 1 and prof["summary"]["reports"] == 4
    bv = prof["brief_versions"][0]
    full = mara.ok("get", f"/v1/actor-brief-versions/{bv['id']}")
    assert "invoice-themed" in full["brief_text"] and len(full["versions"]) == 4 and not full["acknowledged"]
    mara.ok("post", f"/v1/management/actor-brief-versions/{bv['id']}/acknowledge")
    assert mara.ok("get", f"/v1/actor-brief-versions/{bv['id']}")["acknowledged"]
    # the frozen replay: one step per accepted report, per enclave (a separate-enclaves exercise)
    rep = mara.ok("get", f"/v1/actor-brief-versions/{bv['id']}/replay")
    assert rep["mode"] == "per_enclave" and [e["name"] for e in rep["enclaves"]] == ["Blue team 1"]
    steps = rep["enclaves"][0]["keyframes"]["steps"]
    assert [s["card"]["ttp"]["attack_id"] for s in steps] == ["T1566.001", "T1059.001", "T1071.001", "T1021.002"]
    # the Intel lead publishes; an analyst drafts; a RED brief stays with cleared readers
    assert (
        ivy.put(
            f"/v1/intel/threat-actors/{spider['id']}/brief",
            json={"brief_text": "Updated after T5 and T6.", "brief_tlp": "RED"},
        ).status_code
        == 200
    )
    assert (
        ivy.post(f"/v1/intel/threat-actors/{spider['id']}/brief/publish", json={"change_note": "x"}).status_code == 403
    )
    assert (
        ian.post(f"/v1/intel/threat-actors/{spider['id']}/brief/publish", json={"change_note": ""}).status_code == 422
    )
    v2 = ian.ok(
        "post",
        f"/v1/intel/threat-actors/{spider['id']}/brief/publish",
        json={"change_note": "Adds the archive and exfiltration reports when accepted."},
    )
    assert v2["number"] == 2 and v2["tlp"] == "RED"
    assert [x["number"] for x in mara.ok("get", f"/v1/threat-actors/{spider['id']}")["brief_versions"]] == [1]
    assert [x["number"] for x in casey.ok("get", f"/v1/threat-actors/{spider['id']}")["brief_versions"]] == [2, 1]
    assert mara.get(f"/v1/actor-brief-versions/{v2['id']}").status_code == 404
    live = mara.ok("get", f"/v1/threat-actors/{spider['id']}/replay")
    assert live["mode"] == "per_enclave" and len(live["enclaves"][0]["keyframes"]["steps"]) == 4
    assert (
        len(
            mara.ok("get", f"/v1/threat-actors/{spider['id']}/replay?include_pending=true")["enclaves"][0]["keyframes"][
                "steps"
            ]
        )
        == 5
    )


def test_dashboard_by_actor_and_bulk_accept(demo, db, client_for):
    lee, ian, mara, casey = client_for("lee"), client_for("ian"), client_for("mara"), client_for("casey")
    dash = mara.ok("get", "/v1/management/dashboard")
    spider = next(g for g in dash["actors"] if g["actor"] and g["actor"]["name"] == "INVOICE SPIDER")
    assert len(spider["accepted"]) == 4 and len(spider["awaiting_decision"]) == 1
    assert spider["latest_brief"]["number"] == 1 and "T1566.001" in spider["techniques"]
    assert any("FS-01" in s for s in spider["blue_systems"]) and spider["workspaces"] == ["Blue team 1"]
    assert not any(v["tlp"] == "RED" for g in dash["actors"] for v in g["awaiting_decision"])
    assert any(
        v["tlp"] == "RED" for g in casey.ok("get", "/v1/management/dashboard")["actors"] for v in g["awaiting_decision"]
    )
    # one more report for the actor, then accept everything waiting at once
    b = new_board(lee, demo["ws"]["blue-1"].id)
    spider_id = spider["actor"]["id"]
    lee.ok("patch", f"/v1/ttp-reports/{b['ttp']['id']}", json={"threat_actor_id": spider_id})
    to_management(lee, ian, b["ttp"]["id"])
    waiting = [
        v["id"]
        for v in next(
            g
            for g in mara.ok("get", "/v1/management/dashboard")["actors"]
            if g["actor"] and g["actor"]["id"] == spider_id
        )["awaiting_decision"]
    ]
    assert len(waiting) == 2
    out = mara.ok("post", "/v1/management/versions/accept", json={"version_ids": waiting})
    assert sorted(out["accepted"]) == sorted(waiting) and out["skipped"] == []
    assert mara.ok("post", "/v1/management/versions/accept", json={"version_ids": waiting})["skipped"]


def _report_id(c: UserClient, inv_id: str, attack_id: str) -> str:
    """The id of the board's TTP report on a technique, from the team's list."""
    return str(
        next(r["id"] for r in c.ok("get", f"/v1/investigations/{inv_id}/ttp-reports") if r["attack_id"] == attack_id)
    )


def _comment_and_decline(mara: UserClient, ivy: UserClient, inv_id: str, version_id: str, ja3_id: str) -> None:
    """A plain Management comment, and a suggestion that a decline needs a reason for."""
    mara.ok("post", f"/v1/management/investigations/{inv_id}/comments", json={"body": "Good work on this."})
    c2 = mara.ok(
        "post",
        f"/v1/management/investigations/{inv_id}/comments",
        json={
            "body": "Untie the subject?",
            "version_id": version_id,
            "suggestion": {"type": "untie_observable", "observable_id": ja3_id},
        },
    )
    assert ivy.post(f"/v1/cards/{c2['id']}/suggestion", json={"action": "decline"}).status_code == 422
    assert (
        ivy.ok(
            "post",
            f"/v1/cards/{c2['id']}/suggestion",
            json={"action": "decline", "note": "The subject is the lure; keep it."},
        )["meta"]["suggestion"]["status"]
        == "declined"
    )


def test_management_comment_and_suggestion_flow(demo, db, client_for):
    lee, ivy, mara = client_for("lee"), client_for("ivy"), client_for("mara")
    b1 = inv_by_prefix(demo, "Finance workstation")
    live = mara.ok("get", f"/v1/management/investigations/{b1.id}")
    ja3 = next(o for o in live["observables"] if o["value"] == "a0e9f5d64349fb13191bc781f81f42e1")
    # T6 has no version yet: Management cannot anchor to it
    assert (
        mara.post(
            f"/v1/management/investigations/{b1.id}/comments",
            json={"body": "x", "ttp_report_id": _report_id(lee, b1.id, "T1048")},
        ).status_code
        == 404
    )
    arc = next(r for r in live["ttp_reports"] if r["attack_id"] == "T1560.001")
    card = mara.ok(
        "post",
        f"/v1/management/investigations/{b1.id}/comments",
        json={
            "body": "This JA3 looks related; tie it to the archive report?",
            "version_id": arc["version_id"],
            "suggestion": {"type": "tie_observable", "observable_id": ja3["id"]},
        },
    )
    assert card["kind"] == "management" and card["meta"]["suggestion"]["status"] == "open"
    assert any(c["id"] == card["id"] for c in lee.ok("get", f"/v1/investigations/{b1.id}/cards"))
    # the report is with Management: Apply waits until it is returned
    r = lee.post(f"/v1/cards/{card['id']}/suggestion", json={"action": "apply"})
    assert r.status_code == 409 and "returned" in r.text
    mara.ok(
        "post", f"/v1/management/versions/{arc['version_id']}/return", json={"feedback": "Tie the JA3 and resubmit"}
    )
    applied = lee.ok("post", f"/v1/cards/{card['id']}/suggestion", json={"action": "apply"})
    assert applied["meta"]["suggestion"]["status"] == "applied"
    arc_report = lee.ok("get", f"/v1/ttp-reports/{_report_id(lee, b1.id, 'T1560.001')}")
    assert any(o["value"] == ja3["value"] for o in arc_report["observables"])
    # a plain comment, and a decline needs a reason
    _comment_and_decline(mara, ivy, b1.id, arc["version_id"], ja3["id"])
    # vetted badges: events cited by a visible version are vetted, the rest are working
    kinds = {e["kind"]: e["vetted"] for e in live["events"]}
    assert kinds["delivery"] is True and kinds["discovery"] is False


# ---- who lists which actors (SPEC 1.2) -------------------------------------------------------


def _audited(admin: UserClient, action: str, target_id: str) -> list[Any]:
    """The audit entries of `action` on `target_id`."""
    return list(admin.ok("get", "/v1/admin/audit", params={"action": action, "target_id": target_id}))


def _propose(bob: UserClient, demo: Any, name: str = "DNS tunneller") -> Any:
    """Blue team 2's lead proposes an actor for the team."""
    body = {"name": name, "kind": "cluster", "workspace_id": demo["ws"]["blue-2"].id}
    return bob.ok("post", "/v1/threat-actors", json=body)


@pytest.mark.parametrize(
    ("who", "sees"),
    [("bob", True), ("ivy", True), ("lee", False), ("mara", False)],
    ids=["the proposing team", "intel", "another team", "management"],
)
def test_a_teams_proposal_is_listed_for_that_team_and_intel_only(demo, client_for, who, sees):
    proposal = _propose(client_for("bob"), demo)

    listed = client_for(who).ok("get", "/v1/threat-actors")

    assert (proposal["id"] in {a["id"] for a in listed}) is sees


def test_gold_lists_no_actors_and_an_admin_an_empty_list(demo, client_for):
    gold, admin = client_for("gus").get("/v1/threat-actors"), client_for("admin").get("/v1/threat-actors")

    assert (gold.status_code, admin.status_code, admin.json()) == (403, 200, [])


def test_a_service_account_lists_curated_actors_only(app, demo, client_for):
    proposal = _propose(client_for("bob"), demo)
    created = client_for("admin").ok("post", "/v1/admin/api-clients", json={"name": "sa", "scopes": ["reports:read"]})
    anon = UserClient(app)
    token = client_token(anon.http, created)

    listed = anon.get("/v1/threat-actors", headers={"Authorization": f"Bearer {token}"}).json()

    assert listed and proposal["id"] not in {a["id"] for a in listed}
    assert {a["curation"] for a in listed} == {"curated"}


# ---- adding, curating and merging actors (SPEC 2.12) ----------------------------------------


def test_the_intel_cell_adds_a_curated_actor_and_it_is_audited(demo, client_for):
    actor = client_for("ivy").ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "named"})

    entries = _audited(client_for("admin"), "threat_actor.created", actor["id"])

    assert actor["curation"] == "curated" and [e["detail"]["curation"] for e in entries] == ["curated"]


def test_an_actor_needs_a_name(demo, client_for):
    r = client_for("ivy").post("/v1/threat-actors", json={"name": " ", "kind": "named"})

    assert (r.status_code, r.json()["detail"]) == (422, "An actor needs a name")


def test_an_actors_kind_is_named_or_cluster(demo, client_for):
    r = client_for("ivy").post("/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "unknown"})

    assert r.status_code == 422


def test_a_visible_name_is_refused_whatever_its_case(demo, client_for):
    r = client_for("ivy").post("/v1/threat-actors", json={"name": "invoice spider", "kind": "named"})

    assert r.status_code == 409 and r.json()["detail"]["message"] == "INVOICE SPIDER already exists"


def test_curating_a_proposal_is_audited(demo, client_for):
    proposal = _propose(client_for("bob"), demo)

    client_for("ivy").ok("patch", f"/v1/threat-actors/{proposal['id']}", json={"curation": "curated"})

    assert _audited(client_for("admin"), "threat_actor.curated", proposal["id"])


def test_an_actor_is_not_merged_into_itself(demo, client_for):
    ivy = client_for("ivy")
    actor = ivy.ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "named"})

    r = ivy.post(f"/v1/threat-actors/{actor['id']}/merge", json={"into_id": actor["id"]})

    assert (r.status_code, r.json()["detail"]) == (422, "An actor cannot be merged into itself; pick a different actor")


def test_a_merge_is_audited(demo, client_for):
    ivy = client_for("ivy")
    actor = ivy.ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "named"})
    into = ivy.ok("post", "/v1/threat-actors", json={"name": "GHOST HERON", "kind": "named"})

    ivy.ok("post", f"/v1/threat-actors/{actor['id']}/merge", json={"into_id": into["id"]})

    entries = _audited(client_for("admin"), "threat_actor.merged", actor["id"])
    assert [e["detail"]["into"] for e in entries] == [into["id"]]


def test_the_default_actor_keeps_its_name(demo, client_for):
    ivy = client_for("ivy")
    unknown = next(a for a in ivy.ok("get", "/v1/threat-actors") if a["is_default"])

    r = ivy.patch(f"/v1/threat-actors/{unknown['id']}", json={"name": "Renamed"})

    assert (r.status_code, r.json()["detail"]) == (409, "The default actor keeps its name")


@pytest.mark.parametrize(
    ("field", "sent", "kept"), [("name", 201, 200), ("description", 10_001, 10_000)], ids=["name", "description"]
)
def test_an_actors_text_is_kept_to_its_limit(demo, client_for, field, sent, kept):
    ivy = client_for("ivy")

    actor = ivy.ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "named", field: "x" * sent})

    assert len(ivy.ok("get", f"/v1/threat-actors/{actor['id']}")[field]) == kept


def test_an_actor_keeps_30_aliases_of_120_characters(demo, client_for):
    ivy = client_for("ivy")
    aliases = [f"{n:03}" + "a" * 118 for n in range(31)]

    actor = ivy.ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "named", "aliases": aliases})

    kept = ivy.ok("get", f"/v1/threat-actors/{actor['id']}")["aliases"]
    assert len(kept) == 30 and {len(a) for a in kept} == {120}


# ---- the brief (SPEC 2.12) ----------------------------------------------------------------------


def test_a_new_live_brief_is_amber(demo, client_for):
    ivy = client_for("ivy")
    actor = ivy.ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "named"})

    brief = ivy.ok("put", f"/v1/intel/threat-actors/{actor['id']}/brief", json={"brief_text": "Phishing first."})

    assert brief["tlp"] == "AMBER"


def test_reading_an_actor_never_briefed_shows_an_empty_brief_and_stores_none(demo, db, client_for):
    ivy = client_for("ivy")
    actor = ivy.ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "named"})

    brief = ivy.ok("get", f"/v1/threat-actors/{actor['id']}")["brief"]

    assert brief == {"text": "", "tlp": "AMBER", "updated_at": None}
    assert db.scalar(select(func.count()).select_from(ActorBrief).where(ActorBrief.threat_actor_id == actor["id"])) == 0


def test_the_live_brief_is_kept_to_50000_characters(demo, client_for):
    ivy = client_for("ivy")
    actor = ivy.ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "named"})

    brief = ivy.ok("put", f"/v1/intel/threat-actors/{actor['id']}/brief", json={"brief_text": "b" * 50_001})

    assert len(brief["text"]) == 50_000


def test_a_brief_needs_its_text_before_publishing(demo, client_for):
    actor = client_for("ivy").ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "named"})

    r = client_for("ian").post(f"/v1/intel/threat-actors/{actor['id']}/brief/publish", json={"change_note": "First"})

    assert (r.status_code, r.json()["detail"]) == (422, "Write the brief before publishing it")


def test_publishing_a_brief_announces_audits_and_freezes_within_its_tlp(demo, db, client_for):
    ivy, ian = client_for("ivy"), client_for("ian")
    spider = _actor(ivy, "INVOICE SPIDER")
    ivy.ok("put", f"/v1/intel/threat-actors/{spider['id']}/brief", json={"brief_text": "Lures.", "brief_tlp": "CLEAR"})

    version = ian.ok("post", f"/v1/intel/threat-actors/{spider['id']}/brief/publish", json={"change_note": "Clear one"})

    announced = {
        o.payload["brief_version"]["id"]: o.payload["brief_version"] for o in outbox(db, "actor_brief.published")
    }
    assert version["tlp"] == "CLEAR" and announced[version["id"]]["reports"] == 0
    assert _audited(client_for("admin"), "actor_brief.published", spider["id"])


def test_reading_and_acknowledging_a_brief_version_are_audited_once(demo, client_for):
    mara = client_for("mara")
    spider = _actor(mara, "INVOICE SPIDER")
    brief = mara.ok("get", f"/v1/threat-actors/{spider['id']}")["brief_versions"][0]
    mara.ok("get", f"/v1/actor-brief-versions/{brief['id']}")

    mara.ok("post", f"/v1/management/actor-brief-versions/{brief['id']}/acknowledge")
    mara.ok("post", f"/v1/management/actor-brief-versions/{brief['id']}/acknowledge")

    admin = client_for("admin")
    assert _audited(admin, "actor_brief.read", brief["id"])
    assert len(_audited(admin, "brief.acknowledged", brief["id"])) == 1
