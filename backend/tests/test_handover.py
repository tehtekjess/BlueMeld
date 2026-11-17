"""The customer's handover (SPEC 4.17): `bluemeld handover` writes every table the organization has rows
in and every stored file under a readable name, read back against its hash, with a manifest, the
close-out package and SHA256SUMS; it leaves out every credential and every other organization's
rows, lists a missing or changed file, and prints the archive's SHA-256."""

from __future__ import annotations

import hashlib
import io
import json
import zipfile
from dataclasses import dataclass
from typing import Any

import pytest
from sqlalchemy import select

from bluemeld import cli
from bluemeld.boards.models import Evidence, Investigation
from bluemeld.config import get_settings
from bluemeld.core.models import ApiClient, AuditLog, AuthSession, OidcState, Organization, User
from bluemeld.environment.models import EnvUpload
from bluemeld.incident.org_data import copied_tables
from bluemeld.incident.org_rows import count_rows
from bluemeld.integrations.models import Job, WebhookDelivery
from bluemeld.reports.exports import replay as replay_export
from bluemeld.storage import get_storage

from helpers import new_board
from small_org import SmallOrg

ASSET_CSV = b"hostname,ip\nFS-01,10.0.0.5\n"
# A webhook URL whose path is the credential (as a Slack URL's is), with a token found nowhere else.
HOOK_TOKEN = "hOoKt0kenZq"
HOOK_URL = f"https://hooks.example/services/T000/B000/{HOOK_TOKEN}"
PERSON_PASSWORD = "handover-pw-Zq7-unique"


@pytest.fixture
def database(app, tmp_env, monkeypatch):
    """The command line's configured database: this test's, which `app` serves."""
    monkeypatch.setattr(get_settings(), "database_url", tmp_env["db_url"])
    return app


@dataclass(frozen=True)
class Handover:
    """What `bluemeld handover` wrote: the archive's files by name, its bytes, and standard error."""

    files: dict[str, bytes]
    raw: bytes
    err: str


def _handover(capsysbinary: Any, slug: str = "demo") -> Handover:
    assert cli.main(["handover", "--org", slug]) == 0
    out, err = capsysbinary.readouterr()
    with zipfile.ZipFile(io.BytesIO(out)) as z:
        files = {name: z.read(name) for name in z.namelist()}
    return Handover(files, out, err.decode())


def _manifest(h: Handover) -> Any:
    return json.loads(h.files["manifest.json"])


def _uploads(client_for: Any, demo: Any) -> None:
    """A team's asset list and the organization's own (a COP build's)."""
    ws = demo["ws"]["blue-1"].id
    file = {"file": ("assets.csv", io.BytesIO(ASSET_CSV), "text/csv")}
    client_for("lee").ok("post", f"/v1/workspaces/{ws}/environment/uploads", files=file)
    cop = {"file": ("cop assets.csv", io.BytesIO(ASSET_CSV), "text/csv")}
    client_for("ian").ok("post", "/v1/cop/build", files=cop)


def _stored_evidence(db: Any, org_id: str) -> list[Evidence]:
    return list(
        db.scalars(
            select(Evidence)
            .join(Investigation, Investigation.id == Evidence.investigation_id)
            .where(Investigation.org_id == org_id, Evidence.tombstoned_at.is_(None), Evidence.storage_key.is_not(None))
            .order_by(Evidence.id)
        ).all()
    )


def _every_byte(h: Handover) -> bytes:
    """Every file's name and contents, uncompressed, as one string of bytes to search."""
    return b"\n".join(name.encode() + b"\n" + data for name, data in h.files.items())


# ---- what it holds ------------------------------------------------------------------------------


def test_every_table_is_in_the_handover_with_its_row_count(demo, db, database, replay_player, capsysbinary):
    h = _handover(capsysbinary)

    manifest = _manifest(h)
    counts = {t.name: count_rows(db, t, demo["org"].id) for t in copied_tables()}
    # the handover's own audit entry is written after the copy
    assert manifest["tables"] == {**counts, "audit_log": counts["audit_log"] - 1}
    assert {name: len(json.loads(h.files[f"tables/{name}.json"])) for name in counts} == manifest["tables"]
    assert not {"tables/auth_sessions.json", "tables/jobs.json", "tables/techniques.json"} & set(h.files)


