"""Tenancy suite: no cross-workspace or cross-organization reads
through any route. Blocks merges in CI.

This file walks every route as another team and another organization; test_tenancy_roles.py
checks what each role sees (Management, Gold, investigators, live updates)."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from sqlalchemy import select

from bluemeld.reports.models import Version

from conftest import UserClient, inv_by_prefix
from tenancy_walk import BODIES, MULTIPART, blue1_ids, fill_path, leaks, operations, request_options, second_org


def _route_problems(m: str, path: str, r: Any, params: Mapping[str, Any], ids: Mapping[str, Any]) -> list[str]:
    """What is wrong with Bob's answer from one route: success on Blue 1's ids, or a leak."""
    problems = []
    has_blue1_param = (
        "{" in path and not path.startswith("/v1/techniques/") and "{attack_id}" not in path
    ) or params.get("workspace_id")
    if has_blue1_param and r.status_code < 400:
        problems.append(f"{m} {path} -> {r.status_code}")
    leaked = leaks(r.text, ids)
    if leaked:
        problems.append(f"{m} {path} leaked {leaked}")
    if ((m, path) in BODIES or (m, path) in MULTIPART) and "{" in path and r.status_code not in {403, 404}:
        problems.append(f"{m} {path} -> {r.status_code} (expected 403/404) {r.text[:120]}")
    return problems


def test_blue2_cannot_reach_blue1_through_any_route(app, demo, db, client_for):
    ids = blue1_ids(demo, db, client_for)
    bob = client_for("bob")
    checked = 0
    problems: list[str] = []
    unfilled: list[str] = []
    for m, path in operations(app.openapi()):
        url = fill_path(path, ids)
        if url is None:
            unfilled.append(f"{m} {path}")
            continue
        kwargs = request_options(m, path, ids)
        r = bob.request(m, url, **kwargs)
        checked += 1
        problems += _route_problems(m, path, r, kwargs["params"], ids)
    assert checked > 200
    # A route whose path parameter has no entry in blue1_ids() would otherwise go unchecked.
    assert not unfilled, "Add these path parameters to blue1_ids() so the walk checks them: " + ", ".join(unfilled)
    assert not problems, "\n".join(problems)


def test_blue2_lists_contain_no_blue1_data(demo, db, client_for):
    ids = blue1_ids(demo, db, client_for)
    bob = client_for("bob")
    ws2 = demo["ws"]["blue-2"].id
    spider = next(a for a in bob.ok("get", "/v1/threat-actors") if a["name"] == "INVOICE SPIDER")
    for url in [
        "/v1/workspaces",
        "/v1/versions",
        "/v1/threat-actors",
        f"/v1/threat-actors/{spider['id']}",
        f"/v1/threat-actors/{spider['id']}/replay",
        f"/v1/workspaces/{ws2}/investigations",
        f"/v1/workspaces/{ws2}/ttp-reports",
        f"/v1/workspaces/{ws2}/observables",
        f"/v1/workspaces/{ws2}/observables/index",
        f"/v1/workspaces/{ws2}/systems",
        f"/v1/workspaces/{ws2}/systems/merge-suggestions",
        f"/v1/workspaces/{ws2}/map",
        f"/v1/workspaces/{ws2}/chart",
        f"/v1/workspaces/{ws2}/questions",
        f"/v1/workspaces/{ws2}/questions/returned",
        f"/v1/workspaces/{ws2}/bulletins",
        f"/v1/workspaces/{ws2}/environment",
        f"/v1/replay?scope=workspace&workspace_id={ws2}",
        "/v1/admin/audit/mine",
    ]:
        r = bob.get(url)
        assert r.status_code == 200, (url, r.text)
        assert not leaks(r.text, ids), (url, leaks(r.text, ids))
    assert [w["id"] for w in bob.get("/v1/workspaces").json()] == [ws2]
    assert bob.get("/v1/versions").json() == []
    # a team's proposed actor is visible to that team and Intel only
    assert not any(a["name"].startswith("VPN sprayer") for a in bob.ok("get", "/v1/threat-actors"))
    assert any(a["name"].startswith("VPN sprayer") for a in client_for("lee").ok("get", "/v1/threat-actors"))
    assert any(a["name"].startswith("VPN sprayer") for a in client_for("ivy").ok("get", "/v1/threat-actors"))
    assert not any(a["name"].startswith("VPN sprayer") for a in client_for("mara").ok("get", "/v1/threat-actors"))


def test_other_organization_sees_nothing_of_demo(app, demo, db, client_for):
    ids = blue1_ids(demo, db, client_for)
    second_org(db)
    b1 = inv_by_prefix(demo, "Finance workstation")
    v1 = db.scalar(select(Version).where(Version.investigation_id == b1.id))
    for email in ("root@other.test", "inv@other.test", "intel@other.test", "mgmt@other.test"):
        c = UserClient(app, email, "pw-other")
        for url in [
            "/v1/workspaces",
            "/v1/versions",
            "/v1/threat-actors",
            "/v1/ttp-templates",
            "/v1/intel/queue",
            "/v1/intel/ttp-reports",
            "/v1/intel/investigations",
            "/v1/intel/iocs?state=candidate,yes",
            "/v1/intel/overlaps",
            "/v1/intel/action-requests?status=all",
            "/v1/intel/bulletins",
            "/v1/management/versions?state=all",
            "/v1/management/dashboard",
            "/v1/management/action-requests?status=all",
            "/v1/management/bulletins",
            "/v1/gold/tasks?status=all",
            "/v1/gold/assistance?status=all",
            "/v1/admin/users",
            "/v1/admin/audit",
            "/v1/admin/workspaces",
            "/v1/events",
            "/v1/requirements",
            "/v1/requirements/suggestions",
        ]:
            r = c.get(url)
            assert r.status_code in {200, 403}, (email, url, r.status_code)
            assert not leaks(r.text, ids), (email, url)
            assert "demo.test" not in r.text and "INVOICE SPIDER" not in r.text, (email, url)
        for url in [
            f"/v1/investigations/{b1.id}",
            f"/v1/versions/{v1.id}",
            f"/v1/management/versions/{v1.id}",
            f"/v1/management/investigations/{b1.id}",
            f"/v1/ttp-reports/{ids['ttp_id']}",
            f"/v1/threat-actors/{ids['actor_id']}",
            f"/v1/actor-brief-versions/{ids['bv_id']}",
            f"/v1/workspaces/{ids['ws_id']}/investigations",
            f"/v1/evidence/{ids['ev_id']}/download",
            f"/v1/action-requests/{ids['ar_id']}",
            f"/v1/systems/{ids['system_id']}/events",
            f"/v1/requirements/{ids['req_id']}",
            f"/v1/systems/{ids['system_id']}",
            f"/v1/observables/{ids['obs_id']}",
            f"/v1/organizations/{demo['org'].id}/export",
        ]:
            assert c.get(url).status_code in {403, 404}, (email, url)


def test_scoped_integrator_sees_only_its_workspaces(app, demo, db, client_for):
    admin = client_for("admin")
    ws2 = demo["ws"]["blue-2"].id
    created = admin.ok(
        "post",
        "/v1/admin/api-clients",
        json={
            "name": "fusion",
            "scopes": ["reports:read", "events:read", "observables:read", "systems:read", "feed:read"],
            "workspace_ids": [ws2],
        },
    )
    anon = UserClient(app)
    tok = anon.http.post(
        "/v1/oauth/token",
        data={
            "grant_type": "client_credentials",
            "client_id": created["client_id"],
            "client_secret": created["client_secret"],
        },
    ).json()["access_token"]
    h = {"Authorization": f"Bearer {tok}"}
    ids = blue1_ids(demo, db, client_for)
    b1 = inv_by_prefix(demo, "Finance workstation")
    assert anon.http.get(f"/v1/investigations/{b1.id}", headers=h).status_code == 404
    assert anon.http.get(f"/v1/workspaces/{ids['ws_id']}/map", headers=h).status_code == 404
    assert anon.http.get(f"/v1/systems/{ids['system_id']}", headers=h).status_code == 404
    assert anon.http.get(f"/v1/observables/{ids['obs_id']}", headers=h).status_code == 404
    assert anon.http.get(f"/v1/ttp-reports/{ids['ttp_id']}", headers=h).status_code == 404
    assert anon.http.get(f"/v1/workspaces/{ws2}/investigations", headers=h).status_code == 200
    assert anon.http.get(f"/v1/workspaces/{ws2}/ttp-reports", headers=h).status_code == 200
    for url in ("/v1/versions", "/v1/events?since=0&limit=1000", "/v1/workspaces", "/v1/threat-actors"):
        r = anon.http.get(url, headers=h)
        assert r.status_code == 200, (url, r.text)
        assert not leaks(r.text, ids), url
    refused = anon.http.post(f"/v1/workspaces/{ws2}/investigations", headers=h, json={"title": "x"})
    assert refused.status_code in {403, 404}
