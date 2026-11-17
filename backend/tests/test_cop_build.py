"""Building the COP: a CMDB CSV, or a reviewed diagram proposal, becomes COP
subnets, systems with identifiers, shared hosts and links; building again updates what is there."""

from __future__ import annotations

import io
from typing import Any

import pytest

from bluemeld.observables.models import IocState, Observable

from conftest import UserClient
from small_org import SmallOrg

CMDB = (
    b"hostname,ip,role,subnet,owner,criticality,runs_on\n"
    b"APP-1,10.9.9.10,App server,10.9.9.0/24,IT,high,ESX-1\n"
    b"ESX-1,10.9.9.2,Hypervisor,10.9.9.0/24,IT,high,\n"
    b"WIDE-1,10.1.0.5,Jump host,10.0.0.0/8,IT,,\n"
)


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _build(c: UserClient, csv: bytes) -> Any:
    return c.post("/v1/cop/build", files={"file": ("cmdb.csv", io.BytesIO(csv), "text/csv")})


def _map(org: SmallOrg) -> Any:
    return org.intel_lead.ok("get", "/v1/cop/map")


def _nodes(org: SmallOrg) -> dict[str, Any]:
    return {n["label"]: n for n in _map(org)["nodes"]}


def _cidr(org: SmallOrg, node: Any) -> str:
    return str(next(s["cidr"] for s in _map(org)["subnets"] if s["id"] == node["subnet_id"]))


def _accept_reviewed(org: SmallOrg, proposal: dict[str, Any]) -> Any:
    """Build from a CSV, have its proposal read again, and accept the reviewer's edited copy."""
    up = _build(org.admin, b"hostname,ip\nSEED-1,10.7.0.1\n").json()["upload"]
    org.admin.ok("post", f"/v1/environment/uploads/{up['id']}/build-map")
    return org.admin.ok("post", f"/v1/environment/uploads/{up['id']}/proposal/accept", json={"proposal": proposal})


def test_a_cmdb_csv_becomes_cop_systems_and_subnets(org):
    r = _build(org.admin, CMDB)

    assert r.status_code == 201
    assert {k: r.json()[k] for k in ("systems_created", "subnets", "links")} == {
        "systems_created": 3,
        "subnets": 2,
        "links": 0,
    }
    app1 = _nodes(org)["APP-1"]
    assert {(i["type"], i["value"]) for i in app1["identifiers"]} == {("host", "APP-1"), ("ip", "10.9.9.10")}
    assert (app1["role"], app1["owner"], app1["criticality"]) == ("App server", "IT", "high")
    assert app1["band"] == "blue" and app1["layer"] == "baseline" and _cidr(org, app1) == "10.9.9.0/24"
    assert r.json()["upload"]["status"] == "accepted"


def test_a_guest_listed_before_its_host_becomes_a_vm_on_it(org):
    _build(org.admin, CMDB)

    nodes = _nodes(org)

    assert nodes["APP-1"]["kind"] == "vm" and nodes["APP-1"]["runs_on_id"] == nodes["ESX-1"]["id"]
    assert nodes["ESX-1"]["kind"] == "host" and nodes["ESX-1"]["runs_on_id"] is None


def test_a_guest_of_an_unknown_host_stays_a_plain_host(org):
    _build(org.admin, b"hostname,ip,runs_on\nAPP-2,10.9.9.20,NO-SUCH-HOST\n")

    app2 = _nodes(org)["APP-2"]

    assert app2["kind"] == "host" and app2["runs_on_id"] is None


def test_a_guest_of_a_host_already_in_the_cop_runs_on_it(org):
    _build(org.admin, CMDB)

    _build(org.admin, b"hostname,ip,runs_on\nAPP-3,10.9.9.30,esx-1\n")

    nodes = _nodes(org)
    assert nodes["APP-3"]["runs_on_id"] == nodes["ESX-1"]["id"] and nodes["APP-3"]["kind"] == "vm"


def test_building_again_updates_the_systems_already_there(org):
    _build(org.admin, CMDB)

    r = _build(org.admin, b"hostname,ip,role,subnet\nAPP-1,10.9.9.10,Payments API,10.9.9.0/24\n")

    assert r.json()["systems_created"] == 0 and r.json()["subnets"] == 1
    assert _nodes(org)["APP-1"]["role"] == "Payments API" and len(_map(org)["subnets"]) == 2


def test_a_host_found_by_its_address_takes_the_new_name(org):
    _build(org.admin, CMDB)

    r = _build(org.admin, b"hostname,ip\nAPP-1-NEW,10.9.9.10\n")

    assert r.json()["systems_created"] == 0
    app1 = _nodes(org)["APP-1"]
    assert {"APP-1", "APP-1-NEW", "10.9.9.10"} == {i["value"] for i in app1["identifiers"]}


