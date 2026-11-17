"""Defects in the environment's domain rules (environment/, the map agent) found by the bug hunts,
that stay fixed: resolving endpoints, banding and merging systems, searching them, laying out the
map, saving positions, asset lists, and diagram uploads. Each test's docstring names what broke."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.agents import map_agent
from bluemeld.agents.adapter import Result
from bluemeld.core.models import AuditLog, Organization
from bluemeld.environment.map_layout import column_layout

from conftest import run_jobs
from map_layout_kit import layout_node
from small_org import SmallOrg

PNG = b"\x89PNG\r\n\x1a\n-network-diagram-"


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _board(org: SmallOrg, title: str = "Beacon") -> str:
    return str(
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": title})["investigation"]["id"]
    )


def _system(org: SmallOrg, label: str | None, *identifiers: tuple[str, str], **fields: object) -> Any:
    body = {"identifiers": [{"type": t, "value": v} for t, v in identifiers], **fields}
    if label:
        body["label"] = label
    return org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json=body)


def _event_to(org: SmallOrg, inv: str, target: dict[str, str]) -> Any:
    return org.lead.ok(
        "post",
        f"/v1/investigations/{inv}/events",
        json={"kind": "execution", "source": {"type": "host", "value": "WKS-OPS-11"}, "target": target},
    )


def _map_node(org: SmallOrg, label: str) -> Any:
    return next(n for n in org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")["nodes"] if n["label"] == label)


# ---- resolving endpoints --------------------------------------------------------------------


@pytest.mark.parametrize(
    "url",
    [
        "https://evil.example/path",
        "https://evil.example?x=1",
        "https://evil.example#frag",
        "hxxps[://]evil[.]example/path",
        "HTTPS://EVIL.EXAMPLE/x",
        "https://user@evil.example:8443/x",
    ],
)
def test_a_url_endpoint_resolves_by_its_host(org, url):
    """Regression: a URL endpoint was split before it was refanged and kept its query or fragment,
    so a defanged URL, or one ending in `?…` or `#…`, named a system by the wrong text."""
    ev = _event_to(org, _board(org), {"type": "url", "value": url})

    assert ev["target"]["label"] == "evil.example"


def test_a_public_domain_does_not_resolve_to_an_internal_host_by_its_first_label(org):
    """Regression: an event to `vpn.evil-example.net` landed on the internal host VPN (its first
    label), and marked it compromised."""
    vpn = _system(org, "VPN", ("host", "VPN"))

    ev = _event_to(org, _board(org), {"type": "domain", "value": "vpn.evil-example.net"})

    assert ev["target"]["system_id"] != vpn["id"] and ev["target"]["label"] == "vpn.evil-example.net"
    assert _map_node(org, "VPN")["state"] == "untouched"


def test_an_internal_fqdn_still_resolves_to_its_short_name(org):
    """Regression guard: a host name's FQDN matches the system its short name names (SPEC 4.5)."""
    web = _system(org, "WEB01", ("host", "WEB01"))

    ev = _event_to(org, _board(org), {"type": "host", "value": "web01.corp.local"})

    assert ev["target"]["system_id"] == web["id"]


# ---- bands -------------------------------------------------------------------------------


def test_a_merged_blue_system_makes_the_survivor_blue(org):
    """Regression: merging a blue system into a grey one left the survivor grey; it is to become
    blue (SPEC 4.5)."""
    outside = _system(org, None, ("ip", "203.0.113.10"))
    web = _system(org, "WEB-PUB-01", ("host", "WEB-PUB-01"))

    merged = org.lead.ok("post", f"/v1/systems/{outside['id']}/merge", json={"system_ids": [web["id"]]})

    assert merged["band"] == "blue"


def test_a_survivor_stays_blue_when_its_subnets_change(org):
    """Regression guard: the blue a merged system gives its survivor survives a re-band."""
    outside = _system(org, None, ("ip", "203.0.113.10"))
    web = _system(org, "WEB-PUB-01", ("host", "WEB-PUB-01"))
    org.lead.ok("post", f"/v1/systems/{outside['id']}/merge", json={"system_ids": [web["id"]]})

    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/environment/subnets", json={"cidr": "10.0.0.0/8"})

    assert org.lead.ok("get", f"/v1/systems/{outside['id']}")["band"] == "blue"


def test_unmerging_rebands_the_survivor(org):
    """Regression: unmerging re-banded only the system taken out, so the survivor kept the band
    the merge gave it."""
    wks = _system(org, "WKS-1", ("host", "WKS-1"))
    outside = _system(org, "EXT", ("ip", "203.0.113.50"))
    org.lead.ok("post", f"/v1/systems/{wks['id']}/merge", json={"system_ids": [outside["id"]]})

    org.lead.ok("post", f"/v1/systems/{outside['id']}/unmerge")

    assert org.lead.ok("get", f"/v1/systems/{wks['id']}")["band"] == "blue"


