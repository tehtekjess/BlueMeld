"""S3 evidence storage (`storage.S3Storage`) against a real S3-compatible store: MinIO from
docker-compose.s3.yml, whose bucket has object lock (and so versioning) turned on.

The tests that need the store are skipped unless BLUEMELD_TEST_S3_ENDPOINT names it; the
`python-s3` step in check.toml starts the store, runs this module and removes the store. By hand:

    docker compose -f docker-compose.s3.yml up -d --wait
    BLUEMELD_TEST_S3_ENDPOINT=http://127.0.0.1:59000 .venv/Scripts/python -m pytest -q tests/test_storage_s3.py
    docker compose -f docker-compose.s3.yml down -v

S3Storage needs boto3 (the backend's `s3` extra); without it, only the tests of the error
classification run."""

from __future__ import annotations

import base64
import hashlib
import importlib.util
import io
import os
import uuid
from collections.abc import Iterator
from datetime import timedelta
from typing import Any, Final

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld import storage
from bluemeld.boards.models import Evidence
from bluemeld.config import Settings, get_settings
from bluemeld.core.models import AuditLog
from bluemeld.db import utcnow
from bluemeld.storage import (
    S3Storage,
    StorageLocked,
    StorageReadError,
    read_verified,
    refused_by_lock,
    sha256_hex,
)

from helpers import new_board
from small_org import SmallOrg

ENDPOINT: Final = os.environ.get("BLUEMELD_TEST_S3_ENDPOINT", "")
# As docker-compose.s3.yml creates them.
BUCKET: Final = os.environ.get("BLUEMELD_TEST_S3_BUCKET", "bluemeld-evidence")
ACCESS_KEY: Final = os.environ.get("BLUEMELD_TEST_S3_ACCESS_KEY", "bluemeld")
SECRET_KEY: Final = os.environ.get("BLUEMELD_TEST_S3_SECRET_KEY", "bluemeld-secret")
OBJECT_SIZE: Final = 4096
# The store keeps a retention date to the second.
CLOCK_SLACK: Final = timedelta(seconds=1)
MISSING_OBJECT: Final = "The evidence file is missing from storage; ask an administrator to restore it"

needs_boto3 = pytest.mark.skipif(
    importlib.util.find_spec("boto3") is None, reason="S3 storage needs the backend's s3 extra (boto3)"
)
needs_store = pytest.mark.skipif(
    not ENDPOINT, reason="needs an S3 store: start docker-compose.s3.yml and set BLUEMELD_TEST_S3_ENDPOINT"
)


def _configure(monkeypatch: pytest.MonkeyPatch, lock_days: int) -> S3Storage:
    """S3Storage on the test store, writing with `lock_days` of object lock."""
    settings = get_settings()
    monkeypatch.setattr(settings, "s3_endpoint", ENDPOINT)
    monkeypatch.setattr(settings, "s3_bucket", BUCKET)
    monkeypatch.setattr(settings, "s3_access_key", ACCESS_KEY)
    monkeypatch.setattr(settings, "s3_secret_key", SECRET_KEY)
    monkeypatch.setattr(settings, "object_lock_days", lock_days)
    return S3Storage()


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch) -> S3Storage:
    """The test store, without object lock."""
    return _configure(monkeypatch, lock_days=0)


@pytest.fixture
def locked_store(monkeypatch: pytest.MonkeyPatch) -> S3Storage:
    """The test store, writing under one day of COMPLIANCE object lock: nobody can delete what it
    writes sooner, so every test uses keys of its own, and `down -v` throws the store away."""
    return _configure(monkeypatch, lock_days=1)


@pytest.fixture
def backend(store: S3Storage) -> Iterator[S3Storage]:
    """The test store as the process's storage backend (`storage.get_storage`)."""
    storage.set_storage(store)
    yield store
    storage.set_storage(None)


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


@pytest.fixture
def evidence_store(app, store: S3Storage) -> S3Storage:
    """The app keeps evidence in the test store, without object lock (`tmp_env` puts the local
    store back afterwards)."""
    storage.set_storage(store)
    return store


@pytest.fixture
def locked_evidence_store(app, locked_store: S3Storage) -> S3Storage:
    """The app keeps evidence in the test store, under object lock."""
    storage.set_storage(locked_store)
    return locked_store


def _key() -> str:
    return f"tests/{uuid.uuid4().hex}/obj"


