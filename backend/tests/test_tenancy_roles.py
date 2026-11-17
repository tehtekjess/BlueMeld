"""Tenancy by role: what Management, Gold, investigators and
live-update subscribers may see. test_tenancy.py walks every route across teams and
organizations."""

from __future__ import annotations

import asyncio

import pytest
from sqlalchemy import select

from bluemeld.core.models import User
from bluemeld.core.principal import load_user_principal
from bluemeld.integrations.topics import allowed_topics
from bluemeld.realtime import Bus
from bluemeld.reports.models import Version
from bluemeld.ttp.models import TTPReport

from conftest import UserClient, inv_by_prefix
from helpers import add_connection


def test_sse_topics_are_authorized(demo, db):
    b1 = inv_by_prefix(demo, "Finance workstation")
    bob = load_user_principal(db, db.get(User, demo["users"]["bob"].id))
    ivy = load_user_principal(db, db.get(User, demo["users"]["ivy"].id))
    topics = [f"inv:{b1.id}", f"ws:{demo['ws']['blue-1'].id}", f"ws:{demo['ws']['blue-2'].id}", "intel", "mgmt", "gold"]
    assert allowed_topics(db, bob, topics) == {f"ws:{demo['ws']['blue-2'].id}"}
    assert {f"inv:{b1.id}", "intel", "mgmt"} <= allowed_topics(db, ivy, topics)
    # Management follows the live investigations its visible versions reference, nothing else
    b4 = inv_by_prefix(demo, "Kerberoasting")  # its only version is TLP:RED
    mara = load_user_principal(db, db.get(User, demo["users"]["mara"].id))
    casey = load_user_principal(db, db.get(User, demo["users"]["casey"].id))
    assert allowed_topics(db, mara, [f"inv:{b1.id}", f"inv:{b4.id}", "mgmt", "intel"]) == {f"inv:{b1.id}", "mgmt"}
    assert f"inv:{b4.id}" in allowed_topics(db, casey, [f"inv:{b4.id}"])


def test_management_reads_versions_within_clearance_and_live_boards_they_reference(demo, db, client_for):
    b1 = inv_by_prefix(demo, "Finance workstation")
    b4 = inv_by_prefix(demo, "Kerberoasting")
    v4 = db.scalar(select(Version).where(Version.investigation_id == b4.id))
    assert v4.tlp == "RED"
    mara, casey = client_for("mara"), client_for("casey")
    mara_ids = {v["id"] for v in mara.get("/v1/management/versions?state=all").json()}
    casey_ids = {v["id"] for v in casey.get("/v1/management/versions?state=all").json()}
    assert v4.id not in mara_ids and v4.id in casey_ids
    assert mara.get(f"/v1/management/versions/{v4.id}").status_code == 404
    assert mara.get(f"/v1/versions/{v4.id}/replay").status_code == 404
    assert casey.get(f"/v1/management/versions/{v4.id}").status_code == 200
    assert casey.get(f"/v1/management/versions/{v4.id}/replay").status_code == 200
    dash = mara.get("/v1/management/dashboard").json()
    assert all(v["id"] != v4.id for v in dash["awaiting_decision"])
    # Management reads live TTP reports never, boards only through the live view a version grants
    assert mara.get(f"/v1/investigations/{b1.id}").status_code == 404
    assert mara.get(f"/v1/investigations/{b1.id}/cards").status_code == 404
    ttp = db.scalar(select(Version.ttp_report_id).where(Version.investigation_id == b1.id))
    assert mara.get(f"/v1/ttp-reports/{ttp}").status_code == 404
    live = mara.ok("get", f"/v1/management/investigations/{b1.id}")
    assert live["events"] and any(e["vetted"] for e in live["events"]) and any(not e["vetted"] for e in live["events"])
    assert mara.get(f"/v1/management/investigations/{b4.id}").status_code == 404
    assert casey.get(f"/v1/management/investigations/{b4.id}").status_code == 200
    _assert_management_sees_only_released_evidence(db, mara, b1, live)


