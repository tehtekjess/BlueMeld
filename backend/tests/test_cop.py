"""Common Operating Picture: COP v0, releases by layer, import with a diff that
keeps local edits, "Import from COP", Intel linking and promotion, what teams and Management may
see, and the network model's propagation rules."""

from __future__ import annotations

import io
import json
from collections.abc import Callable
from typing import Any

import pytest

from bluemeld.cop.models import CopRelease

from conftest import UserClient
from helpers import add_connection, outbox

CMDB_CSV = (
    b"hostname,ip,role,subnet,owner,runs_on\n"
    b"HV-9,10.9.9.9,Hypervisor,10.9.9.0/24,IT,\n"
    b"APP-9,10.9.9.10,App server,10.9.9.0/24,IT,HV-9\n"
)


def _cop(c: UserClient, label: str) -> Any:
    return next(s for s in c.ok("get", "/v1/cop/systems") if s["label"] == label)


def _contain(client_for: Callable[[str], UserClient], ws_id: str, host: str) -> None:
    """Lee asks to isolate the host; Intel endorses, Management approves, Gold contains it."""
    lee = client_for("lee")
    b = lee.ok("post", f"/v1/workspaces/{ws_id}/investigations", json={"title": f"Contain {host}"})["investigation"][
        "id"
    ]
    ar = lee.ok(
        "post",
        f"/v1/investigations/{b}/action-requests",
        json={"action_key": "isolate_host_edr", "target": host, "urgency": "urgent"},
    )
    client_for("ivy").ok("post", f"/v1/action-requests/{ar['id']}/endorse", json={})
    client_for("mara").ok("post", f"/v1/action-requests/{ar['id']}/approve", json={})
    client_for("gus").ok("post", f"/v1/gold/tasks/{ar['id']}/executed", json={"outcome": "contained"})


def _state(c: UserClient, ws: str, label: str) -> Any:
    return {n["label"]: n["state"] for n in c.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}[label]


def test_cop_v0_released_and_imported(demo, client_for):
    ivy, lee, bob = client_for("ivy"), client_for("lee"), client_for("bob")
    systems = ivy.ok("get", "/v1/cop/systems")
    assert len(systems) == 15
    fs = _cop(ivy, "FS-01")
    assert {w["workspace_name"] for w in fs["linked"]} == {"Blue team 1", "Blue team 2"}
    web = _cop(ivy, "WEB-01")
    assert web["runs_on_id"] == _cop(ivy, "ESX-01")["id"] and web["kind"] == "vm"
    for c, ws in ((lee, "blue-1"), (bob, "blue-2")):
        rels = c.ok("get", f"/v1/workspaces/{demo['ws'][ws].id}/cop/releases")
        assert rels[0]["number"] == 1 and rels[0]["imported_at"] and rels[0]["pending"]["new"] == 0
    assert lee.get("/v1/cop/map").status_code == 403 and lee.get("/v1/cop/releases").status_code == 403