def _versions(s3: S3Storage, key: str) -> list[dict[str, Any]]:
    """Every version and delete marker the bucket holds for `key` (boto3's JSON, untyped)."""
    listing = s3.client.list_object_versions(Bucket=s3.bucket, Prefix=key)
    return [v for v in listing.get("Versions", []) + listing.get("DeleteMarkers", []) if v["Key"] == key]


def _tombstone_audit(db: Session, ev_id: str) -> AuditLog:
    db.expire_all()
    return db.scalars(
        select(AuditLog).where(AuditLog.action == "evidence.tombstoned", AuditLog.target_id == ev_id)
    ).one()


def _upload(org: SmallOrg, db: Session, data: bytes) -> tuple[Any, str]:
    """Upload `data` as evidence on a new board of the lead's; returns the evidence (parsed JSON)
    and its storage key."""
    inv = new_board(org.lead, org.ws_id, complete=False)["id"]
    r = org.lead.post(
        f"/v1/investigations/{inv}/evidence", files={"file": ("capture.bin", io.BytesIO(data), "application/x-pcap")}
    )
    assert r.status_code == 201, r.text
    ev = r.json()["evidence"]
    row = db.get(Evidence, ev["id"])
    assert row is not None and row.storage_key
    return ev, row.storage_key


# ---- the store on its own -------------------------------------------------------------------


@needs_store
def test_an_object_reads_back_with_the_hash_it_was_written_with(backend):
    key, data = _key(), os.urandom(OBJECT_SIZE)
    backend.put(key, data, "application/octet-stream")

    read = read_verified(key, sha256_hex(data))

    assert read == data


@needs_store
def test_the_store_keeps_the_sha256_checksum_sent_with_an_object(store):
    key, data = _key(), os.urandom(OBJECT_SIZE)

    store.put(key, data)

    head = store.client.head_object(Bucket=store.bucket, Key=key, ChecksumMode="ENABLED")
    assert head["ChecksumSHA256"] == base64.b64encode(hashlib.sha256(data).digest()).decode()


@needs_store
def test_lock_days_put_an_object_under_compliance_retention_for_that_long(locked_store):
    key = _key()
    before = utcnow()

    locked_store.put(key, b"locked")

    retention = locked_store.client.get_object_retention(Bucket=locked_store.bucket, Key=key)["Retention"]
    assert retention["Mode"] == "COMPLIANCE"
    assert before + timedelta(days=1) - CLOCK_SLACK <= retention["RetainUntilDate"] <= utcnow() + timedelta(days=1)


@needs_store
def test_without_lock_days_an_object_has_no_retention(store):
    key = _key()

    store.put(key, b"free")

    assert "ObjectLockMode" not in store.client.head_object(Bucket=store.bucket, Key=key)


@needs_store
@pytest.mark.regression
def test_deleting_an_object_removes_every_version_of_it(store):
    """Regression: on a bucket with object lock, which is versioned, a delete only hid the object
    behind a delete marker, so a tombstoned or retention-removed object's bytes stayed for good."""
    key = _key()
    store.put(key, b"to be removed")

    store.delete(key)

    assert not _versions(store, key)


@needs_store
@pytest.mark.regression
def test_deleting_a_locked_object_is_refused_and_keeps_it(locked_store):
    """Regression: the delete of a locked object succeeded, by hiding it behind a delete marker, so
    `StorageLocked` never came and a tombstone recorded the object as not locked."""
    key = _key()
    locked_store.put(key, b"kept by the lock")

    with pytest.raises(StorageLocked):
        locked_store.delete(key)

    assert locked_store.get(key) == b"kept by the lock"


@needs_store
def test_deleting_a_missing_object_does_nothing(store):
    key = _key()

    store.delete(key)

    assert not _versions(store, key)


@needs_store
def test_keys_lists_every_object_under_a_prefix_whatever_its_latest_version(store):
    prefix = f"tests/{uuid.uuid4().hex}/"
    store.put(f"{prefix}a", b"kept")
    store.put(f"{prefix}b", b"hidden")
    store.client.delete_object(Bucket=store.bucket, Key=f"{prefix}b")  # a delete marker over a version

    assert store.keys(prefix) == [f"{prefix}a", f"{prefix}b"]


