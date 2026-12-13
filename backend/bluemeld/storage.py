"""Object storage for evidence and uploads.

Evidence is immutable: objects are written once, hashed on arrival (SHA-256), verified on every
read, and never overwritten. `LocalStorage` marks files read-only; `S3Storage` uses object lock
(COMPLIANCE mode) when `object_lock_days` > 0, as on MinIO with a lock-enabled bucket.
"""

from __future__ import annotations

import base64
import hashlib
import importlib
import os
import stat
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import ModuleType
from typing import Final, Protocol

from .config import get_settings
from .db import utcnow

S3_BACKEND: Final = "s3"
DEFAULT_MIME: Final = "application/octet-stream"
SECONDS_PER_DAY: Final = 86400
# Characters a Windows path reads as a separator, a drive or a file's second stream. Local storage
# refuses a key holding one on every system, so a store accepts the same keys wherever it runs.
WINDOWS_PATH_CHARS: Final = ("\\", ":")
# S3 error codes that mean object lock refused a delete, and the words of MinIO's own refusal
# (its code, InvalidRequest, is also used for other mistakes).
S3_LOCK_ERRORS: Final = ("AccessDenied", "ObjectLocked")
S3_LOCK_MESSAGE: Final = "WORM protected"
# S3 error codes that mean no object is stored under the key (GetObject's, and HeadObject's bare status).
S3_MISSING_ERRORS: Final = ("NoSuchKey", "NotFound", "404")
# S3 error codes that mean a version has no retention date: none was set, the bucket has no object
# lock, or the version is a delete marker.
S3_NO_RETENTION_ERRORS: Final = (
    "NoSuchObjectLockConfiguration",
    "ObjectLockConfigurationNotFoundError",
    "MethodNotAllowed",
)


class IntegrityError(Exception):
    """Stored bytes no longer match the recorded hash."""


class StorageLocked(Exception):
    """Object lock forbids deleting this object."""


class StorageReadError(OSError):
    """The backend could not return an object: it is missing, or the store refused the read.

    `LocalStorage` raises the file system's `OSError`s; `S3Storage` raises this, so callers catch
    `OSError` whichever backend they have.
    """


def sha256_hex(data: bytes) -> str:
    """The SHA-256 of `data`, as lowercase hex."""
    return hashlib.sha256(data).hexdigest()


class Storage(Protocol):
    """Write-once object store for evidence; `LocalStorage` and `S3Storage` implement it."""

    def put(self, key: str, data: bytes, mime: str = DEFAULT_MIME) -> None:
        """Write a new object; a key is written once."""

    def get(self, key: str) -> bytes:
        """The object's bytes; an `OSError` when it can't be read."""

    def exists(self, key: str) -> bool:
        """Whether an object is stored under `key`."""

    def delete(self, key: str) -> None:
        """Remove the object; `StorageLocked` while object lock holds it."""

    def keys(self, prefix: str) -> list[str]:
        """Every key stored under `prefix` (a folder such as `<org id>/`), sorted."""

    def locked_until(self, key: str) -> datetime | None:
        """When object lock stops keeping the object; None when no lock keeps it now."""


