"""Admin -> API clients (SPEC Part 13, Integrations): service accounts, their scopes and
workspaces, the secret shown once, rotation, and deactivation."""

from __future__ import annotations

from typing import Any

import pytest

from bluemeld.core.models import API_SCOPES

from conftest import UserClient
from small_org import PASSWORD, SmallOrg, another_org

ROUTES = [
    ("get", "/v1/admin/api-clients"),
    ("post", "/v1/admin/api-clients"),
    ("patch", "/v1/admin/api-clients/{id}"),
    ("post", "/v1/admin/api-clients/{id}/rotate"),
]


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _token(org: SmallOrg, client_id: str, secret: str) -> Any:
    return org.anon.post(
        "/v1/oauth/token",
        data={"grant_type": "client_credentials", "client_id": client_id, "client_secret": secret},
    )


def _listed(org: SmallOrg, client_id: str) -> Any:
    return next(c for c in org.admin.ok("get", "/v1/admin/api-clients") if c["id"] == client_id)


def test_a_new_client_comes_back_with_its_secret(org):
    r = org.admin.post(
        "/v1/admin/api-clients",
        json={"name": "Scoring app", "scopes": ["reports:read", "reports:review"], "workspace_ids": [org.ws_id]},
    )

    assert r.status_code == 201
    body = r.json()
    assert body["client_id"] == body["id"] and body["client_secret"]
    assert body["name"] == "Scoring app" and body["active"] is True and body["created_at"].endswith("Z")
    assert body["scopes"] == ["reports:read", "reports:review"] and body["workspace_ids"] == [org.ws_id]
    assert _token(org, body["client_id"], body["client_secret"]).status_code == 200


def test_the_secret_is_never_listed_again(org):
    created = org.api_client(["feed:read"])

    listed = _listed(org, created["client_id"])

    assert set(listed) == {"id", "name", "scopes", "workspace_ids", "active", "created_at"}
    assert created["client_secret"] not in str(org.admin.ok("get", "/v1/admin/api-clients"))


def test_a_client_without_scopes_or_workspaces_has_none_and_reaches_every_workspace(org):
    created = org.admin.ok("post", "/v1/admin/api-clients", json={"name": "Bare"})

    assert created["scopes"] == [] and created["workspace_ids"] == []


def test_clients_are_listed_oldest_first(org):
    first = org.api_client([], name="First")
    second = org.api_client([], name="Second")

    listed = [c["id"] for c in org.admin.ok("get", "/v1/admin/api-clients")]

    assert listed == [first["id"], second["id"]]


def test_every_scope_on_the_list_may_be_granted(org):
    created = org.api_client(list(API_SCOPES))

    assert created["scopes"] == list(API_SCOPES)


@pytest.mark.parametrize(
    ("body", "detail"),
    [
        ({"scopes": ["feed:read"]}, "Give the API client a name"),
        ({"name": "", "scopes": ["feed:read"]}, "Give the API client a name"),
        (
            {"name": "SIEM", "scopes": ["feed:read", "feed:write", "admin"]},
            "These are not API client scopes: admin, feed:write",
        ),
        ({"name": "SIEM", "scopes": ["Feed:Read"]}, "These are not API client scopes: Feed:Read"),
    ],
    ids=["no name", "empty name", "unknown scopes", "scope in another case"],
)
def test_a_client_needs_a_name_and_scopes_from_the_list(org, body, detail):
    r = org.admin.post("/v1/admin/api-clients", json=body)

    assert r.status_code == 422 and r.json()["detail"] == detail
    assert org.admin.ok("get", "/v1/admin/api-clients") == []


def test_editing_changes_only_the_fields_sent(org):
    created = org.api_client(["feed:read"], workspace_ids=[org.ws_id], name="SIEM")

    edited = org.admin.ok(
        "patch", f"/v1/admin/api-clients/{created['id']}", json={"scopes": ["feed:read", "events:read"]}
    )

    assert edited["scopes"] == ["feed:read", "events:read"]
    assert edited["name"] == "SIEM" and edited["workspace_ids"] == [org.ws_id] and edited["active"] is True
    assert _listed(org, created["id"]) == edited


def test_editing_renames_and_opens_the_client_to_every_workspace(org):
    created = org.api_client(["feed:read"], workspace_ids=[org.ws_id], name="SIEM")

    edited = org.admin.ok(
        "patch", f"/v1/admin/api-clients/{created['id']}", json={"name": "SIEM intake", "workspace_ids": []}
    )

    assert edited["name"] == "SIEM intake" and edited["workspace_ids"] == []


def test_an_empty_name_in_an_edit_keeps_the_name(org):
    created = org.api_client(["feed:read"], name="SIEM")

    edited = org.admin.ok("patch", f"/v1/admin/api-clients/{created['id']}", json={"name": ""})

    assert edited["name"] == "SIEM"


def test_an_edit_with_an_unknown_scope_is_refused_and_changes_nothing(org):
    created = org.api_client(["feed:read"], name="SIEM")

    r = org.admin.patch(
        f"/v1/admin/api-clients/{created['id']}", json={"name": "Renamed", "scopes": ["feed:read", "root"]}
    )

    assert r.status_code == 422 and r.json()["detail"] == "These are not API client scopes: root"
    assert _listed(org, created["id"])["name"] == "SIEM" and _listed(org, created["id"])["scopes"] == ["feed:read"]