def test_later_release_arrives_as_a_diff_that_keeps_local_edits(demo, client_for):
    ivy, ian, lee = client_for("ivy"), client_for("ian"), client_for("lee")
    ws1 = demo["ws"]["blue-1"].id
    fs, wks = _cop(ivy, "FS-01"), _cop(ivy, "WKS-FIN-07")
    # the team edits one system locally; Intel changes both in the COP and adds a machine
    local = next(s for s in lee.ok("get", f"/v1/workspaces/{ws1}/systems") if s["label"] == "WKS-FIN-07")
    lee.ok("patch", f"/v1/systems/{local['id']}", json={"role": "Accounts payable (isolated)"})
    ivy.ok("patch", f"/v1/cop/systems/{fs['id']}", json={"role": "File server (finance and HR shares)"})
    ivy.ok("patch", f"/v1/cop/systems/{wks['id']}", json={"role": "Finance workstation (AP lead)"})
    ivy.ok(
        "post",
        "/v1/cop/systems",
        json={
            "label": "BACKUP-01",
            "role": "Backup server",
            "identifiers": [{"type": "host", "value": "BACKUP-01"}, {"type": "ip", "value": "10.4.1.40"}],
        },
    )
    assert (
        ivy.post("/v1/intel/cop/releases", json={"layers": ["baseline"], "workspace_ids": [ws1]}).status_code == 403
    )  # the Intel lead releases
    r2 = ian.ok(
        "post", "/v1/intel/cop/releases", json={"title": "COP v1", "layers": ["baseline"], "workspace_ids": [ws1]}
    )
    rows = {x["label"]: x for x in lee.ok("get", f"/v1/workspaces/{ws1}/cop/releases/{r2['id']}/diff")["systems"]}
    assert rows["BACKUP-01"]["status"] == "new"
    assert rows["FS-01"]["status"] == "changed" and rows["FS-01"]["changes"][0]["locally_edited"] is False
    wchg = rows["WKS-FIN-07"]["changes"][0]
    assert wchg["locally_edited"] is True and wchg["local"] == "Accounts payable (isolated)"
    assert lee.ok("post", f"/v1/workspaces/{ws1}/cop/releases/{r2['id']}/import", json={"all": True}) == {
        "created": 1,
        "linked": 0,
        "updated": 1,
        "kept_local": 1,
    }
    after = {s["label"]: s for s in lee.ok("get", f"/v1/workspaces/{ws1}/systems")}
    assert after["FS-01"]["role"] == "File server (finance and HR shares)"
    assert after["WKS-FIN-07"]["role"] == "Accounts payable (isolated)"  # theirs, kept
    assert {i["value"] for i in after["BACKUP-01"]["identifiers"]} == {"BACKUP-01", "10.4.1.40"} and after["BACKUP-01"][
        "band"
    ] == "blue"
    # Blue team 2 never received this release
    bob = client_for("bob")
    assert all(r["id"] != r2["id"] for r in bob.ok("get", f"/v1/workspaces/{demo['ws']['blue-2'].id}/cop/releases"))
    assert bob.get(f"/v1/workspaces/{demo['ws']['blue-2'].id}/cop/releases/{r2['id']}/diff").status_code == 404


def test_unreleased_content_and_import_from_cop(demo, client_for):
    ivy, ian, bob = client_for("ivy"), client_for("ian"), client_for("bob")
    ws2 = demo["ws"]["blue-2"].id
    ivy.ok(
        "post",
        "/v1/cop/systems",
        json={"label": "SECRET-COP-1", "identifiers": [{"type": "host", "value": "SECRET-COP-1"}]},
    )
    assert bob.ok("get", f"/v1/workspaces/{ws2}/cop/lookup?value=SECRET-COP-1") == []
    assert "SECRET-COP-1" not in json.dumps(bob.ok("get", f"/v1/workspaces/{ws2}/cop/releases"))
    r = ian.ok("post", "/v1/intel/cop/releases", json={"layers": ["baseline"], "workspace_ids": [ws2]})
    hit = bob.ok("get", f"/v1/workspaces/{ws2}/cop/lookup?value=secret-cop-1")
    assert hit and hit[0]["label"] == "SECRET-COP-1" and hit[0]["release_id"] == r["id"]
    out = bob.ok(
        "post",
        f"/v1/workspaces/{ws2}/cop/releases/{r['id']}/import",
        json={"cop_system_ids": [hit[0]["cop_system_id"]]},
    )
    assert out["created"] == 1
    assert bob.post(f"/v1/workspaces/{ws2}/cop/releases/{r['id']}/import", json={}).status_code == 422