def test_a_host_without_a_subnet_lands_in_the_most_specific_cop_subnet(org):
    _build(org.admin, CMDB)

    _build(org.admin, b"hostname,ip\nNEW-1,10.9.9.77\nNEW-2,10.200.0.1\nNEW-3,192.0.2.1\n")

    nodes = _nodes(org)
    assert _cidr(org, nodes["NEW-1"]) == "10.9.9.0/24"
    assert _cidr(org, nodes["NEW-2"]) == "10.0.0.0/8"
    assert nodes["NEW-3"]["subnet_id"] is None


def test_an_identifier_that_names_another_cop_system_stays_with_it(org):
    _build(org.admin, CMDB)

    _build(org.admin, b"hostname,ip\nAPP-1,10.9.9.2\n")  # APP-1 with ESX-1's address

    nodes = _nodes(org)
    assert "10.9.9.2" in {i["value"] for i in nodes["ESX-1"]["identifiers"]}
    assert "10.9.9.2" not in {i["value"] for i in nodes["APP-1"]["identifiers"]}


def test_a_reviewed_diagram_draws_links_once_and_keeps_its_bands(org):
    proposal = {
        "source": "map_agent",
        "hosts": [
            {"hostname": "FW-1", "ip": "10.5.0.1", "device_type": "firewall", "kind": "network_device"},
            {"hostname": "CORE-1", "ip": "10.5.0.2"},
            {"hostname": "C2-1", "ip": "203.0.113.9", "band": "red"},
            {"hostname": "", "ip": ""},
        ],
        "subnets": [{"cidr": "10.5.0.0/24", "name": "DMZ"}, {"cidr": "not-a-cidr"}],
        "links": [
            {"from": "fw-1", "to": "core-1"},
            {"from": "FW-1", "to": "10.5.0.1"},
            {"from": "core-1", "to": "203.0.113.9"},
            {"from": "fw-1", "to": "nowhere"},
        ],
    }

    first = _accept_reviewed(org, proposal)
    again = _accept_reviewed(org, proposal)

    assert (first["systems_created"], first["subnets"], first["links"]) == (3, 1, 2)
    assert (again["systems_created"], again["links"]) == (0, 0)
    nodes = _nodes(org)
    assert nodes["FW-1"]["device_type"] == "firewall" and nodes["FW-1"]["kind"] == "network_device"
    assert nodes["C2-1"]["band"] == "red" and nodes["C2-1"]["layer"] == "red_infra"
    pairs = {(e["from"], e["to"]) for e in _map(org)["edges"]}
    assert pairs == {(nodes["FW-1"]["id"], nodes["CORE-1"]["id"]), (nodes["CORE-1"]["id"], nodes["C2-1"]["id"])}
    sources = {s["label"]: s["source"] for s in org.intel_lead.ok("get", "/v1/cop/systems")}
    assert sources["FW-1"] == "map_agent" and sources["SEED-1"] == "cmdb"


def test_a_host_known_only_by_its_address_is_named_by_it(org):
    _build(org.admin, CMDB)

    r = _build(org.admin, b"hostname,ip\n,10.9.9.40\n")

    assert r.json()["systems_created"] == 1
    node = _nodes(org)["10.9.9.40"]
    assert [(i["type"], i["value"]) for i in node["identifiers"]] == [("ip", "10.9.9.40")]


def test_a_guest_that_is_not_a_plain_host_keeps_its_kind(org):
    _build(org.admin, CMDB)

    _build(org.admin, b"hostname,ip,kind,runs_on\nPOD-1,10.9.9.50,container,ESX-1\n")

    nodes = _nodes(org)
    assert nodes["POD-1"]["kind"] == "container" and nodes["POD-1"]["runs_on_id"] == nodes["ESX-1"]["id"]


@pytest.mark.regression
@pytest.mark.parametrize("kind", ["toaster", 42, ["vm"]], ids=["unknown", "a number", "a list"])
def test_a_reviewed_host_of_an_unknown_kind_becomes_a_plain_host(org, kind):
    """Regression for KD-9: a reviewer's edited COP diagram proposal stored a system kind outside
    SystemKind on a new COP system."""
    _accept_reviewed(org, {"hosts": [{"hostname": "ODD-2", "ip": "10.7.0.9", "kind": kind}]})

    assert _nodes(org)["ODD-2"]["kind"] == "host"