def test_narrowing_the_workspaces_applies_to_tokens_already_issued(org):
    other_ws = org.workspace("Second team")
    created = org.api_client(["reports:read"], name="Reader")
    headers = org.bearer(created)
    assert org.anon.get(f"/v1/workspaces/{other_ws}/investigations", headers=headers).status_code == 200

    org.admin.ok("patch", f"/v1/admin/api-clients/{created['id']}", json={"workspace_ids": [org.ws_id]})

    assert org.anon.get(f"/v1/workspaces/{other_ws}/investigations", headers=headers).status_code == 404
    assert org.anon.get(f"/v1/workspaces/{org.ws_id}/investigations", headers=headers).status_code == 200


def test_a_removed_scope_stops_working_for_tokens_already_issued(org):
    created = org.api_client(["feed:read"], name="Poller")
    headers = org.bearer(created)

    org.admin.ok("patch", f"/v1/admin/api-clients/{created['id']}", json={"scopes": []})

    r = org.anon.get("/v1/events", headers=headers)
    assert r.status_code == 403 and r.json()["detail"] == "Only integrators and administrators can read the event feed"


def test_rotating_issues_a_new_secret_and_the_old_one_stops_working(org):
    created = org.api_client(["feed:read"], name="Poller")

    rotated = org.admin.ok("post", f"/v1/admin/api-clients/{created['id']}/rotate")

    assert rotated["client_id"] == created["id"] and rotated["client_secret"] != created["client_secret"]
    assert _token(org, created["id"], created["client_secret"]).status_code == 401
    assert _token(org, created["id"], rotated["client_secret"]).status_code == 200


def test_tokens_issued_before_a_rotation_keep_working_until_they_expire(org):
    created = org.api_client(["feed:read"], name="Poller")
    headers = org.bearer(created)

    org.admin.ok("post", f"/v1/admin/api-clients/{created['id']}/rotate")

    assert org.anon.get("/v1/events", headers=headers).status_code == 200


def test_a_deactivated_client_can_be_activated_again(org):
    created = org.api_client(["feed:read"], name="Poller")
    org.admin.ok("patch", f"/v1/admin/api-clients/{created['id']}", json={"active": False})
    assert _token(org, created["id"], created["client_secret"]).status_code == 401

    activated = org.admin.ok("patch", f"/v1/admin/api-clients/{created['id']}", json={"active": True})

    assert activated["active"] is True
    assert _token(org, created["id"], created["client_secret"]).status_code == 200


@pytest.mark.parametrize(
    ("method", "path", "action"),
    [
        ("patch", "/v1/admin/api-clients/{id}", "admin.api_client.updated"),
        ("post", "/v1/admin/api-clients/{id}/rotate", "admin.api_client.rotated"),
    ],
)
def test_edits_and_rotations_are_audited_against_the_client(org, method, path, action):
    created = org.api_client(["feed:read"], name="Poller")

    org.admin.ok(method, path.format(id=created["id"]), json={})

    entry = org.admin.ok("get", f"/v1/admin/audit?action={action}")[0]
    assert entry["target_type"] == "api_client" and entry["target_id"] == created["id"]


@pytest.mark.regression
def test_creating_a_client_is_audited_against_it(org):
    """Regression for KD-1: the audit row was written before the client had an id, so it had no target."""
    created = org.api_client(["feed:read"], name="Poller")

    entry = org.admin.ok("get", "/v1/admin/audit?action=admin.api_client.created")[0]

    assert entry["target_id"] == created["id"] and entry["detail"] == {"scopes": ["feed:read"]}


@pytest.mark.parametrize(("method", "path"), ROUTES[2:])
def test_an_unknown_client_is_not_found(org, method, path):
    r = org.admin.request(method.upper(), path.format(id="cli_unknown"), json={})

    assert r.status_code == 404


@pytest.mark.parametrize(("method", "path"), ROUTES[2:])
def test_another_organizations_client_is_not_found(app, db, org, method, path):
    another_org(db, "third", "admin@third.test", "pw-third")
    theirs = UserClient(app, "admin@third.test", "pw-third")
    foreign = theirs.ok("post", "/v1/admin/api-clients", json={"name": "Theirs", "scopes": ["feed:read"]})

    r = org.admin.request(method.upper(), path.format(id=foreign["id"]), json={"name": "Mine now"})

    assert r.status_code == 404
    assert theirs.ok("get", "/v1/admin/api-clients")[0]["name"] == "Theirs"


@pytest.mark.parametrize(("method", "path"), ROUTES)
@pytest.mark.parametrize("who", ["intel@other.test", "inv@other.test"], ids=["intel lead", "team lead"])
def test_only_an_admin_manages_api_clients(app, org, method, path, who):
    created = org.api_client(["feed:read"], name="Poller")
    c = UserClient(app, who, PASSWORD)

    r = c.request(method.upper(), path.format(id=created["id"]), json={"name": "Mine"})

    assert r.status_code == 403 and r.json()["detail"] == "Only an administrator can do this"
    assert _listed(org, created["id"])["name"] == "Poller"