def test_every_file_is_in_the_handover_under_a_readable_name_with_its_hash(
    demo, db, database, replay_player, capsysbinary, client_for
):
    _uploads(client_for, demo)

    h = _handover(capsysbinary)

    files = {f["id"]: f for f in _manifest(h)["files"]}
    evidence = _stored_evidence(db, demo["org"].id)
    uploads = list(db.scalars(select(EnvUpload).where(EnvUpload.org_id == demo["org"].id)).all())
    for item in [*evidence, *uploads]:
        entry = files[item.id]
        assert (entry["status"], entry["sha256"]) == ("verified", item.sha256)
        assert hashlib.sha256(h.files[entry["path"]]).hexdigest() == item.sha256
    team, org_level = sorted(uploads, key=lambda u: u.workspace_id is None)
    assert files[team.id]["path"] == f"files/blue-1/uploads/{team.id}-assets.csv"
    assert files[org_level.id]["path"] == f"files/_organization/uploads/{org_level.id}-cop_assets.csv"
    assert all(files[e.id]["path"].startswith("files/blue-") and "/board-" in files[e.id]["path"] for e in evidence)


def test_the_close_out_package_is_inside(demo, database, replay_player, capsysbinary):
    h = _handover(capsysbinary)

    inner = {n.removeprefix("close-out/"): n for n in h.files if n.startswith("close-out/")}
    assert {"README.txt", "timeline.csv", "evidence-index.csv", "SHA256SUMS"} <= set(inner)
    for line in h.files["close-out/SHA256SUMS"].decode().splitlines():
        digest, name = line.split("  ", 1)
        assert hashlib.sha256(h.files[f"close-out/{name}"]).hexdigest() == digest, name
    assert "close-out/" in h.files["README.txt"].decode()
    assert (
        "Built by:            the bluemeld handover command, on the server" in h.files["close-out/README.txt"].decode()
    )


def test_sha256sums_check_out_and_the_printed_sha256_is_the_archives(demo, db, database, replay_player, capsysbinary):
    h = _handover(capsysbinary)

    sums = h.files["SHA256SUMS"].decode().splitlines()
    assert {line.split("  ", 1)[1] for line in sums} == set(h.files) - {"SHA256SUMS"}
    for line in sums:
        digest, name = line.split("  ", 1)
        assert hashlib.sha256(h.files[name]).hexdigest() == digest, name
    archive = hashlib.sha256(h.raw).hexdigest()
    assert f"SHA-256: {archive}" in h.err
    entry = db.scalar(select(AuditLog).where(AuditLog.action == "organization.handed_over"))
    assert entry is not None and (entry.actor_kind, entry.detail["sha256"]) == ("system", archive)
    assert db.scalar(select(AuditLog.id).where(AuditLog.action == "organization.closed_out")) is not None


# ---- what it leaves out --------------------------------------------------------------------------


def _seed_credentials(db: Any, client_for: Any) -> list[str]:
    """Every kind of credential the deployment holds, with values found nowhere else; returns them, and
    their stored forms (hashes, session ids), to search a copy for."""
    admin = client_for("admin")
    hook = admin.ok("post", "/v1/admin/webhooks", json={"name": "Slack", "url": HOOK_URL})
    client = admin.ok("post", "/v1/admin/api-clients", json={"name": "SIEM", "scopes": ["feed:read"]})
    person = {"display_name": "Pat Doe", "email": "pat@demo.test", "password": PERSON_PASSWORD, "roles": []}
    admin.ok("post", "/v1/admin/users", json=person)
    db.add(WebhookDelivery(webhook_id=hook["id"], outbox_id=1, last_error=f"HTTP 404 from {HOOK_URL}"))
    db.add(OidcState(state="oidc-state-Zq7", nonce="oidc-nonce-Zq7", code_verifier="pkce-verifier-Zq7"))
    db.add(Job(kind="webhook_test", payload={"token": "job-payload-Zq7"}))
    db.commit()
    db.expire_all()
    return [
        HOOK_TOKEN,
        hook["secret"],
        client["client_secret"],
        PERSON_PASSWORD,
        "oidc-state-Zq7",
        "oidc-nonce-Zq7",
        "pkce-verifier-Zq7",
        "job-payload-Zq7",
        *db.scalars(select(ApiClient.secret_hash).where(ApiClient.org_id == _demo_org_id(db))).all(),
        *[h for h in db.scalars(select(User.password_hash).where(User.org_id == _demo_org_id(db))).all() if h],
        *db.scalars(select(AuthSession.id)).all(),
        *db.scalars(select(AuthSession.csrf_token)).all(),
    ]


def _demo_org_id(db: Any) -> str:
    return str(db.scalar(select(Organization.id).where(Organization.slug == "demo")))


def test_no_credential_is_in_the_handover(demo, db, database, replay_player, capsysbinary, client_for):
    secrets = _seed_credentials(db, client_for)

    h = _handover(capsysbinary)

    everything = _every_byte(h)
    assert [s for s in secrets if s.encode() in everything] == []
    hooks = json.loads(h.files["tables/webhooks.json"])
    assert hooks and all({"url", "secret"}.isdisjoint(h) for h in hooks)


