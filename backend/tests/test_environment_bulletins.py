"""Environment (systems), network map, mind map, bulletins, intake, IOC import."""

from __future__ import annotations

import io
import json
from datetime import timedelta

from bluemeld.bulletins.models import Bulletin
from bluemeld.db import utcnow
from bluemeld.environment import map_context
from bluemeld.worker import publish_scheduled_bulletins

from conftest import UserClient, inv_by_prefix
from helpers import new_board

CSV = (
    b"hostname,ip,role,subnet,owner,runs_on\n"
    b"NEW-ESX,10.9.1.9,Hypervisor,10.9.1.0/24,IT,\n"
    b"NEW-SRV-01,10.9.1.10,Jump host,10.9.1.0/24,IT,NEW-ESX\n"
    b"NEW-SRV-02,10.9.1.11,Backup,10.9.1.0/24,IT,NEW-ESX\n"
)
USERS_CSV = (
    b"email,display_name,password,roles,tlp_clearance\n"
    b"new@demo.test,New Person,pw-new-person-1,investigator@blue-2;gold,GREEN\n"
    b"bad@demo.test,Bad,pw-bad-person-1,wizard,AMBER\n"
)
STIX_BUNDLE = {
    "type": "bundle",
    "objects": [
        {"type": "indicator", "name": "c2", "pattern": "[ipv4-addr:value = '198.51.100.62']"},
        {"type": "domain-name", "value": "evil.example"},
    ],
}
MISP_EVENT = {
    "Event": {
        "Attribute": [
            {"type": "ip-dst", "value": "198.51.100.63"},
            {"type": "sha256", "value": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"},
        ]
    }
}
IOC_CSV = b"kind,value\nip,198.51.100.64\ndomain,x.example\n"


def test_csv_upload_proposal_accept(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    up = lee.post(f"/v1/workspaces/{ws}/environment/uploads", files={"file": ("cmdb.csv", io.BytesIO(CSV), "text/csv")})
    assert up.status_code == 201 and up.json()["kind"] == "asset_list"
    built = lee.ok("post", f"/v1/environment/uploads/{up.json()['id']}/build-map")
    assert built["status"] == "proposal_ready" and built["proposal_summary"].startswith("3 machines, 1 subnets")
    res = lee.ok("post", f"/v1/environment/uploads/{up.json()['id']}/proposal/accept", json={})
    assert res["systems_created"] == 3
    env = lee.ok("get", f"/v1/workspaces/{ws}/environment")
    srv = next(x for x in env["systems"] if x["label"] == "NEW-SRV-01")
    assert {i["value"] for i in srv["identifiers"]} == {"NEW-SRV-01", "10.9.1.10"} and any(
        x["cidr"] == "10.9.1.0/24" for x in env["subnets"]
    )
    nodes = {n["label"]: n for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}
    assert nodes["NEW-SRV-01"]["band"] == "blue"
    # VMs sharing a host stay separate systems that point at it (the map draws a host frame)
    assert nodes["NEW-SRV-01"]["runs_on_id"] == nodes["NEW-ESX"]["id"] == nodes["NEW-SRV-02"]["runs_on_id"]
    hub = lee.ok("get", f"/v1/systems/{nodes['NEW-ESX']['id']}")
    assert {g["label"] for g in hub["guests"]} == {"NEW-SRV-01", "NEW-SRV-02"}


def test_diagram_without_model_fails_cleanly(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    r = lee.post(
        f"/v1/workspaces/{ws}/environment/import-organization-map",
        files={"file": ("net.png", io.BytesIO(b"\x89PNG\r\n\x1a\n...."), "image/png")},
    )
    assert r.status_code == 201 and r.json()["status"] == "failed" and "CSV" in r.json()["error"]
    assert (
        lee.post(
            f"/v1/workspaces/{ws}/environment/uploads",
            files={"file": ("x.exe", io.BytesIO(b"MZ"), "application/octet-stream")},
        ).status_code
        == 422
    )


def test_subnets_reband_nodes_and_reclassify(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    b = new_board(lee, ws, host="WKS-OPS-11", ip="203.0.113.77")
    nodes = {n["label"]: n for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}
    ext = nodes["203.0.113.77"]
    assert ext["band"] == "grey"
    lee.ok("patch", f"/v1/systems/{ext['id']}", json={"band": "red"})
    assert {n["label"]: n for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}["203.0.113.77"]["band"] == "red"
    # a new customer subnet pulls an unlocked grey address into blue
    lee.ok("post", f"/v1/investigations/{b['id']}/observables", json={"type": "ip", "value": "198.18.5.5"})
    lee.ok(
        "post",
        f"/v1/investigations/{b['id']}/events",
        json={
            "occurred_at": "2026-09-20T11:00:00Z",
            "kind": "connection",
            "source": {"type": "host", "value": "WKS-OPS-11"},
            "target": {"type": "ip", "value": "198.18.5.5"},
            "description_analyst": "x",
        },
    )
    assert {n["label"]: n for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}["198.18.5.5"]["band"] == "grey"
    lee.ok(
        "post",
        f"/v1/workspaces/{ws}/environment/subnets",
        json={"cidr": "198.18.0.0/15", "name": "Lab", "band": "blue"},
    )
    assert {n["label"]: n for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}["198.18.5.5"]["band"] == "blue"
    assert lee.post(f"/v1/workspaces/{ws}/environment/subnets", json={"cidr": "not-a-cidr"}).status_code == 422


def test_system_events_and_hub(demo, client_for):
    lee, ivy = client_for("lee"), client_for("ivy")
    ws = demo["ws"]["blue-1"].id
    nodes = {n["label"]: n for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}
    out = lee.ok("get", f"/v1/systems/{nodes['FS-01']['id']}/events")
    vetted = {e["kind"]: e["vetted"] for e in out["events"]}
    assert vetted["movement"] and vetted["execution"]  # cited by accepted or pending TTP versions
    assert not vetted["exfil"]  # its report is still with the Fusion cell
    times = [e["occurred_at"] for e in out["events"] if e["occurred_at"]]
    assert times == sorted(times)
    hr = lee.ok("get", f"/v1/systems/{nodes['WKS-HR-02']['id']}/events")
    assert hr["events"] and all(e["in_progress"] for e in hr["events"])
    ops = lee.ok("get", f"/v1/systems/{nodes['DC-01']['id']}/events")
    assert all(e["investigation"]["title"] for e in ops["events"])
    assert ivy.get(f"/v1/systems/{nodes['FS-01']['id']}/events").status_code == 200
    hub = lee.ok("get", f"/v1/systems/{nodes['WKS-FIN-07']['id']}")
    assert hub["event_count"] >= 5 and any(i["title"].startswith("Finance workstation") for i in hub["investigations"])
    assert {i["value"] for i in hub["identifiers"]} >= {"WKS-FIN-07", "10.4.2.17"}
    web = lee.ok("get", f"/v1/systems/{nodes['WEB-01']['id']}")
    assert web["runs_on"]["label"] == "ESX-01"


def test_merge_undo_split_and_conflict(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    nodes = {n["label"]: n for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}
    ip, dom = nodes["203.0.113.44"], nodes["cdn-update-service.net"]
    sug = lee.ok("get", f"/v1/workspaces/{ws}/systems/merge-suggestions")
    assert any({s["id"] for s in x["systems"]} == {ip["id"], dom["id"]} for x in sug)
    merged = lee.ok("post", f"/v1/systems/{ip['id']}/merge", json={"system_ids": [dom["id"]]})
    assert {i["value"] for i in merged["identifiers"]} >= {"203.0.113.44", "cdn-update-service.net"}
    # one machine on the map
    assert "cdn-update-service.net" not in {n["label"] for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}
    # events that named the domain now land on the survivor, without rewriting them
    fin = lee.ok("get", f"/v1/systems/{dom['id']}/events")
    assert fin["system"]["id"] == ip["id"] and fin["events"]
    # adding an identifier another system owns is a 409 that offers the merge
    r = lee.post(f"/v1/systems/{nodes['FS-01']['id']}/identifiers", json={"type": "ip", "value": "10.4.2.17"})
    assert r.status_code == 409 and r.json()["detail"]["system"]["label"] == "WKS-FIN-07"
    # undo
    lee.ok("post", f"/v1/systems/{dom['id']}/unmerge")
    assert "cdn-update-service.net" in {n["label"] for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}
    # split moves chosen identifiers to a new system
    wks = lee.ok("get", f"/v1/systems/{nodes['WKS-FIN-07']['id']}")
    ipid = next(i["observable_id"] for i in wks["identifiers"] if i["value"] == "10.4.2.17")
    out = lee.ok(
        "post", f"/v1/systems/{wks['id']}/split", json={"observable_ids": [ipid], "label": "WKS-FIN-07 (old IP)"}
    )
    assert [i["value"] for i in out["new"]["identifiers"]] == ["10.4.2.17"]
    # shared-host cycles are refused
    esx = nodes["ESX-01"]
    assert lee.patch(f"/v1/systems/{esx['id']}", json={"runs_on_id": nodes["WEB-01"]["id"]}).status_code == 422


def test_bulletin_compose_publish_start_and_ack(demo, db, client_for):
    ivy, ian, bob, mara = client_for("ivy"), client_for("ian"), client_for("bob"), client_for("mara")
    b1 = inv_by_prefix(demo, "Finance workstation")
    ttps = ivy.ok("get", f"/v1/investigations/{b1.id}/ttp-reports")
    draft = ivy.ok("post", "/v1/intel/bulletins/from-ttp-reports", json={"ttp_report_ids": [t["id"] for t in ttps]})
    assert "T1059.001" in draft["technique_ids"] and any(i["value"] == "203.0.113.44" for i in draft["indicators"])
    detail = ivy.ok("get", f"/v1/intel/bulletins/{draft['id']}")
    assert {s["attack_id"] for s in detail["sources"]} >= {"T1566.001", "T1071.001"}
    ivy.ok(
        "patch",
        f"/v1/intel/bulletins/{draft['id']}",
        json={
            "all_workspaces": False,
            "workspace_ids": [demo["ws"]["blue-2"].id],
            "what_to_look_for": "Office spawning PowerShell",
        },
    )
    assert ivy.post(f"/v1/intel/bulletins/{draft['id']}/publish", json={}).status_code == 403  # Intel lead publishes
    ian.ok("post", f"/v1/intel/bulletins/{draft['id']}/publish", json={})
    seen = bob.ok("get", f"/v1/workspaces/{demo['ws']['blue-2'].id}/bulletins")
    mine = next(x for x in seen if x["id"] == draft["id"])
    assert "sources" not in mine and "Blue team 1" not in json.dumps(mine)
    assert not any(
        x["id"] == draft["id"]
        for x in client_for("lee").ok("get", f"/v1/workspaces/{demo['ws']['blue-1'].id}/bulletins")
    )
    started = bob.ok(
        "post", f"/v1/bulletins/{draft['id']}/start-investigation", json={"workspace_id": demo["ws"]["blue-2"].id}
    )
    assert started["investigation"]["bulletin_id"] == draft["id"]
    cards = bob.ok("get", f"/v1/investigations/{started['investigation']['id']}/cards")
    assert any(ch["value"] == "203.0.113.44" for c in cards for ch in c["chips"])
    assert ivy.patch(f"/v1/intel/bulletins/{draft['id']}", json={"title": "x"}).status_code == 409
    mara.ok("post", f"/v1/management/bulletins/{draft['id']}/acknowledge", json={})
    assert next(x for x in mara.ok("get", "/v1/management/bulletins") if x["id"] == draft["id"])["acknowledged"] is True


def test_scheduled_bulletin_published_by_worker(demo, db, client_for):
    ian = client_for("ian")
    b = ian.ok("post", "/v1/intel/bulletins", json={"title": "Scheduled note", "body": "x"})
    when = (utcnow() + timedelta(hours=1)).isoformat()
    out = ian.ok("post", f"/v1/intel/bulletins/{b['id']}/publish", json={"scheduled_for": when})
    assert out["status"] == "scheduled"
    assert publish_scheduled_bulletins() == 0
    row = db.get(Bulletin, b["id"])
    row.scheduled_for = utcnow() - timedelta(minutes=1)
    db.commit()
    assert publish_scheduled_bulletins() == 1
    assert any(
        x["id"] == b["id"] for x in client_for("bob").ok("get", f"/v1/workspaces/{demo['ws']['blue-2'].id}/bulletins")
    )


def _intake_headers(admin: UserClient, anon: UserClient, ws_id: str) -> dict[str, str]:
    """An API client that may open investigations in the workspace, signed in by token."""
    cl = admin.ok(
        "post",
        "/v1/admin/api-clients",
        json={"name": "siem", "scopes": ["investigations:create"], "workspace_ids": [ws_id]},
    )
    tok = anon.http.post(
        "/v1/oauth/token",
        data={"grant_type": "client_credentials", "client_id": cl["client_id"], "client_secret": cl["client_secret"]},
    ).json()["access_token"]
    return {"Authorization": f"Bearer {tok}"}


def test_intake_and_ioc_import(app, demo, client_for):
    admin, bob = client_for("admin"), client_for("bob")
    ws2 = demo["ws"]["blue-2"].id
    anon = UserClient(app)
    h = _intake_headers(admin, anon, ws2)
    payload = {
        "rule": {"name": "Beacon to rare domain"},
        "desc": "60s interval",
        "@timestamp": "2026-09-23T10:00:00Z",
        "obs": [{"kind": "domain", "value": "rare.example"}, {"kind": "ip", "value": "198.51.100.61"}],
    }
    r = anon.http.post(
        f"/v1/workspaces/{ws2}/intake",
        headers=h,
        json={
            "payload": payload,
            "mapping": {"title": "rule.name", "summary": "desc", "timestamp": "@timestamp", "entities": "obs"},
        },
    )
    assert r.status_code == 201, r.text
    inv = r.json()
    assert inv["status"] == "draft"
    board = bob.ok("get", f"/v1/investigations/{inv['id']}")
    assert (
        board["investigation"]["title"] == "Beacon to rare domain"
        and board["investigation"]["origin_detail"] == "intake"
    )
    assert {"rare.example", "198.51.100.61"} <= {
        e["value"] for e in bob.ok("get", f"/v1/investigations/{inv['id']}/observables")
    }
    assert len(bob.ok("get", f"/v1/investigations/{inv['id']}/events")) == 1
    assert (
        anon.http.post(
            f"/v1/workspaces/{demo['ws']['blue-1'].id}/intake", headers=h, json={"payload": payload}
        ).status_code
        == 404
    )
    bob.ok("patch", f"/v1/investigations/{inv['id']}", json={"status": "open"})
    r = bob.post(
        f"/v1/workspaces/{ws2}/observables/import",
        files={"file": ("b.json", io.BytesIO(json.dumps(STIX_BUNDLE).encode()), "application/json")},
    )
    assert r.json() == {"parsed": 2, "created": 2}
    assert (
        bob.post(
            f"/v1/workspaces/{ws2}/observables/import",
            files={"file": ("m.json", io.BytesIO(json.dumps(MISP_EVENT).encode()), "application/json")},
        ).json()["created"]
        == 2
    )
    assert (
        bob.post(
            f"/v1/workspaces/{ws2}/observables/import", files={"file": ("i.csv", io.BytesIO(IOC_CSV), "text/csv")}
        ).json()["created"]
        == 2
    )


def test_admin_user_import_and_pipeline_validation(demo, client_for):
    admin = client_for("admin")
    r = admin.post("/v1/admin/import/users", files={"file": ("u.csv", io.BytesIO(USERS_CSV), "text/csv")}).json()
    assert r["created"] == 2 and any("wizard" in e for e in r["errors"])
    me = UserClient(admin.http.app, "new@demo.test", "pw-new-person-1").me
    assert set(me["apps"]) == {"investigator", "gold"} and me["user"]["tlp_clearance"] == "GREEN"
    assert (
        admin.put(
            "/v1/admin/pipeline",
            json={"stages": [{"key": "management", "kind": "internal", "owner_role": "management"}]},
        ).status_code
        == 422
    )
    assert (
        admin.put(
            "/v1/admin/pipeline",
            json={
                "stages": [
                    {"key": "intel", "kind": "internal", "owner_role": "intel"},
                    {"key": "x", "kind": "external"},
                ]
            },
        ).status_code
        == 422
    )
    assert client_for("lee").get("/v1/admin/users").status_code == 403


def test_band_lock_can_be_cleared_and_ttp_lines_name_their_board(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    s = next(x for x in lee.ok("get", f"/v1/workspaces/{ws}/systems") if x["label"] == "192.0.2.200")
    assert lee.ok("patch", f"/v1/systems/{s['id']}", json={"band": "red"})["band_locked"] is True
    node = next(n for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"] if n["id"] == s["id"])
    assert node["band"] == "red" and node["band_locked"] is True  # the map can show the lock
    # back to automatic (defect 41): the address decides the band again at once
    out = lee.ok("patch", f"/v1/systems/{s['id']}", json={"band_locked": False})
    assert out["band"] == s["band"] != "red" and out["band_locked"] is False
    lines = lee.ok("get", f"/v1/workspaces/{ws}/map?layers=ttp")["lines"]
    b1 = inv_by_prefix(demo, "Finance workstation")
    assert lines and all(line["layer"] == "ttp" for line in lines)
    assert any(line["investigation_id"] == b1.id and line["key"] == "BLUE1-T1" for line in lines)


def test_guests_are_laid_out_beside_their_host(demo, client_for):
    lee = client_for("lee")
    nodes = {n["label"]: n for n in lee.ok("get", f"/v1/workspaces/{demo['ws']['blue-1'].id}/map")["nodes"]}
    esx = nodes["ESX-01"]
    for vm in ("WEB-01", "WEB-02"):
        assert nodes[vm]["runs_on_id"] == esx["id"]
        # same tile as the host, close enough for the map to draw one host frame around them
        assert nodes[vm]["subnet_id"] == esx["subnet_id"]
        assert abs(nodes[vm]["x"] - esx["x"]) <= 0.3 and abs(nodes[vm]["y"] - esx["y"]) <= 0.2, (vm, nodes[vm], esx)


def test_a_map_too_large_to_draw_keeps_the_busy_systems_and_says_so(demo, client_for, monkeypatch):
    """Regression (defect 4): above the node cap the live map came back empty."""
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    full = lee.ok("get", f"/v1/workspaces/{ws}/map")
    assert full["truncated"] is None
    busy = {n["id"] for n in full["nodes"] if n["events"]}
    assert busy and len(busy) + 2 < len(full["nodes"])
    monkeypatch.setattr(map_context, "MAP_MAX_NODES", len(busy) + 2)
    capped = lee.ok("get", f"/v1/workspaces/{ws}/map")
    ids = {n["id"] for n in capped["nodes"]}
    assert len(ids) == len(busy) + 2 and busy <= ids
    assert capped["truncated"] == {"shown": len(busy) + 2, "total": len(full["nodes"])}


def test_starting_twice_from_one_bulletin_opens_the_same_board(demo, client_for):
    """Regression (defect 15): two people starting from one bulletin created two boards."""
    ian, lee, alice = client_for("ian"), client_for("lee"), client_for("alice")
    ws = demo["ws"]["blue-1"].id
    b = ian.ok(
        "post",
        "/v1/intel/bulletins",
        json={"title": "Hunt for upd.exe", "body": "Look for upd.exe", "all_workspaces": False, "workspace_ids": [ws]},
    )
    ian.ok("post", f"/v1/intel/bulletins/{b['id']}/publish", json={})
    first = lee.post(f"/v1/bulletins/{b['id']}/start-investigation", json={"workspace_id": ws})
    assert first.status_code == 201
    second = alice.post(f"/v1/bulletins/{b['id']}/start-investigation", json={"workspace_id": ws})
    assert second.status_code == 200 and second.json()["existing"] is True
    assert second.json()["investigation"]["id"] == first.json()["investigation"]["id"]
    started = [i for i in lee.ok("get", f"/v1/workspaces/{ws}/investigations") if i.get("bulletin_id") == b["id"]]
    assert len(started) == 1


def test_workspace_replays_carry_evidence_and_boards(demo, client_for):
    """Regression (defect 45): workspace and board-scope replays had no evidence thumbnails."""
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    b = new_board(lee, ws, host="WKS-OPS-12", ip="198.51.100.98")
    for params in ({"scope": "investigation", "investigation_id": b["id"]}, {"scope": "workspace", "workspace_id": ws}):
        kf = lee.ok("get", "/v1/replay", params=params)
        step = next(s for s in kf["steps"] if b["event"]["id"] in s["events"])
        assert step["card"]["investigation"]["id"] == b["id"]
        assert [t["id"] for t in step["card"]["evidence_thumbs"]] == [b["evidence"]["id"]]
