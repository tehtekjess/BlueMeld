"""The organization export (SPEC 4.17): a ZIP of the organization's rows, without credentials, sessions,
jobs or the ATT&CK catalog, plus its stored files (evidence, asset lists and diagrams) under readable names,
each read back against its hash, a manifest, a README and SHA256SUMS; written to a temporary file that is
deleted."""

from __future__ import annotations

import io
import json
import tempfile
import zipfile
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld.boards.models import Evidence
from bluemeld.storage import get_storage

from conftest import UserClient
from helpers import new_board
from small_org import SmallOrg

LEFT_OUT = {"auth_sessions", "oidc_states", "jobs", "user_pictures", "setup_windows", "techniques", "tactics"}


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _export(admin: UserClient, org_id: str, **params: Any) -> zipfile.ZipFile:
    r = admin.get(f"/v1/organizations/{org_id}/export", params=params)
    assert r.status_code == 200, r.text
    return zipfile.ZipFile(io.BytesIO(r.content))


def _tables(z: zipfile.ZipFile) -> set[str]:
    return {n.removeprefix("tables/").removesuffix(".json") for n in z.namelist() if n.startswith("tables/")}


def test_the_organization_export_downloads_under_the_product_name(org):
    r = org.admin.get(f"/v1/organizations/{org.org_id}/export")

    assert r.status_code == 200, r.text
    assert f'filename="bluemeld-export-{org.org_id}.zip"' in r.headers["content-disposition"]


def test_the_organization_export_leaves_out_secrets(org):
    org.api_client(["feed:read"])
    org.admin.ok("post", "/v1/admin/webhooks", json={"name": "hook", "url": "https://hooks.example/x"})

    with _export(org.admin, org.org_id) as z:
        clients = json.loads(z.read("tables/api_clients.json"))
        hooks = json.loads(z.read("tables/webhooks.json"))

    assert [("secret_hash" in c) for c in clients] == [False]
    assert [("secret" in h or "url" in h) for h in hooks] == [False]


def test_the_organization_export_skips_sessions_jobs_and_the_attack_catalog(org):
    org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})

    with _export(org.admin, org.org_id) as z:
        tables = _tables(z)
        manifest = json.loads(z.read("manifest.json"))

    assert "investigations" in tables and not tables & LEFT_OUT
    assert set(manifest["left_out"]["tables"]) == LEFT_OUT


def test_the_organization_export_holds_the_cards_edit_history(org):
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]
    card = org.lead.ok("post", f"/v1/investigations/{inv}/cards", json={"body": "Beacon every 30s"})["id"]
    org.lead.ok("delete", f"/v1/cards/{card}/lock")
    org.lead.ok("patch", f"/v1/cards/{card}", json={"body": "Beacon every 60s"})

    with _export(org.admin, org.org_id, include_evidence="false") as z:
        revisions = json.loads(z.read("tables/card_revisions.json"))

    assert [(r["card_id"], r["investigation_id"], r["body"]) for r in revisions] == [(card, inv, "Beacon every 30s")]


def test_the_organization_export_lists_tombstoned_evidence_without_its_file(org):
    kept = new_board(org.lead, org.ws_id, complete=False)["evidence"]["id"]
    gone = new_board(org.lead, org.ws_id, title="Second", complete=False)["evidence"]["id"]
    org.lead.ok("post", f"/v1/evidence/{gone}/tombstone", json={"reason": "Personal data"})

    with _export(org.admin, org.org_id) as z:
        files = {n for n in z.namelist() if n.startswith("files/")}
        manifest = json.loads(z.read("manifest.json"))

    assert [n.rsplit("/", 1)[1].split("-", 1)[0] for n in files] == [kept]
    assert {f["id"]: f["status"] for f in manifest["not_included"]} == {gone: "tombstoned"}


def test_the_organization_export_holds_asset_lists_and_lists_a_missing_file(org, db):
    upload = org.lead.ok(
        "post",
        f"/v1/workspaces/{org.ws_id}/environment/uploads",
        files={"file": ("assets.csv", io.BytesIO(b"hostname,ip\nFS-01,10.0.0.5\n"), "text/csv")},
    )
    gone = new_board(org.lead, org.ws_id, complete=False)["evidence"]["id"]
    key = db.scalar(select(Evidence.storage_key).where(Evidence.id == gone))
    get_storage().delete(key or "")

    with _export(org.admin, org.org_id) as z:
        manifest = json.loads(z.read("manifest.json"))
        names = set(z.namelist())

    assert f"files/other-ws/uploads/{upload['id']}-assets.csv" in names
    assert {f["id"]: f["status"] for f in manifest["not_included"]} == {gone: "missing"}
    assert {"README.txt", "SHA256SUMS"} <= names


def test_the_organization_export_without_evidence_has_tables_only(org):
    new_board(org.lead, org.ws_id, complete=False)

    with _export(org.admin, org.org_id, include_evidence="false") as z:
        names = z.namelist()
        manifest = json.loads(z.read("manifest.json"))
        readme = z.read("README.txt").decode()

    assert "tables/investigations.json" in names and not [n for n in names if n.startswith("files/")]
    assert (manifest["files_included"], manifest["files"]) == (False, [])
    assert "files/" not in readme and "This export holds no files" in readme


def test_the_organization_exports_readme_describes_its_files(org):
    new_board(org.lead, org.ws_id, complete=False)

    with _export(org.admin, org.org_id) as z:
        readme = z.read("README.txt").decode()

    assert "files/<team>/board-<n>/<evidence id>-<name>" in readme and "close-out/" not in readme


def test_an_archived_incidents_export_downloads_and_says_so(org):
    archived_at = org.admin.ok("post", "/v1/admin/organization/archive")["archived_at"]

    with _export(org.admin, org.org_id) as z:
        readme = z.read("README.txt").decode()

    assert f"Archived:            {archived_at}, by " in readme


def test_the_organization_export_leaves_no_temporary_file(org, tmp_path, monkeypatch):
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))

    _export(org.admin, org.org_id, include_evidence="false").close()

    assert not list(tmp_path.glob("bluemeld-export-*"))