def _assert_management_sees_only_released_evidence(db, mara, b1, live) -> None:
    """No raw evidence unless management-visible and in a version."""
    v1 = db.scalar(select(Version).where(Version.investigation_id == b1.id, Version.attack_id == "T1071.001"))
    snap = mara.get(f"/v1/management/versions/{v1.id}").json()["snapshot"]
    assert snap["evidence"] and all(e["management_visible"] for e in snap["evidence"])
    assert all("text" not in e for e in snap["evidence"])
    released = [e for e in live["evidence"] if e["released"]]
    hidden = [
        e for e in live["evidence"] if not e["released"] and e["caption"] == "Discovery commands"
    ]  # no action request cites it
    assert released and hidden
    assert mara.get(f"/v1/evidence/{released[0]['id']}/download").status_code == 200
    assert mara.get(f"/v1/evidence/{hidden[0]['id']}/download").status_code == 404


def test_gold_sees_only_boards_with_open_ticket_or_task_and_never_ttp_reports(demo, db, client_for):
    gus = client_for("gus")
    b1 = inv_by_prefix(demo, "Finance workstation")  # tasks executed, no open ticket
    b2 = inv_by_prefix(demo, "Suspicious scheduled task")  # open Ask Gold ticket
    b3 = inv_by_prefix(demo, "Password spraying")
    assert gus.get(f"/v1/investigations/{b2.id}").status_code == 200
    assert gus.get(f"/v1/investigations/{b2.id}/cards").status_code == 200
    assert gus.get(f"/v1/investigations/{b1.id}").status_code == 404
    assert gus.get(f"/v1/investigations/{b3.id}").status_code == 404
    assert gus.post(f"/v1/investigations/{b2.id}/cards", json={"body": "hi"}).status_code == 403
    ttp = db.scalar(select(TTPReport.id).where(TTPReport.investigation_id == b2.id))
    assert gus.get(f"/v1/ttp-reports/{ttp}").status_code == 404
    assert gus.get(f"/v1/investigations/{b2.id}/ttp-reports").status_code == 403


def test_investigators_never_see_stage_internals(demo, db, client_for):
    b3 = inv_by_prefix(demo, "Password spraying")
    ttp = db.scalar(select(TTPReport.id).where(TTPReport.investigation_id == b3.id))
    lee = client_for("lee")
    t = lee.get(f"/v1/ttp-reports/{ttp}").json()
    assert t["status_label"]["label"] == "Under review: Fusion cell"
    assert "stage" not in t and "held" not in t and "version_draft" not in t
    assert all(g["source"] != "version" for g in t["stored_gaps"])


@pytest.mark.parametrize("who", ["alice", "lee"])
def test_blue1_members_can_read_their_own_boards(demo, client_for, who):
    c = client_for(who)
    b1 = inv_by_prefix(demo, "Finance workstation")
    assert c.get(f"/v1/investigations/{b1.id}").status_code == 200
    assert c.get(f"/v1/investigations/{b1.id}/ttp-reports").status_code == 200


def test_adjacency_never_crosses_workspaces_and_overlaps_are_intel_only(demo, db, client_for):
    lee, bob, ivy = client_for("lee"), client_for("bob"), client_for("ivy")
    ws2 = demo["ws"]["blue-2"].id
    b = bob.ok("post", f"/v1/workspaces/{ws2}/investigations", json={"title": "Beacon on blue-2"})["investigation"][
        "id"
    ]
    bob.ok("post", f"/v1/investigations/{b}/observables", json={"type": "ip", "value": "203.0.113.44"})
    add_connection(bob, b, "WKS-FIN-07", "203.0.113.44")
    assert bob.ok("get", f"/v1/investigations/{b}/adjacent") == []
    cards = bob.ok("get", f"/v1/investigations/{b}/cards")
    assert not any(c["meta"].get("type") == "deconfliction" for c in cards)
    assert bob.get("/v1/intel/overlaps").status_code == 403 and lee.get("/v1/intel/overlaps").status_code == 403
    over = ivy.ok("get", "/v1/intel/overlaps")
    hit = next(o for o in over if o["value"] == "203.0.113.44")
    assert {w["id"] for w in hit["workspaces"]} == {demo["ws"]["blue-1"].id, ws2}
    b1 = inv_by_prefix(demo, "Finance workstation")
    assert bob.get(f"/v1/investigations/{b}/adjacent/{b1.id}/peek").status_code == 404