def test_layers_never_name_the_team_and_management_reads_the_cop(demo, client_for):
    ian, mara, bob = client_for("ian"), client_for("mara"), client_for("bob")
    r = ian.ok(
        "post",
        "/v1/intel/cop/releases",
        json={
            "title": "Actor picture",
            "layers": ["baseline", "red_infra", "actor_ttps"],
            "management_only": True,
            "tlp": "AMBER",
        },
    )
    assert r["counts"]["ttp_lines"] >= 4
    full = mara.ok("get", f"/v1/cop/releases/{r['id']}")
    text = json.dumps(full)
    assert "203.0.113.44" in text and "cdn-update-service.net" in text  # red infrastructure from vetted IOCs
    assert "Blue team" not in text and demo["ws"]["blue-1"].id not in text and "BLUE1-T" not in text
    lines = full["snapshot"]["ttp_lines"]
    assert {line["actor"]["name"] for line in lines} == {"INVOICE SPIDER"}
    assert all(
        r["id"] != r2["id"] for r2 in bob.ok("get", f"/v1/workspaces/{demo['ws']['blue-2'].id}/cop/releases")
    )  # management only
    m = mara.ok("get", "/v1/cop/map")
    labels = {n["id"]: n["label"] for n in m["nodes"]}
    assert any(labels.get(line["to"]) == "FS-01" and line["attack_id"] == "T1021.002" for line in m["lines"])
    assert {n["label"]: n["state"] for n in m["nodes"]}["FS-01"] == "compromised"
    assert mara.ok("get", f"/v1/cop/map?actor_id={lines[0]['actor']['id']}")["lines"]


def test_link_candidates_promote_and_link(demo, client_for):
    ivy, bob, lee = client_for("ivy"), client_for("bob"), client_for("lee")
    ws2 = demo["ws"]["blue-2"].id
    b = bob.ok("post", f"/v1/workspaces/{ws2}/investigations", json={"title": "Beacon on blue-2"})["investigation"][
        "id"
    ]
    add_connection(bob, b, "WKS-FIN-07", "198.51.100.23")
    cands = ivy.ok("get", "/v1/cop/link-candidates")
    promo = next(c for c in cands if c["kind"] == "promote" and c["value"] == "198.51.100.23")
    assert {s["workspace_name"] for s in promo["systems"]} == {"Blue team 1", "Blue team 2"}
    assert lee.get("/v1/cop/link-candidates").status_code == 403
    first = ivy.ok(
        "post", "/v1/cop/links", json={"system_id": promo["systems"][0]["id"], "also_link": [promo["systems"][1]["id"]]}
    )
    assert first["linked"] == [promo["systems"][1]["id"]]
    cop = next(s for s in ivy.ok("get", "/v1/cop/systems") if s["id"] == first["cop_system_id"])
    assert cop["layer"] == "red_infra" and len(cop["linked"]) == 2
    assert bob.post("/v1/cop/links", json={"system_id": promo["systems"][1]["id"]}).status_code == 403


def test_network_model_decides_propagation(demo, client_for):
    admin, lee, mara, bob = (client_for(x) for x in ("admin", "lee", "mara", "bob"))
    ws1, ws2 = demo["ws"]["blue-1"].id, demo["ws"]["blue-2"].id
    # an exercise: each team's enclave is its own copy; nothing propagates
    _contain(client_for, ws1, "WKS-OPS-11")
    assert _state(lee, ws1, "WKS-OPS-11") == "contained" and _state(bob, ws2, "WKS-OPS-11") == "untouched"
    hr1 = next(s for s in lee.ok("get", f"/v1/workspaces/{ws1}/systems") if s["label"] == "WKS-HR-02")
    lee.ok("post", f"/v1/systems/{hr1['id']}/identifiers", json={"type": "mac", "value": "00:1a:2b:3c:4d:5e"})
    hr2 = next(s for s in bob.ok("get", f"/v1/workspaces/{ws2}/systems") if s["label"] == "WKS-HR-02")
    assert "00:1a:2b:3c:4d:5e" not in {i["value"] for i in hr2["identifiers"]}
    # a real incident: linked systems are one machine
    assert admin.put("/v1/admin/organization", json={"settings": {"network_model": "one_big_lan"}}).status_code == 422
    admin.ok("put", "/v1/admin/organization", json={"settings": {"network_model": "shared_network"}})
    _contain(client_for, ws1, "WKS-HR-02")
    assert _state(bob, ws2, "WKS-HR-02") == "contained"
    lee.ok("post", f"/v1/systems/{hr1['id']}/identifiers", json={"type": "host", "value": "wks-hr-02.corp.local"})
    hr2 = next(s for s in bob.ok("get", f"/v1/workspaces/{ws2}/systems") if s["label"] == "WKS-HR-02")
    assert "wks-hr-02.corp.local" in {i["value"] for i in hr2["identifiers"]}
    # the actor replay runs once across the COP
    spider = next(a for a in mara.ok("get", "/v1/threat-actors") if a["name"] == "INVOICE SPIDER")
    rep = mara.ok("get", f"/v1/threat-actors/{spider['id']}/replay")
    assert rep["mode"] == "cop" and len(rep["keyframes"]["steps"]) == 4
    assert "Blue team" not in json.dumps(rep)