@needs_store
def test_a_locked_object_says_until_when(locked_store):
    key = _key()
    before = utcnow()
    locked_store.put(key, b"locked")

    until = locked_store.locked_until(key)

    assert until is not None and before + timedelta(days=1) - CLOCK_SLACK <= until <= utcnow() + timedelta(days=1)


@needs_store
def test_keys_stop_at_the_prefix_boundary(store):
    base = f"tests/{uuid.uuid4().hex}"
    store.put(f"{base}a/obj", b"x")
    store.put(f"{base}ab/obj", b"x")

    assert store.keys(f"{base}a/") == [f"{base}a/obj"]


@needs_store
def test_a_locked_version_under_a_delete_marker_is_listed_with_its_date(locked_store):
    key = _key()
    locked_store.put(key, b"locked")
    locked_store.client.delete_object(Bucket=locked_store.bucket, Key=key)  # hides it; the lock keeps it

    assert key in locked_store.keys(key.rsplit("/", 1)[0] + "/")
    assert locked_store.locked_until(key) is not None


@needs_store
def test_an_object_without_a_lock_has_no_date(store):
    key = _key()
    store.put(key, b"free")

    assert store.locked_until(key) is None


@needs_store
def test_reading_a_missing_object_raises_storage_read_error(store):
    with pytest.raises(StorageReadError):
        store.get(_key())


@pytest.mark.unit
@needs_boto3
def test_an_empty_endpoint_setting_means_aws(monkeypatch):
    monkeypatch.setenv("BLUEMELD_S3_ENDPOINT", "")
    settings = Settings(_env_file=None)
    monkeypatch.setattr(storage, "get_settings", lambda: settings)

    s3 = S3Storage()

    assert s3.client.meta.endpoint_url.endswith(".amazonaws.com")


class _S3Error(Exception):
    """An error with the shape of botocore's ClientError: the store's answer in `response`."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.response = {"Error": {"Code": code, "Message": message}}


@pytest.mark.unit
@pytest.mark.parametrize(
    ("error", "locked"),
    [
        (_S3Error("AccessDenied", "Access Denied because object protected by object lock."), True),
        (_S3Error("ObjectLocked", "Object is locked"), True),
        (_S3Error("InvalidRequest", "Object is WORM protected and cannot be overwritten"), True),
        (_S3Error("InvalidRequest", "Invalid version id specified"), False),
        (_S3Error("NoSuchKey", "The specified key does not exist."), False),
        (OSError("no answer from the store"), False),
    ],
)
def test_only_a_refusal_by_object_lock_counts_as_locked(error, locked):
    assert refused_by_lock(error) is locked


# ---- evidence through the API, kept on S3 ----------------------------------------------------


@needs_store
def test_evidence_kept_on_s3_downloads_intact(org, db, evidence_store):
    data = os.urandom(OBJECT_SIZE)
    ev, _ = _upload(org, db, data)

    r = org.lead.get(f"/v1/evidence/{ev['id']}/download")

    assert r.status_code == 200 and r.content == data
    assert r.headers["x-content-sha256"] == ev["sha256"] == sha256_hex(data)


@needs_store
def test_downloading_evidence_whose_object_is_missing_is_gone(org, db, evidence_store):
    ev, key = _upload(org, db, b"soon missing")
    evidence_store.delete(key)

    r = org.lead.get(f"/v1/evidence/{ev['id']}/download")

    assert r.status_code == 410 and r.json()["detail"] == MISSING_OBJECT


@needs_store
def test_tombstoning_evidence_removes_its_object_from_the_bucket(org, db, evidence_store):
    ev, key = _upload(org, db, b"personal data")

    org.lead.ok("post", f"/v1/evidence/{ev['id']}/tombstone", json={"reason": "personal data"})

    assert not _versions(evidence_store, key)
    assert _tombstone_audit(db, ev["id"]).detail["object_locked"] is False


@needs_store
def test_tombstoning_locked_evidence_keeps_its_object_and_records_the_lock(org, db, locked_evidence_store):
    ev, key = _upload(org, db, b"locked evidence")

    org.lead.ok("post", f"/v1/evidence/{ev['id']}/tombstone", json={"reason": "wrong host"})

    assert locked_evidence_store.get(key) == b"locked evidence"
    assert _tombstone_audit(db, ev["id"]).detail["object_locked"] is True
    assert org.lead.get(f"/v1/evidence/{ev['id']}/download").status_code == 410
