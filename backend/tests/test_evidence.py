"""Evidence integrity: hashed on arrival, verified on read, audited on
download, tombstoned (never deleted), legal hold, object lock."""

from __future__ import annotations

import hashlib
import io
import os
import stat
from collections.abc import Iterator, Sequence
from pathlib import Path
from typing import TYPE_CHECKING, Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld import storage
from bluemeld.boards.models import Evidence
from bluemeld.config import get_settings
from bluemeld.core.models import AuditLog, Organization
from bluemeld.storage import LocalStorage, StorageLocked

from helpers import new_board
from small_org import SmallOrg

if TYPE_CHECKING:
    from conftest import UserClient


def _audit(db: Session, action: str, target_id: str) -> Sequence[AuditLog]:
    db.expire_all()
    return db.scalars(select(AuditLog).where(AuditLog.action == action, AuditLog.target_id == target_id)).all()


def _upload(
    c: UserClient,
    inv: str,
    data: bytes = b"\x89PNG\r\n\x1a\nfake screenshot bytes",
    name: str = "shot.png",
    mime: str = "image/png",
) -> Any:
    """Upload evidence to board `inv`; returns the parsed JSON body."""
    r = c.post(
        f"/v1/investigations/{inv}/evidence",
        files={"file": (name, io.BytesIO(data), mime)},
        data={"caption": "the beacon"},
    )
    assert r.status_code == 201, r.text
    return r.json()


def test_upload_hash_download_verify_and_audit(demo, db, client_for):
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    data = b"2026-09-20 proxy log line\n" * 50
    out = _upload(lee, b["id"], data, "proxy.log", "text/plain")
    ev = out["evidence"]
    assert ev["sha256"] == hashlib.sha256(data).hexdigest() and ev["size"] == len(data)
    assert out["card"]["kind"] == "file" and out["card"]["evidence"]["id"] == ev["id"]
    r = lee.get(f"/v1/evidence/{ev['id']}/download")
    assert r.status_code == 200 and r.content == data
    assert r.headers["x-content-sha256"] == ev["sha256"]
    assert "attachment" in r.headers["content-disposition"]
    assert _audit(db, "evidence.downloaded", ev["id"])
    assert _audit(db, "evidence.created", ev["id"])[0].detail["sha256"] == ev["sha256"]
    # an evidence card's content is immutable
    assert lee.patch(f"/v1/cards/{out['card']['id']}", json={"body": "rewritten"}).status_code == 409


def test_hash_mismatch_on_read_raises_and_audits(demo, db, client_for, tmp_env):
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    ev = _upload(lee, b["id"])["evidence"]
    key = db.get(Evidence, ev["id"]).storage_key
    path = tmp_env["objects"] / key
    os.chmod(path, stat.S_IWRITE | stat.S_IREAD)
    path.write_bytes(b"tampered")
    r = lee.get(f"/v1/evidence/{ev['id']}/download")
    assert r.status_code == 500
    assert _audit(db, "evidence.hash_mismatch", ev["id"])


def test_tombstone_unrecoverable_hash_and_audit_remain(demo, db, client_for, tmp_env):
    lee, alice = client_for("lee"), client_for("alice")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    ev = _upload(lee, b["id"])["evidence"]
    key = db.get(Evidence, ev["id"]).storage_key
    assert alice.post(f"/v1/evidence/{ev['id']}/tombstone", json={"reason": "wrong host"}).status_code == 403
    assert lee.post(f"/v1/evidence/{ev['id']}/tombstone", json={"reason": " "}).status_code == 422
    lee.ok("post", f"/v1/evidence/{ev['id']}/tombstone", json={"reason": "contains a customer's personal data"})
    assert lee.get(f"/v1/evidence/{ev['id']}/download").status_code == 410
    meta = lee.ok("get", f"/v1/evidence/{ev['id']}")
    assert meta["tombstoned"] and meta["sha256"] == ev["sha256"]
    assert not (tmp_env["objects"] / key).exists()
    assert _audit(db, "evidence.tombstoned", ev["id"]) and _audit(db, "evidence.created", ev["id"])
    item = next(e for e in lee.ok("get", f"/v1/investigations/{b['id']}/evidence") if e["id"] == ev["id"])
    assert item["tombstoned"] and item["sha256"] == ev["sha256"]