def test_build_cop_from_csv(demo, client_for):
    admin, lee = client_for("admin"), client_for("lee")
    assert lee.post("/v1/cop/build", files={"file": ("cmdb.csv", io.BytesIO(CMDB_CSV), "text/csv")}).status_code == 403
    out = admin.post("/v1/cop/build", files={"file": ("cmdb.csv", io.BytesIO(CMDB_CSV), "text/csv")})
    assert out.status_code == 201, out.text
    assert out.json()["systems_created"] == 2 and out.json()["subnets"] == 1


def test_imported_red_infrastructure_stays_red(demo, client_for):
    """A team importing the red-infrastructure layer gets the adversary's systems in red space:
    the release's band is locked, not re-banded as inventory."""
    ian, bob = client_for("ian"), client_for("bob")
    ws2 = demo["ws"]["blue-2"].id
    r = ian.ok(
        "post",
        "/v1/intel/cop/releases",
        json={"title": "Red infra", "layers": ["baseline", "red_infra"], "workspace_ids": [ws2]},
    )
    rows = [
        x
        for x in bob.ok("get", f"/v1/workspaces/{ws2}/cop/releases/{r['id']}/diff")["systems"]
        if x["layer"] == "red_infra" and x["status"] == "new"
    ]
    assert rows and all(x["band"] == "red" for x in rows)
    bob.ok(
        "post",
        f"/v1/workspaces/{ws2}/cop/releases/{r['id']}/import",
        json={"cop_system_ids": [x["cop_system_id"] for x in rows]},
    )
    nodes = {n["label"]: n for n in bob.ok("get", f"/v1/workspaces/{ws2}/map")["nodes"]}
    systems = {s["label"]: s for s in bob.ok("get", f"/v1/workspaces/{ws2}/systems")}
    for x in rows:
        assert systems[x["label"]]["band"] == "red" and systems[x["label"]]["band_locked"] is True
        assert nodes[x["label"]]["x"] < 0.31, nodes[x["label"]]  # drawn in the red column


def test_red_infrastructure_links_the_teams_own_systems_so_actor_lines_draw(demo, client_for):
    ian, mara = client_for("ian"), client_for("mara")
    before = len(mara.ok("get", "/v1/cop/map")["lines"])
    ian.ok(
        "post",
        "/v1/intel/cop/releases",
        json={
            "title": "Red infra",
            "layers": ["baseline", "red_infra", "actor_ttps"],
            "workspace_ids": [demo["ws"]["blue-1"].id],
        },
    )
    cop = mara.ok("get", "/v1/cop/map")
    ids = {n["id"] for n in cop["nodes"]}
    drawn = [l for l in cop["lines"] if l["from"] in ids and l["to"] in ids]
    red = {n["id"] for n in cop["nodes"] if n["band"] == "red"}
    assert any(l["to"] in red or l["from"] in red for l in drawn), cop["lines"]  # C2 and exfiltration reach red space
    assert len(cop["lines"]) >= before
    assert not ian.ok("get", "/v1/cop/link-candidates") or all(
        c["kind"] != "link"
        or c["system"]["workspace_name"] != "Blue team 1"
        or c["cop_system"] is None
        or c["cop_system"]["label"] not in ("203.0.113.44", "198.51.100.23")
        for c in ian.ok("get", "/v1/cop/link-candidates")
    )