@pytest.mark.regression
@pytest.mark.parametrize(
    ("fields", "label", "field", "stored"),
    [
        ({"role": 42}, "ODD-3", "role", ""),
        ({"zone": ["DMZ"], "owner": {"team": "IT"}}, "ODD-3", "zone", ""),
        ({"hostname": 42}, "10.7.0.9", "role", ""),
        ({"subnet": ["10.7.0.0/24"]}, "ODD-3", "subnet_id", None),
        ({"runs_on": {"host": "SEED-1"}}, "ODD-3", "runs_on_id", None),
    ],
    ids=["number", "list-and-object", "hostname-not-text", "subnet-not-text", "runs-on-not-text"],
)
def test_a_reviewed_host_field_that_is_not_text_counts_as_missing(org, fields, label, field, stored):
    """Regression (found while fixing KD-9): a reviewer's edited COP proposal with a field that is
    not text (a number, a list) failed the build with a server error."""
    _accept_reviewed(org, {"hosts": [{"hostname": "ODD-3", "ip": "10.7.0.9", **fields}]})

    assert _nodes(org)[label][field] == stored


def test_a_reviewed_proposal_skips_cop_rows_it_cannot_read(org):
    proposal = {
        "hosts": ["ODD-4", {"hostname": "ODD-5", "ip": "10.7.0.5"}],
        "subnets": [{"cidr": 42}, {"cidr": "10.7.0.0/24", "name": ["Lab"], "zone": 7}],
        "links": [["ODD-5", "SEED-1"], {"from": 5, "to": "SEED-1"}],
    }

    made = _accept_reviewed(org, proposal)

    assert (made["systems_created"], made["subnets"], made["links"]) == (1, 1, 0)
    [subnet] = _map(org)["subnets"]
    assert (subnet["cidr"], subnet["name"], subnet["zone"]) == ("10.7.0.0/24", "", "")


def test_a_reviewed_address_that_is_not_an_address_gets_no_subnet(org):
    _build(org.admin, CMDB)

    _accept_reviewed(org, {"hosts": [{"hostname": "ODD-1", "ip": "10.9.9.300"}]})

    assert _nodes(org)["ODD-1"]["subnet_id"] is None


def test_building_is_audited_with_what_it_made(org):
    _build(org.admin, CMDB)

    entry = org.admin.ok("get", "/v1/admin/audit?action=cop.built")[0]

    assert entry["detail"] == {"systems": 3, "subnets": 2, "links": 0} and entry["target_id"] == org.org_id


def test_the_intel_cell_may_build_the_cop(org):
    assert _build(org.intel_lead, CMDB).status_code == 201


@pytest.mark.parametrize("who", ["mgmt", "lead"], ids=["management", "team lead"])
def test_only_intel_or_an_admin_builds_the_cop(org, who):
    r = _build(getattr(org, who), CMDB)

    assert r.status_code == 403 and r.json()["detail"] == "The Intel cell or an admin builds the COP"
    assert _map(org)["nodes"] == []


# ---- identifiers ----------------------------------------------------------------------------

BAD_IP = "10.9.9.300"
BAD_IP_DETAIL = f"{BAD_IP} is not an IPv4 or IPv6 address, or a CIDR range"


def _cop_systems(org: SmallOrg) -> dict[str, Any]:
    return {s["label"]: s for s in org.intel_lead.ok("get", "/v1/cop/systems")}


@pytest.mark.regression
def test_a_cop_system_cannot_be_named_by_an_ip_that_is_not_an_address(org):
    """Regression (found while fixing the observables' IP validation): COP identifiers were never
    validated, so an "ip" such as 10.9.9.300 was stored."""
    r = org.intel_lead.post(
        "/v1/cop/systems", json={"label": "ODD-6", "identifiers": [{"type": "ip", "value": BAD_IP}]}
    )

    assert (r.status_code, r.json()["detail"]) == (422, BAD_IP_DETAIL)
    assert "ODD-6" not in _cop_systems(org)


def test_an_edit_cannot_add_an_ip_that_is_not_an_address(org):
    made = org.intel_lead.ok("post", "/v1/cop/systems", json={"label": "ODD-7"})

    r = org.intel_lead.patch(f"/v1/cop/systems/{made['id']}", json={"identifiers": [{"type": "ip", "value": BAD_IP}]})

    assert (r.status_code, r.json()["detail"]) == (422, BAD_IP_DETAIL)
    assert _cop_systems(org)["ODD-7"]["identifiers"] == []


def test_a_reviewed_address_that_is_not_an_address_names_nothing(org):
    _accept_reviewed(org, {"hosts": [{"hostname": "ODD-8", "ip": BAD_IP}]})

    assert [(i["type"], i["value"]) for i in _nodes(org)["ODD-8"]["identifiers"]] == [("host", "ODD-8")]


def test_a_red_infrastructure_release_skips_an_ioc_stored_before_ips_were_validated(org, db):
    db.add(Observable(workspace_id=org.ws_id, type="ip", subtype="ipv4", value=BAD_IP, ioc=IocState.YES))
    db.commit()

    r = org.intel_lead.post("/v1/intel/cop/releases", json={"layers": ["red_infra"], "workspace_ids": [org.ws_id]})

    assert r.status_code == 201
    assert BAD_IP not in _cop_systems(org)