def test_a_system_with_only_a_name_is_blue(org):
    """Regression: a system added with a name, no identifier and automatic space landed in grey,
    though SPEC 8 places it in blue."""
    s = _system(org, "PRINTER-3F")

    assert s["band"] == "blue"


def test_the_most_specific_subnet_of_any_address_decides_the_band(org):
    """Regression: a system with two addresses took the subnet of the first address that fell in
    any subnet, not the most specific subnet holding one of them."""
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/environment/subnets", json={"cidr": "10.0.0.0/8", "band": "blue"})
    guest = org.lead.ok(
        "post", f"/v1/workspaces/{org.ws_id}/environment/subnets", json={"cidr": "10.9.9.0/24", "band": "grey"}
    )

    s = _system(org, "DUAL-1", ("ip", "10.1.1.1"), ("ip", "10.9.9.9"))

    assert (s["band"], s["subnet_id"]) == ("grey", guest["id"])


# ---- searching and listing ----------------------------------------------------------------


def test_a_system_is_found_by_a_merged_systems_identifier(org):
    """Regression: searching the systems by an identifier of a system merged into another found
    nothing, though the survivor lists that identifier."""
    alpha = _system(org, "Alpha", ("ip", "10.9.9.9"))
    beta = _system(org, "Beta", ("host", "BETA-01"))
    org.lead.ok("post", f"/v1/systems/{beta['id']}/merge", json={"system_ids": [alpha["id"]]})

    found = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/systems", params={"q": "10.9.9.9"})

    assert [s["id"] for s in found] == [beta["id"]]


def test_a_chained_merge_keeps_every_identifier_on_the_survivor(org):
    """Regression: after A was merged into B and B into C, C's list entry and system panel lost
    A's identifiers."""
    a = _system(org, None, ("host", "CHAIN-A1"))
    b = _system(org, None, ("host", "CHAIN-B1"))
    c = _system(org, None, ("host", "CHAIN-C1"))
    org.lead.ok("post", f"/v1/systems/{b['id']}/merge", json={"system_ids": [a["id"]]})
    org.lead.ok("post", f"/v1/systems/{c['id']}/merge", json={"system_ids": [b["id"]]})

    hub = org.lead.ok("get", f"/v1/systems/{c['id']}")

    assert sorted(i["value"] for i in hub["identifiers"]) == ["CHAIN-A1", "CHAIN-B1", "CHAIN-C1"]
    assert sorted(x["label"] for x in hub["aliases"]) == ["CHAIN-A1", "CHAIN-B1"]


# ---- the map ------------------------------------------------------------------------------


def test_a_guest_of_a_guest_is_laid_out_beside_its_host(org):
    """Regression: a container on a VM on a host was drawn at the centre of the map (in grey
    space), because only one level of guests was placed."""
    host = _system(org, "HV-NEST-01", ("ip", "10.4.9.10"))
    vm = _system(org, "VM-NEST-01", ("ip", "10.4.9.11"), runs_on_id=host["id"])
    _system(org, "CT-NEST-01", ("ip", "10.4.9.12"), runs_on_id=vm["id"], kind="container")

    body = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/map")

    node = next(n for n in body["nodes"] if n["label"] == "CT-NEST-01")
    blue = next(b for b in body["world"]["bands"] if b["band"] == "blue")
    assert blue["x0"] <= node["x"] * body["world"]["width"] <= blue["x1"]


def test_two_subnets_with_the_same_label_keep_their_places_whatever_order_their_systems_come_in():
    """Regression: two subnets with the same label (two sites' unnamed 192.168.1.0/24) swapped places
    on the map when their systems came in another order, as when one of them was renamed."""
    labels = {"sub_site_a": "192.168.1.0/24", "sub_site_b": "192.168.1.0/24"}
    nodes = [layout_node("SITE-A-WKS", "blue", "sub_site_a"), layout_node("SITE-B-WKS", "blue", "sub_site_b")]

    layout = column_layout(nodes, labels)

    assert column_layout(list(reversed(nodes)), labels) == layout


@pytest.mark.parametrize("bad", ["nan", "inf", "-inf", "x"])
def test_a_map_position_must_be_a_finite_number(org, bad):
    """Regression: a map position of "nan" failed with a 500, and "inf" was stored and served as
    a null coordinate."""
    s = _system(org, "POS-1", ("host", "POS-1"))

    r = org.lead.put(
        f"/v1/workspaces/{org.ws_id}/map/positions", json={"positions": [{"system_id": s["id"], "x": bad, "y": 0.5}]}
    )

    assert r.status_code == 422
    assert [e["loc"] for e in r.json()["detail"]] == [["body", "positions", 0, "x"]]


@pytest.mark.parametrize("bad", ["nan", "inf"])
def test_a_chart_position_must_be_a_finite_number(org, bad):
    """Regression: a chart position of "nan" failed with a 500, and "inf" was stored."""
    inv = _board(org)

    r = org.lead.put(f"/v1/workspaces/{org.ws_id}/chart/positions", json={"positions": [{"node_id": inv, "x": bad}]})

    assert (r.status_code, r.json()["detail"]) == (422, "A position's x and y must be finite numbers")