def test_legal_hold_blocks_tombstoning(demo, db, client_for):
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    ev = _upload(lee, b["id"])["evidence"]
    lee.ok("put", f"/v1/investigations/{b['id']}/legal-hold", json={"legal_hold": True})
    assert lee.post(f"/v1/evidence/{ev['id']}/tombstone", json={"reason": "x"}).status_code == 409
    lee.ok("put", f"/v1/investigations/{b['id']}/legal-hold", json={"legal_hold": False})
    client_for("admin").ok("put", "/v1/admin/organization", json={"legal_hold": True})
    assert lee.post(f"/v1/evidence/{ev['id']}/tombstone", json={"reason": "x"}).status_code == 409
    db.expire_all()
    assert db.get(Organization, demo["org"].id).legal_hold is True


def test_object_lock_resists_deletion(demo, db, client_for, tmp_env):
    storage.set_storage(LocalStorage(tmp_env["objects"], lock_days=30))
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    ev = _upload(lee, b["id"])["evidence"]
    key = db.get(Evidence, ev["id"]).storage_key
    try:
        storage.get_storage().delete(key)
        raise AssertionError("delete should be refused under object lock")
    except StorageLocked:
        pass
    lee.ok("post", f"/v1/evidence/{ev['id']}/tombstone", json={"reason": "x"})
    assert (tmp_env["objects"] / key).exists()  # bytes kept by the lock…
    assert lee.get(f"/v1/evidence/{ev['id']}/download").status_code == 410  # …but never served
    assert _audit(db, "evidence.tombstoned", ev["id"])[0].detail["object_locked"] is True


def test_upload_size_limit_and_safe_inline(demo, client_for):
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id, complete=False)
    ev = _upload(lee, b["id"], b"<svg onload=alert(1)>", "x.svg", "image/svg+xml")["evidence"]
    r = lee.get(f"/v1/evidence/{ev['id']}/download?inline=true")
    assert "attachment" in r.headers["content-disposition"]  # SVG never renders inline
    png = _upload(lee, b["id"])["evidence"]
    r = lee.get(f"/v1/evidence/{png['id']}/download?inline=true")
    assert r.headers["content-disposition"].startswith("inline") and r.headers["content-security-policy"] == "sandbox"


# ---- storing, keeping text and downloading (SPEC 4.9) -------------------------------------------

PNG = b"\x89PNG\r\n\x1a\nfake screenshot bytes"
TEXT_KEPT_CHARS = 500_000


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _small_board(org: SmallOrg) -> str:
    return str(
        org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Beacon"})["investigation"][
            "id"
        ]
    )


def _object_path(db: Session, tmp_env: Any, ev_id: str) -> Path:
    """Where the evidence's object is on disk, made writable so a test can damage it."""
    evidence = db.get(Evidence, ev_id)
    assert evidence is not None and evidence.storage_key
    path = Path(tmp_env["objects"]) / evidence.storage_key
    os.chmod(path, stat.S_IWRITE | stat.S_IREAD)
    return path


def test_evidence_is_stored_once_under_its_board_and_read_only(org, db, tmp_env):
    inv = _small_board(org)

    ev = _upload(org.lead, inv)["evidence"]

    evidence = db.get(Evidence, ev["id"])
    assert evidence is not None
    org_id, ws_id, inv_id, obj = evidence.storage_key.split("/")
    assert (org_id, ws_id, inv_id) == (org.org_id, org.ws_id, inv) and obj.startswith("obj_")
    assert not os.access(Path(tmp_env["objects"]) / evidence.storage_key, os.W_OK)


