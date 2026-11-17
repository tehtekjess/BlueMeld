"""Device types: what the map draws for a system (firewall, switch, workstation...). Empty means
the map infers it from the role, name, and kind; a CMDB column, a person, or the COP can set it."""

from __future__ import annotations

import io

import pytest

from bluemeld.environment.systems import device_type_of

BRANCH_CSV = (
    b"hostname,ip,role,type,subnet\n"
    b"FW-9,10.9.2.1,Branch perimeter,Firewall,10.9.2.0/24\n"
    b"AP-9,10.9.2.5,Branch wireless,Access point,10.9.2.0/24\n"
    b"PRN-9,10.9.2.9,Branch printer,,10.9.2.0/24\n"
)


@pytest.mark.parametrize(
    "text,expected",
    [
        ("Firewall", "firewall"),
        ("Cisco ASA firewall", "firewall"),
        ("Domain Controller", "domain_controller"),
        ("access-point", "access_point"),
        ("WAP", "access_point"),
        ("VPN concentrator", "vpn"),
        ("Core switch", "switch"),
        ("Linux server", "server"),
        ("Desktop", "workstation"),
        ("virtual machine", "virtual_machine"),
        ("Something else", ""),
        ("", ""),
    ],
)
def test_free_text_becomes_a_device_type(text, expected):
    assert device_type_of(text) == expected


def test_demo_network_gear_and_editing(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    nodes = {n["label"]: n for n in lee.ok("get", f"/v1/workspaces/{ws}/map")["nodes"]}
    assert (nodes["FW-01"]["device_type"], nodes["CORE-SW-01"]["device_type"], nodes["WAP-FIN-01"]["device_type"]) == (
        "firewall",
        "switch",
        "access_point",
    )
    assert nodes["DC-01"]["device_type"] == ""  # inferred on the map from "Domain controller"
    sid = nodes["WKS-OPS-11"]["id"]
    assert lee.ok("patch", f"/v1/systems/{sid}", json={"device_type": "laptop"})["device_type"] == "laptop"
    assert lee.patch(f"/v1/systems/{sid}", json={"device_type": "toaster"}).status_code == 422
    assert lee.ok("patch", f"/v1/systems/{sid}", json={"device_type": ""})["device_type"] == ""


def test_csv_device_column(demo, client_for):
    lee = client_for("lee")
    ws = demo["ws"]["blue-1"].id
    up = lee.post(
        f"/v1/workspaces/{ws}/environment/uploads", files={"file": ("cmdb.csv", io.BytesIO(BRANCH_CSV), "text/csv")}
    )
    lee.ok("post", f"/v1/environment/uploads/{up.json()['id']}/build-map")
    lee.ok("post", f"/v1/environment/uploads/{up.json()['id']}/proposal/accept", json={})
    systems = {s["label"]: s for s in lee.ok("get", f"/v1/workspaces/{ws}/systems")}
    assert (systems["FW-9"]["device_type"], systems["AP-9"]["device_type"], systems["PRN-9"]["device_type"]) == (
        "firewall",
        "access_point",
        "",
    )
    assert systems["FW-9"]["role"] == "Branch perimeter"  # `type` is the device when `role` is present


def test_cop_carries_device_types_to_teams(demo, client_for):
    ivy, ian, lee = client_for("ivy"), client_for("ian"), client_for("lee")
    ws1 = demo["ws"]["blue-1"].id
    cop = {s["label"]: s for s in ivy.ok("get", "/v1/cop/systems")}
    assert cop["FW-01"]["device_type"] == "firewall"
    assert {n["label"]: n for n in ivy.ok("get", "/v1/cop/map")["nodes"]}["EDGE-RTR-01"]["device_type"] == "router"
    assert ivy.patch(f"/v1/cop/systems/{cop['DC-01']['id']}", json={"device_type": "blender"}).status_code == 422
    ivy.ok("patch", f"/v1/cop/systems/{cop['DC-01']['id']}", json={"device_type": "domain_controller"})
    r = ian.ok(
        "post", "/v1/intel/cop/releases", json={"title": "COP v1", "layers": ["baseline"], "workspace_ids": [ws1]}
    )
    row = {x["label"]: x for x in lee.ok("get", f"/v1/workspaces/{ws1}/cop/releases/{r['id']}/diff")["systems"]}[
        "DC-01"
    ]
    assert row["status"] == "changed" and row["changes"] == [
        {
            "field": "device_type",
            "release": "domain_controller",
            "last_import": "",
            "local": "",
            "locally_edited": False,
        }
    ]
    lee.ok("post", f"/v1/workspaces/{ws1}/cop/releases/{r['id']}/import", json={"all": True})
    assert {s["label"]: s for s in lee.ok("get", f"/v1/workspaces/{ws1}/systems")}["DC-01"][
        "device_type"
    ] == "domain_controller"