class LocalStorage:
    """Objects as read-only files under `root`; deletes are refused for `lock_days` after writing."""

    def __init__(self, root: Path, lock_days: int = 0) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.lock_days = lock_days

    def _path(self, key: str) -> Path:
        """The file for `key`; a `ValueError` unless it lies inside the store (not the store itself)
        and holds none of `WINDOWS_PATH_CHARS`."""
        if any(c in key for c in WINDOWS_PATH_CHARS):
            raise ValueError("bad key")
        root = self.root.resolve()
        p = (root / key).resolve()
        # Compare whole path components: a string prefix would let `../objects-old/x` through.
        if p == root or not p.is_relative_to(root):
            raise ValueError("bad key")
        return p

    def put(self, key: str, data: bytes, mime: str = DEFAULT_MIME) -> None:
        """Write a new object; an existing key raises `FileExistsError`."""
        del mime  # a file keeps no content type
        p = self._path(key)
        if p.exists():
            raise FileExistsError(key)
        p.parent.mkdir(parents=True, exist_ok=True)
        with open(p, "xb") as f:
            f.write(data)
        os.chmod(p, stat.S_IREAD | stat.S_IRGRP)

    def get(self, key: str) -> bytes:
        """The object's bytes."""
        return self._path(key).read_bytes()

    def exists(self, key: str) -> bool:
        """Whether an object is stored under `key`."""
        return self._path(key).exists()

    def delete(self, key: str) -> None:
        """Remove the object; raises `StorageLocked` while its lock lasts."""
        p = self._path(key)
        if not p.exists():
            return
        if self.lock_days > 0:
            age = utcnow().timestamp() - p.stat().st_mtime
            if age < self.lock_days * SECONDS_PER_DAY:
                raise StorageLocked(key)
        os.chmod(p, stat.S_IWRITE | stat.S_IREAD)
        p.unlink()

    def keys(self, prefix: str) -> list[str]:
        """Every key stored under `prefix`, sorted; none when the folder doesn't exist."""
        folder = self._path(prefix.rstrip("/"))
        if not folder.is_dir():
            return []
        root = self.root.resolve()
        return sorted(f.relative_to(root).as_posix() for f in folder.rglob("*") if f.is_file())

    def locked_until(self, key: str) -> datetime | None:
        """When the file's lock (`lock_days` from its writing) ends, if it hasn't yet."""
        p = self._path(key)
        if self.lock_days <= 0 or not p.exists():
            return None
        until = datetime.fromtimestamp(p.stat().st_mtime, tz=UTC) + timedelta(days=self.lock_days)
        return until if until > utcnow() else None


def _optional(module: str) -> ModuleType:  # pragma: no cover - only S3Storage uses it
    """A module of the optional `s3` extra (boto3), imported only when S3 storage is used."""
    return importlib.import_module(module)


class S3Storage:  # pragma: no cover - tests/test_storage_s3.py runs it against MinIO (the python-s3 step)
    """Objects in an S3 bucket (MinIO in deployment), under object lock when `object_lock_days` > 0."""

    def __init__(self) -> None:
        s = get_settings()
        self.bucket = s.s3_bucket
        self.lock_days = s.object_lock_days
        self.client = _optional("boto3").client(
            "s3",
            endpoint_url=s.s3_endpoint,
            aws_access_key_id=s.s3_access_key,
            aws_secret_access_key=s.s3_secret_key,
            region_name=s.s3_region,
        )
        errors = _optional("botocore.exceptions")
        # Every error botocore raises for a request: the service's answer, or no answer at all.
        self.request_errors: tuple[type[Exception], ...] = (errors.ClientError, errors.BotoCoreError)

    def put(self, key: str, data: bytes, mime: str = DEFAULT_MIME) -> None:
        """Write a new object, locked for `lock_days` when set."""
        kwargs: dict[str, object] = {
            "Bucket": self.bucket,
            "Key": key,
            "Body": data,
            "ContentType": mime,
            "ChecksumSHA256": base64.b64encode(hashlib.sha256(data).digest()).decode(),
        }
        if self.lock_days > 0:
            kwargs["ObjectLockMode"] = "COMPLIANCE"
            kwargs["ObjectLockRetainUntilDate"] = utcnow() + timedelta(days=self.lock_days)
        self.client.put_object(**kwargs)

    def get(self, key: str) -> bytes:
        """The object's bytes; raises `StorageReadError` when S3 cannot return them."""
        try:
            data: bytes = self.client.get_object(Bucket=self.bucket, Key=key)["Body"].read()  # boto3 ships no types
        except self.request_errors as e:
            raise StorageReadError(key) from e
        return data

    def exists(self, key: str) -> bool:
        """Whether S3 answers for an object under `key` (any request error counts as no)."""
        try:
            self.client.head_object(Bucket=self.bucket, Key=key)
            return True
        except self.request_errors:
            return False

    def delete(self, key: str) -> None:
        """Remove every stored version of the object; raises `StorageLocked` when object lock keeps one.

        A bucket with object lock is versioned, and a plain delete there only hides the object
        behind a delete marker: its bytes stay, as an older version, for good, and the lock never
        refuses. So each version (and delete marker) goes by its id; an unversioned bucket lists
        its one version with the id "null". Versions the lock keeps stay, and the rest go."""
        locked = False
        for version_id in self._version_ids(key):
            try:
                self.client.delete_object(Bucket=self.bucket, Key=key, VersionId=version_id)
            except self.request_errors[0] as e:  # ClientError: the store's own answer
                if not refused_by_lock(e):
                    raise
                locked = True
        if locked:
            raise StorageLocked(key)

    def keys(self, prefix: str) -> list[str]:
        """Every key under `prefix` with a stored version or delete marker, sorted: a key whose
        latest version is a delete marker still holds bytes in its older versions."""
        found: set[str] = set()
        for page in self.client.get_paginator("list_object_versions").paginate(Bucket=self.bucket, Prefix=prefix):
            found |= {str(v["Key"]) for v in page.get("Versions", []) + page.get("DeleteMarkers", [])}
        return sorted(found)

    def locked_until(self, key: str) -> datetime | None:
        """The latest date object lock keeps any version of the object until, if still to come.

        Raises:
            StorageReadError: S3 refused to say (a missing `s3:GetObjectRetention`, say) or didn't
                answer; only an answer that a version has no retention means no lock.
        """
        dates: list[datetime] = []
        for version_id in self._version_ids(key):
            try:
                answer = self.client.get_object_retention(Bucket=self.bucket, Key=key, VersionId=version_id)
            except self.request_errors as e:
                if _error_code(e) in S3_NO_RETENTION_ERRORS:
                    continue
                raise StorageReadError(key) from e
            dates.append(answer["Retention"]["RetainUntilDate"])
        latest = max(dates, default=None)
        return latest if latest is not None and latest > utcnow() else None

    def _version_ids(self, key: str) -> list[str]:
        """The ids of every version and delete marker stored under exactly `key`."""
        listing = self.client.list_object_versions(Bucket=self.bucket, Prefix=key)
        entries = listing.get("Versions", []) + listing.get("DeleteMarkers", [])
        return [str(v["VersionId"]) for v in entries if v["Key"] == key]


