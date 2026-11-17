"""Every admin change is audited (SPEC Part 13): the organization settings, the pipeline, users and
the users import, workspaces and the workspaces import, the action catalog, the ATT&CK import and
the organization export each leave one entry naming the admin, the change and what it touched."""

from __future__ import annotations

import io
import json
from collections.abc import Callable
from typing import Any

import pytest

from small_org import SmallOrg

# A write, and what its audit entry should say: (target id, detail).
Change = Callable[[SmallOrg], tuple[str, dict[str, Any]]]

BUNDLE = {
    "type": "bundle",
    "objects": [
        {"type": "x-mitre-collection", "name": "Enterprise ATT&CK", "x_mitre_version": "15.1"},
        {
            "type": "attack-pattern",
            "name": "Phishing",
            "kill_chain_phases": [{"kill_chain_name": "mitre-attack", "phase_name": "initial-access"}],
            "external_references": [{"source_name": "mitre-attack", "external_id": "T1566"}],
        },
    ],
}


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _csv(name: str, text: str) -> dict[str, Any]:
    return {"file": (name, io.BytesIO(text.encode()), "text/csv")}


def _organization_updated(org: SmallOrg) -> tuple[str, dict[str, Any]]:
    org.admin.ok("put", "/v1/admin/organization", json={"name": "Renamed Org", "pii_redaction": True})
    return org.org_id, {"fields": ["name", "pii_redaction"]}


def _pipeline_updated(org: SmallOrg) -> tuple[str, dict[str, Any]]:
    stages = org.admin.ok("get", "/v1/admin/pipeline")
    org.admin.ok("put", "/v1/admin/pipeline", json={"stages": stages})
    return org.org_id, {"stages": [s["key"] for s in stages]}


def _user_created(org: SmallOrg) -> tuple[str, dict[str, Any]]:
    body = {"display_name": "Nina", "email": "nina@other.test", "password": "pw-nina-other", "roles": []}
    user = org.admin.ok("post", "/v1/admin/users", json=body)
    return user["id"], {"email": "nina@other.test"}


def _user_updated(org: SmallOrg) -> tuple[str, dict[str, Any]]:
    lead = org.lead.me["user"]["id"]
    org.admin.ok("patch", f"/v1/admin/users/{lead}", json={"display_name": "Renamed Lead"})
    return lead, {"fields": ["display_name"]}


def _users_imported(org: SmallOrg) -> tuple[str, dict[str, Any]]:
    org.admin.ok(
        "post", "/v1/admin/import/users", files=_csv("users.csv", "email,display_name\nnina@other.test,Nina\n")
    )
    return org.org_id, {"created": 1, "updated": 0}


def _workspace_created(org: SmallOrg) -> tuple[str, dict[str, Any]]:
    ws = org.admin.ok("post", "/v1/admin/workspaces", json={"name": "Red team", "code": "RED"})
    return ws["id"], {"name": "Red team", "code": "RED"}


def _workspace_updated(org: SmallOrg) -> tuple[str, dict[str, Any]]:
    org.admin.ok("patch", f"/v1/admin/workspaces/{org.ws_id}", json={"code": "OTHER"})
    return org.ws_id, {"code": ["BLUE1", "OTHER"]}


def _workspaces_imported(org: SmallOrg) -> tuple[str, dict[str, Any]]:
    org.admin.ok("post", "/v1/admin/import/workspaces", files=_csv("workspaces.csv", "name,code\nRed team,RED\n"))
    return org.org_id, {"created": 1}


def _action_types_updated(org: SmallOrg) -> tuple[str, dict[str, Any]]:
    items = org.admin.ok("get", "/v1/admin/action-types")
    org.admin.ok("put", "/v1/admin/action-types", json={"items": items})
    return org.org_id, {"count": len(items), "rerouted": 0}


def _attack_imported(org: SmallOrg) -> tuple[str, dict[str, Any]]:
    data = json.dumps(BUNDLE).encode()
    org.admin.ok(
        "post",
        "/v1/admin/attack/import",
        files={"file": ("enterprise-attack.json", io.BytesIO(data), "application/json")},
    )
    return org.org_id, {"techniques": 1, "version": "15.1"}


def _organization_exported(org: SmallOrg) -> tuple[str, dict[str, Any]]:
    r = org.admin.get(f"/v1/organizations/{org.org_id}/export", params={"include_evidence": "false"})
    assert r.status_code == 200, r.text
    files = {"files": 0, "files_missing": 0, "files_unreadable": 0, "files_hash_mismatch": 0}  # SPEC 4.17
    return org.org_id, {"include_evidence": False, **files}


CHANGES: list[tuple[str, Change]] = [
    ("admin.organization.updated", _organization_updated),
    ("admin.pipeline.updated", _pipeline_updated),
    ("admin.user.created", _user_created),
    ("admin.user.updated", _user_updated),
    ("admin.users.imported", _users_imported),
    ("admin.workspace.created", _workspace_created),
    ("admin.workspace.updated", _workspace_updated),
    ("admin.workspaces.imported", _workspaces_imported),
    ("admin.action_types.updated", _action_types_updated),
    ("admin.attack.imported", _attack_imported),
    ("organization.exported", _organization_exported),
]


@pytest.mark.parametrize(("action", "change"), CHANGES, ids=[action for action, _ in CHANGES])
def test_admin_changes_are_audited(org, action, change):
    target_id, detail = change(org)

    entries = org.admin.ok("get", "/v1/admin/audit", params={"action": action})

    assert [(e["action"], e["actor_id"], e["target_id"], e["detail"]) for e in entries] == [
        (action, org.admin.me["user"]["id"], target_id, detail)
    ]