def test_sse_filters_management_messages_by_clearance():
    async def run() -> tuple[list[str], list[str]]:
        bus = Bus()
        amber = bus.subscribe({"mgmt"}, clearance="AMBER")
        red = bus.subscribe({"mgmt"}, clearance="RED")
        bus.broadcast("mgmt", {"type": "versions", "version_id": "ver_red", "tlp": "RED"})
        bus.broadcast("mgmt", {"type": "versions", "version_id": "ver_amber", "tlp": "AMBER"})
        await asyncio.sleep(0.05)
        got_amber = [amber.queue.get_nowait() for _ in range(amber.queue.qsize())]
        got_red = [red.queue.get_nowait() for _ in range(red.queue.qsize())]
        return got_amber, got_red

    got_amber, got_red = asyncio.run(run())
    assert len(got_amber) == 1 and "ver_amber" in got_amber[0] and "ver_red" not in "".join(got_amber)
    assert len(got_red) == 2


def test_a_lead_who_is_also_intel_reads_every_board_and_edits_only_their_own(app, demo, client_for):
    blue1, blue2 = demo["ws"]["blue-1"].id, demo["ws"]["blue-2"].id
    client_for("admin").ok(
        "post",
        "/v1/admin/users",
        json={
            "display_name": "Lead and analyst",
            "email": "both@demo.test",
            "password": "pw-lead-and-analyst",
            "roles": [{"role": "lead", "workspace_id": blue1}, {"role": "intel"}],
        },
    )
    both = UserClient(app, "both@demo.test", "pw-lead-and-analyst")
    own = client_for("lee").ok("post", f"/v1/workspaces/{blue1}/investigations", json={"title": "Ours"})
    other = client_for("bob").ok("post", f"/v1/workspaces/{blue2}/investigations", json={"title": "Theirs"})

    reads = both.get(f"/v1/investigations/{other['investigation']['id']}")
    edits_own = both.patch(f"/v1/investigations/{own['investigation']['id']}", json={"title": "Ours, renamed"})
    edits_other = both.patch(f"/v1/investigations/{other['investigation']['id']}", json={"title": "Renamed"})

    assert (reads.status_code, edits_own.status_code, edits_other.status_code) == (200, 200, 403)


def test_a_team_member_reads_the_teams_red_versions_whatever_their_clearance(demo, db, client_for):
    lee = client_for("lee")  # cleared for AMBER
    board = inv_by_prefix(demo, "Kerberoasting")
    version = db.scalar(select(Version).where(Version.investigation_id == board.id))

    r = lee.get(f"/v1/versions/{version.id}")

    assert version.tlp == "RED" and r.status_code == 200
    assert version.id in {v["id"] for v in lee.ok("get", f"/v1/investigations/{board.id}/versions")}


def test_intel_follows_every_workspace_topic(demo, db):
    ivy = load_user_principal(db, db.get(User, demo["users"]["ivy"].id))
    topics = [f"ws:{w.id}" for w in demo["ws"].values()]

    assert allowed_topics(db, ivy, topics) == set(topics)


@pytest.mark.parametrize(
    ("who", "followed"), [("gus", {"gold"}), ("lee", set()), ("mara", {"mgmt"})], ids=["gold", "team", "management"]
)
def test_only_gold_follows_the_gold_queue(demo, db, who, followed):
    person = load_user_principal(db, db.get(User, demo["users"][who].id))

    assert allowed_topics(db, person, ["gold", "intel", "mgmt", "org:x", "nonsense"]) == followed