def refused_by_lock(error: Exception) -> bool:
    """Whether S3 refused to delete a version because object lock keeps it: AWS answers
    AccessDenied, MinIO InvalidRequest "Object is WORM protected and cannot be overwritten"."""
    answer = getattr(error, "response", None) or {}
    details = answer.get("Error", {})
    return details.get("Code") in S3_LOCK_ERRORS or S3_LOCK_MESSAGE in str(details.get("Message", ""))


def _error_code(error: Exception) -> object:
    """The error code of S3's answer (botocore's `ClientError`), if it gave one."""
    return (getattr(error, "response", None) or {}).get("Error", {}).get("Code")


def missing_object(error: OSError) -> bool:
    """Whether a failed read means no object is stored under the key: a missing local file, or S3's
    NoSuchKey. Anything else (a refused read, throttling, a network failure) may pass on a retry."""
    if isinstance(error, FileNotFoundError):
        return True
    answer = getattr(error.__cause__, "response", None) or {}
    return answer.get("Error", {}).get("Code") in S3_MISSING_ERRORS


@dataclass
class _Configured:
    """The process's storage backend, chosen from the settings on first use."""

    storage: Storage | None = None


_CONFIGURED: Final = _Configured()


def get_storage() -> Storage:
    """The configured backend: S3 when `storage_backend` is "s3", local files otherwise."""
    if _CONFIGURED.storage is None:
        s = get_settings()
        _CONFIGURED.storage = (
            S3Storage() if s.storage_backend == S3_BACKEND else LocalStorage(s.storage_dir, s.object_lock_days)
        )
    return _CONFIGURED.storage


def set_storage(storage: Storage | None) -> None:
    """Replace the backend (tests use a temporary folder); None chooses again from the settings."""
    _CONFIGURED.storage = storage


def read_verified(key: str, expected_sha256: str) -> bytes:
    """The object's bytes, after checking them against the hash recorded on arrival.

    Raises:
        IntegrityError: The stored bytes no longer match `expected_sha256`.
    """
    data = get_storage().get(key)
    if sha256_hex(data) != expected_sha256:
        raise IntegrityError(key)
    return data