def test_another_organizations_rows_never_appear(app, demo, db, database, replay_player, capsysbinary):
    other = SmallOrg(app, db)
    new_board(other.lead, other.ws_id, title="Other incident board")
    other.admin.ok("post", "/v1/admin/webhooks", json={"name": "Other", "url": "https://hooks.example/other"})

    h = _handover(capsysbinary)

    everything = _every_byte(h)
    assert other.org_id.encode() not in everything and other.ws_id.encode() not in everything
    assert b"Other incident board" not in everything


# ---- what it lists ------------------------------------------------------------------------------


def test_a_missing_and_a_changed_file_are_listed_not_skipped(demo, db, database, replay_player, capsysbinary):
    gone, changed = _stored_evidence(db, demo["org"].id)[:2]
    get_storage().delete(gone.storage_key or "")
    get_storage().delete(changed.storage_key or "")
    get_storage().put(changed.storage_key or "", b"not what was uploaded")

    h = _handover(capsysbinary)

    manifest = _manifest(h)
    missing = {f["id"]: f for f in manifest["not_included"]}
    files = {f["id"]: f for f in manifest["files"]}
    assert (missing[gone.id]["status"], missing[gone.id]["sha256"]) == ("missing", gone.sha256)
    assert (files[changed.id]["status"], files[changed.id]["sha256"]) == ("hash mismatch", changed.sha256)
    assert files[changed.id]["found_sha256"] == hashlib.sha256(b"not what was uploaded").hexdigest()
    assert h.files[files[changed.id]["path"]] == b"not what was uploaded"
    assert "Check manifest.json: 2 files are missing, unreadable or fail their hash." in h.err


def test_a_tombstoned_items_file_is_listed_as_deliberately_removed(
    demo, db, database, replay_player, capsysbinary, client_for
):
    item = _stored_evidence(db, demo["org"].id)[0]
    client_for("lee").ok("post", f"/v1/evidence/{item.id}/tombstone", json={"reason": "Not needed"})

    h = _handover(capsysbinary)

    assert {f["id"]: f["status"] for f in _manifest(h)["not_included"]}[item.id] == "tombstoned"


# ---- refusals -------------------------------------------------------------------------------------


def test_a_handover_the_close_out_package_cant_go_in_is_refused_before_anything_is_written(
    demo, database, capsysbinary, monkeypatch, tmp_path
):
    monkeypatch.setattr(replay_export, "PLAYER_PATH", tmp_path / "missing.js")

    with pytest.raises(SystemExit) as stopped:
        cli.main(["handover", "--org", "demo"])

    out, err = capsysbinary.readouterr()
    assert (stopped.value.code, out) == (1, b"")
    assert "bluemeld handover: The standalone replay player is not built" in err.decode()


def test_a_handover_of_an_unknown_organization_is_refused(database, capsys):
    with pytest.raises(SystemExit) as stopped:
        cli.main(["handover", "--org", "nobody"])

    assert stopped.value.code == 1
    assert capsys.readouterr().err == "bluemeld handover: there is no organization with the slug nobody.\n"


def test_no_route_serves_the_handover(app):
    """The handover copies everything, so it is the operator's command alone (docs/user-guide.md)."""
    assert not [r for r in app.routes if "handover" in getattr(r, "path", "")]


# ---- archived or live ---------------------------------------------------------------------------


def test_a_live_incidents_handover_says_so_and_the_command_warns(demo, db, database, replay_player, capsysbinary):
    h = _handover(capsysbinary)

    assert "Archived:            no: the incident was live" in h.files["README.txt"].decode()
    assert h.err.rstrip().endswith("and build the handover again, so it is final.")
    entry = db.scalar(select(AuditLog).where(AuditLog.action == "organization.handed_over"))
    assert entry is not None and entry.detail["archived_at"] is None


def test_an_archived_incidents_handover_is_built_with_a_mismatch_audited(
    demo, db, database, replay_player, capsysbinary, client_for
):
    """The archive refuses changes made through the API; the command and its audit entries are the
    server's own, so the handover of an archived incident is built and committed."""
    changed = _stored_evidence(db, demo["org"].id)[0]
    archived_at = client_for("admin").ok("post", "/v1/admin/organization/archive")["archived_at"]
    get_storage().delete(changed.storage_key or "")
    get_storage().put(changed.storage_key or "", b"not what was uploaded")

    h = _handover(capsysbinary)

    assert f"Archived:            {archived_at}, by Admin" in h.files["README.txt"].decode()
    assert f"The incident was archived {archived_at}: the handover is final." in h.err
    db.expire_all()
    assert db.scalar(select(AuditLog.target_id).where(AuditLog.action == "evidence.hash_mismatch")) == changed.id
    entry = db.scalar(select(AuditLog).where(AuditLog.action == "organization.handed_over"))
    assert entry is not None and entry.detail["archived_at"] == archived_at