def test_mark_as_imported_only_records_the_release(demo, client_for):
    """Regression (defect 3): "Mark as imported" imported every system of the release."""
    ivy, ian, lee = client_for("ivy"), client_for("ian"), client_for("lee")
    ws1 = demo["ws"]["blue-1"].id
    ivy.ok(
        "post",
        "/v1/cop/systems",
        json={"label": "MARK-ONLY-01", "identifiers": [{"type": "host", "value": "MARK-ONLY-01"}]},
    )
    ivy.ok(
        "post",
        "/v1/cop/systems",
        json={"label": "MARK-ONLY-02", "identifiers": [{"type": "host", "value": "MARK-ONLY-02"}]},
    )
    r = ian.ok(
        "post",
        "/v1/intel/cop/releases",
        json={"title": "Two new machines", "layers": ["baseline"], "workspace_ids": [ws1]},
    )
    before = {s["label"] for s in lee.ok("get", f"/v1/workspaces/{ws1}/systems")}
    out = lee.ok("post", f"/v1/workspaces/{ws1}/cop/releases/{r['id']}/import", json={"mark_only": True})
    assert out == {"created": 0, "linked": 0, "updated": 0, "kept_local": 0}
    assert {s["label"] for s in lee.ok("get", f"/v1/workspaces/{ws1}/systems")} == before
    rel = next(x for x in lee.ok("get", f"/v1/workspaces/{ws1}/cop/releases") if x["id"] == r["id"])
    assert rel["imported_at"] and rel["pending"]["new"] == 2  # recorded, and the new machines still wait
    # importing the ticked rows brings exactly those in
    new = [
        x for x in lee.ok("get", f"/v1/workspaces/{ws1}/cop/releases/{r['id']}/diff")["systems"] if x["status"] == "new"
    ]
    pick = next(x for x in new if x["label"] == "MARK-ONLY-01")
    assert (
        lee.ok(
            "post",
            f"/v1/workspaces/{ws1}/cop/releases/{r['id']}/import",
            json={"cop_system_ids": [pick["cop_system_id"]]},
        )["created"]
        == 1
    )
    after = {s["label"] for s in lee.ok("get", f"/v1/workspaces/{ws1}/systems")}
    assert "MARK-ONLY-01" in after and "MARK-ONLY-02" not in after


BAD_IDENTIFIERS: list[tuple[str, list[Any]]] = [
    ("without a value", [{"type": "host"}]),
    ("a value that is not text", [{"type": "host", "value": 5}]),
    ("a type that is not text", [{"type": ["host"], "value": "NEW-01"}]),
    ("not an object", ["NEW-01"]),
]


@pytest.mark.regression
@pytest.mark.parametrize("identifiers", [b[1] for b in BAD_IDENTIFIERS], ids=[b[0] for b in BAD_IDENTIFIERS])
def test_a_cop_system_with_a_malformed_identifier_is_refused(demo, client_for, identifiers):
    """Regression: a COP system named only by an identifier without a value answered 500
    (KeyError), and one whose value was not text did too."""
    ivy = client_for("ivy")
    before = len(ivy.ok("get", "/v1/cop/systems"))

    r = ivy.post("/v1/cop/systems", json={"identifiers": identifiers})

    assert r.status_code == 422 and len(ivy.ok("get", "/v1/cop/systems")) == before


@pytest.mark.regression
def test_a_cop_system_without_a_label_is_named_by_its_first_identifier_with_a_value(demo, client_for):
    """Regression: it was named by its first identifier, blank or not, so it could have no name."""
    ivy = client_for("ivy")

    made = ivy.ok(
        "post",
        "/v1/cop/systems",
        json={"identifiers": [{"type": "host", "value": ""}, {"type": "host", "value": "NEW-01"}]},
    )

    assert next(s for s in ivy.ok("get", "/v1/cop/systems") if s["id"] == made["id"])["label"] == "NEW-01"


# ---- releases (SPEC 2.13, 1.5) --------------------------------------------------------------