@pytest.mark.parametrize(
    ("name", "mime", "data", "kept"),
    [
        ("proxy.log", "application/octet-stream", b"line", "line"),
        ("alert.json", "application/octet-stream", b"{}", "{}"),
        ("lure.eml", "message/rfc822", b"From: a", "From: a"),
        ("latin1.txt", "text/plain", b"\xff\xfe bad", None),
        ("blob.bin", "application/octet-stream", b"plain", None),
    ],
    ids=["log", "json", "eml", "not utf-8", "binary"],
)
def test_text_is_kept_only_from_utf8_text_files(org, db, name, mime, data, kept):
    inv = _small_board(org)

    ev = _upload(org.lead, inv, data, name, mime)["evidence"]

    evidence = db.get(Evidence, ev["id"])
    assert evidence is not None and evidence.raw_text == kept


def test_kept_text_is_cut_to_500000_characters(org, db):
    inv = _small_board(org)

    ev = _upload(org.lead, inv, b"a" * (TEXT_KEPT_CHARS + 1), "big.txt", "text/plain")["evidence"]

    evidence = db.get(Evidence, ev["id"])
    assert evidence is not None and len(evidence.raw_text or "") == TEXT_KEPT_CHARS


def test_a_hash_mismatch_says_it_was_audited(org, db, tmp_env):
    ev = _upload(org.lead, _small_board(org))["evidence"]
    _object_path(db, tmp_env, ev["id"]).write_bytes(b"tampered")

    r = org.lead.get(f"/v1/evidence/{ev['id']}/download")

    assert (r.status_code, r.json()["detail"]) == (
        500,
        "Stored evidence failed its integrity check; the event has been audited",
    )


def test_a_missing_object_is_gone(org, db, tmp_env):
    ev = _upload(org.lead, _small_board(org))["evidence"]
    _object_path(db, tmp_env, ev["id"]).unlink()

    r = org.lead.get(f"/v1/evidence/{ev['id']}/download")

    assert r.status_code == 410


@pytest.mark.parametrize(
    ("name", "mime", "data", "disposition"),
    [
        ("a.gif", "image/gif", b"GIF89a", "inline"),
        ("a.webp", "image/webp", b"RIFF0000WEBP", "inline"),
        ("a.jpg", "image/jpeg", b"\xff\xd8\xff", "inline"),
        ("a.txt", "text/plain", b"hello", "inline"),
        ("a.html", "text/html", b"<b>x</b>", "attachment"),
        ("a.pdf", "application/pdf", b"%PDF-1.4", "attachment"),
    ],
    ids=["gif", "webp", "jpeg", "text", "html", "pdf"],
)
def test_only_safe_types_show_inline(org, name, mime, data, disposition):
    ev = _upload(org.lead, _small_board(org), data, name, mime)["evidence"]

    r = org.lead.get(f"/v1/evidence/{ev['id']}/download?inline=true")

    assert r.headers["content-disposition"].split(";")[0] == disposition
    assert (r.headers["x-content-type-options"], r.headers["content-security-policy"]) == ("nosniff", "sandbox")


@pytest.fixture
def configured_storage(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Iterator[storage.Storage]:
    """The store the settings choose: local files in `tmp_path`, under a three-day object lock."""
    settings = get_settings()
    monkeypatch.setattr(settings, "storage_backend", "local")
    monkeypatch.setattr(settings, "storage_dir", tmp_path)
    monkeypatch.setattr(settings, "object_lock_days", 3)
    storage.set_storage(None)
    yield storage.get_storage()
    storage.set_storage(None)


@pytest.mark.unit
def test_the_configured_object_lock_reaches_the_store(configured_storage):
    configured_storage.put("org/ws/inv/obj_1", b"one")

    with pytest.raises(StorageLocked):
        configured_storage.delete("org/ws/inv/obj_1")