# ---- asset lists and diagrams --------------------------------------------------------------


def test_an_asset_row_naming_two_systems_suggests_a_merge(org):
    """Regression: an asset-list row whose address already named another system was dropped
    silently, with no merge suggestion (SPEC 4.20)."""
    web = _system(org, "WEB-01", ("host", "WEB-01"))
    ip = _system(org, None, ("ip", "10.4.2.20"))
    csv = "hostname,ip\nWEB-01,10.4.2.20\n"

    org.lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/environment/systems/import",
        files={"file": ("assets.csv", csv.encode(), "text/csv")},
    )

    suggestions = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/systems/merge-suggestions")
    assert [sorted(s["id"] for s in x["systems"]) for x in suggestions] == [sorted([web["id"], ip["id"]])]


def test_a_reviewed_row_naming_two_systems_suggests_a_merge(org):
    """Regression: a reviewed asset-list row whose address already named another system was dropped
    silently, though SPEC 8 leaves it for a merge suggestion."""
    by_name = _system(org, "DC-9", ("host", "DC-9"))
    by_address = _system(org, "Old DC", ("ip", "10.9.0.10"))
    files = {"file": ("cmdb.csv", b"hostname,ip\nDC-9,10.9.0.10\n", "text/csv")}
    up = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/environment/uploads", files=files)
    org.lead.ok("post", f"/v1/environment/uploads/{up['id']}/build-map")

    org.lead.ok("post", f"/v1/environment/uploads/{up['id']}/proposal/accept", json={})

    suggestions = org.lead.ok("get", f"/v1/workspaces/{org.ws_id}/systems/merge-suggestions")
    assert [{s["id"] for s in x["systems"]} for x in suggestions] == [{by_name["id"], by_address["id"]}]


def test_systems_of_two_workspaces_cannot_be_merged(org):
    """Regression: merging systems of two workspaces (by a lead of both) answered 404 "The system
    was not found", never the documented 422."""
    ws2 = org.workspace("Second team")
    both = org.person(
        "both@other.test", [{"role": "lead", "workspace_id": org.ws_id}, {"role": "lead", "workspace_id": ws2}]
    )
    a = both.ok("post", f"/v1/workspaces/{org.ws_id}/systems", json={"label": "DC-9"})
    b = both.ok("post", f"/v1/workspaces/{ws2}/systems", json={"label": "DC-9 (team 2)"})

    r = both.post(f"/v1/systems/{a['id']}/merge", json={"system_ids": [b["id"]]})

    assert (r.status_code, r.json()["detail"]) == (422, "Systems must be in the same workspace")
    assert both.ok("get", f"/v1/systems/{b['id']}")["merged_into_id"] is None


def test_a_system_the_merger_cannot_see_is_not_found(org):
    """Regression guard: merging in a system of a workspace the caller can't read stays a 404."""
    ws2 = org.workspace("Second team")
    lead2 = org.person("lead2@other.test", [{"role": "lead", "workspace_id": ws2}])
    theirs = lead2.ok("post", f"/v1/workspaces/{ws2}/systems", json={"label": "THEIRS"})
    mine = _system(org, "MINE")

    r = org.lead.post(f"/v1/systems/{mine['id']}/merge", json={"system_ids": [theirs["id"]]})

    assert r.status_code == 404


class _FakeMapModel:
    """The model behind the map agent: one host, no links."""

    def __init__(self, policy: str) -> None:
        self.policy = policy

    @staticmethod
    def complete(task, system, messages, schema=None, images=None):
        if "hosts" in (schema or {}).get("properties", {}):
            host = {"hostname": "NEWHOST-1", "ip": "10.1.1.1", "role": "", "subnet": "", "device": ""}
            return Result({"hosts": [host], "subnets": []}, "fake")
        return Result({"links": []}, "fake")


def test_a_diagram_discarded_while_it_is_read_stays_discarded(org, db, monkeypatch):
    """Regression: a diagram discarded while the map agent was reading it came back as ready to
    review when the agent finished."""
    monkeypatch.setattr(map_agent, "Adapter", _FakeMapModel)
    db.get(Organization, org.org_id).model_policy = "cloud"
    db.commit()
    up = org.lead.ok(
        "post", f"/v1/workspaces/{org.ws_id}/environment/uploads", files={"file": ("net.png", PNG, "image/png")}
    )
    org.lead.ok("post", f"/v1/environment/uploads/{up['id']}/build-map")
    org.lead.ok("post", f"/v1/environment/uploads/{up['id']}/proposal/discard")

    run_jobs()

    assert org.lead.ok("get", f"/v1/environment/uploads/{up['id']}")["status"] == "discarded"


def test_importing_the_organization_map_is_audited(org, db):
    """Regression: uploading the organization map was not audited, unlike any other upload."""
    org.lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/environment/import-organization-map",
        files={"file": ("org.csv", b"hostname\nDC-01\n", "text/csv")},
    )

    assert db.scalar(select(AuditLog).where(AuditLog.action == "environment.upload")) is not None