def test_a_release_goes_to_workspaces_or_to_management_only(demo, client_for):
    r = client_for("ian").post("/v1/intel/cop/releases", json={"layers": ["baseline"]})

    assert (r.status_code, r.json()["detail"]) == (
        422,
        "Pick the workspaces to release to, or release to Management only",
    )


def test_a_release_is_baseline_and_amber_by_default_and_numbered_next(demo, client_for):
    ian = client_for("ian")
    first = ian.ok("post", "/v1/intel/cop/releases", json={"workspace_ids": [demo["ws"]["blue-1"].id]})

    second = ian.ok("post", "/v1/intel/cop/releases", json={"management_only": True})

    assert (first["layers"], first["tlp"], second["number"]) == (["baseline"], "AMBER", first["number"] + 1)


def test_a_release_is_announced_and_audited(demo, db, client_for):
    release = client_for("ian").ok("post", "/v1/intel/cop/releases", json={"management_only": True})

    announced = [o.payload["release"]["id"] for o in outbox(db, "cop.released")]
    audited = client_for("admin").ok("get", "/v1/admin/audit", params={"action": "cop.released"})
    assert release["id"] in announced and release["id"] in [e["target_id"] for e in audited]


@pytest.mark.parametrize(("who", "listed"), [("mara", False), ("casey", True)], ids=["amber", "red"])
def test_management_reads_cop_releases_within_its_clearance(demo, client_for, who, listed):
    release = client_for("ian").ok("post", "/v1/intel/cop/releases", json={"tlp": "RED", "management_only": True})

    releases = client_for(who).ok("get", "/v1/cop/releases")

    assert (release["id"] in {r["id"] for r in releases}) is listed


def test_the_intel_cell_retires_a_cop_system_and_it_leaves_the_list(demo, client_for):
    ivy = client_for("ivy")
    system = ivy.ok(
        "post", "/v1/cop/systems", json={"label": "OLD-01", "identifiers": [{"type": "host", "value": "OLD-01"}]}
    )

    ivy.ok("patch", f"/v1/cop/systems/{system['id']}", json={"retired": True})

    assert system["id"] not in {s["id"] for s in ivy.ok("get", "/v1/cop/systems")}


@pytest.mark.parametrize(
    ("stored", "band"),
    [({"band": "red", "is_blue": False}, "red"), ({"is_blue": False}, "grey"), ({"is_blue": True}, "blue")],
    ids=["band", "flag-only-grey", "flag-only-blue"],
)
def test_an_imported_subnet_takes_the_released_subnets_space(demo, db, client_for, stored, band):
    """A team's subnet made by an import is in the released subnet's space; a release made before
    subnets had a band (0012_subnet_band) stored only `is_blue`: blue when set, else grey."""
    bob, ws2 = client_for("bob"), demo["ws"]["blue-2"].id
    r = client_for("ian").ok("post", "/v1/intel/cop/releases", json={"layers": ["baseline"], "workspace_ids": [ws2]})
    release = db.get(CopRelease, r["id"])
    assert release is not None
    snap = release.snapshot_json
    node = next(n for n in snap["nodes"] if n.get("subnet_id"))
    released = [
        (
            {"id": s["id"], "name": s["name"], "zone": s["zone"], "cidr": "10.99.0.0/24", **stored}
            if s["id"] == node["subnet_id"]
            else s
        )
        for s in snap["subnets"]
    ]
    release.snapshot_json = {**snap, "subnets": released}
    db.commit()

    bob.ok("post", f"/v1/workspaces/{ws2}/cop/releases/{r['id']}/import", json={"cop_system_ids": [node["id"]]})

    subnets = {s["cidr"]: s for s in bob.ok("get", f"/v1/workspaces/{ws2}/environment/subnets")}
    assert subnets["10.99.0.0/24"]["band"] == band


def test_the_cop_map_carries_each_subnets_band(demo, client_for):
    subnets = client_for("ivy").ok("get", "/v1/cop/map")["subnets"]

    assert subnets and {(s["band"], s["is_blue"]) for s in subnets} == {("blue", True)}
