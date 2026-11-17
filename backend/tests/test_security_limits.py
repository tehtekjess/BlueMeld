"""The hard cap on every request body: one request can't make the server hold more than
`max_request_mb` (by default the upload limit plus room for a form's other fields)."""

from __future__ import annotations

import io
import json
import os
import tracemalloc
from collections.abc import Iterator

import anyio
import pytest
from fastapi.testclient import TestClient

from bluemeld.body_limit import BYTES_PER_MB, MULTIPART_ALLOWANCE_MB, attack_import_mb, max_request_bytes
from bluemeld.config import Settings, get_settings
from bluemeld.core.principal import SESSION_COOKIE

from small_org import SmallOrg

UPLOAD_MB = 1
CAP_BYTES = (UPLOAD_MB + MULTIPART_ALLOWANCE_MB) * BYTES_PER_MB


@pytest.fixture
def org(app, db) -> SmallOrg:
    return SmallOrg(app, db)


@pytest.fixture
def small_cap(monkeypatch) -> None:
    """Uploads of at most 1 MB, so the default cap on a body is 3 MB."""
    monkeypatch.setattr(get_settings(), "max_upload_mb", UPLOAD_MB)
    monkeypatch.setattr(get_settings(), "max_request_mb", None)


def _login_body(size: int) -> bytes:
    """A sign-in body (JSON) of exactly `size` bytes, padded in the password."""
    empty = json.dumps({"email": "nobody@other.test", "password": ""}).encode()
    return json.dumps({"email": "nobody@other.test", "password": "x" * (size - len(empty))}).encode()


def _chunks(data: bytes, size: int = 64 * 1024) -> Iterator[bytes]:
    for start in range(0, len(data), size):
        yield data[start : start + size]


# ---- the cap ------------------------------------------------------------------------------


@pytest.mark.unit
def test_the_cap_defaults_to_the_upload_limit_and_room_for_the_form():
    assert max_request_bytes(Settings(max_upload_mb=25)) == (25 + MULTIPART_ALLOWANCE_MB) * BYTES_PER_MB


@pytest.mark.unit
def test_an_operator_sets_the_cap():
    assert max_request_bytes(Settings(max_upload_mb=25, max_request_mb=40)) == 40 * BYTES_PER_MB


# ---- requests -----------------------------------------------------------------------------


@pytest.mark.regression
def test_a_declared_body_over_the_cap_is_refused(app, small_cap):
    """Regression: only evidence and environment uploads had a size limit, so any other body
    (a sign-in, an intake payload, an import) was read whole, however large."""
    anon = TestClient(app)

    r = anon.post("/v1/auth/login", content=_login_body(CAP_BYTES + 1), headers={"content-type": "application/json"})

    assert r.status_code == 413
    assert r.json()["detail"] == "The request is larger than the 3 MB the server accepts."


@pytest.mark.regression
def test_a_streamed_body_over_the_cap_is_refused(app, small_cap):
    """Regression: a body sent in chunks, with no Content-Length, was read whole, however large."""
    anon = TestClient(app)

    r = anon.post(
        "/v1/auth/login", content=_chunks(_login_body(CAP_BYTES + 1)), headers={"content-type": "application/json"}
    )

    assert r.status_code == 413


def test_a_body_at_the_cap_is_read(app, small_cap):
    anon = TestClient(app)

    r = anon.post("/v1/auth/login", content=_login_body(CAP_BYTES), headers={"content-type": "application/json"})

    assert r.status_code == 401  # read, and refused for the wrong password


def test_a_streamed_body_at_the_cap_is_read(app, small_cap):
    anon = TestClient(app)

    r = anon.post(
        "/v1/auth/login", content=_chunks(_login_body(CAP_BYTES)), headers={"content-type": "application/json"}
    )

    assert r.status_code == 401


def test_an_upload_at_the_upload_limit_still_fits(org, small_cap):
    board = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Big log"})

    r = org.lead.post(
        f"/v1/investigations/{board['investigation']['id']}/evidence",
        files={"file": ("big.log", io.BytesIO(b"x" * UPLOAD_MB * BYTES_PER_MB), "text/plain")},
        data={"caption": "c" * 1000, "body": "b" * 1000},
    )

    assert r.status_code == 201


@pytest.mark.regression
def test_an_import_over_the_cap_is_refused(org, small_cap):
    """Regression: imports read the uploaded file whole, so one request could fill the server's memory."""
    r = org.admin.post(
        "/v1/admin/import/users", files={"file": ("users.csv", io.BytesIO(b"x" * (CAP_BYTES + 1)), "text/csv")}
    )

    assert r.status_code == 413


# ---- the ATT&CK import's own cap ----------------------------------------------------------

ATTACK_MB = 4


@pytest.fixture
def attack_cap(monkeypatch, small_cap) -> None:
    """Bundles of at most 4 MB, while every other body stays capped at 3 MB."""
    monkeypatch.setattr(get_settings(), "max_attack_import_mb", ATTACK_MB)


def _bundle(size: int) -> io.BytesIO:
    """A STIX bundle of `size` bytes with no techniques in it (padded with spaces)."""
    head, tail = b'{"type": "bundle", "objects": [', b"]}"
    return io.BytesIO(head + b" " * (size - len(head) - len(tail)) + tail)


@pytest.mark.unit
@pytest.mark.parametrize(
    ("settings", "mb"),
    [
        (Settings(), 100),
        (Settings(max_attack_import_mb=60), 60),
        (Settings(max_request_mb=500), 498),
    ],
    ids=["default", "set by the operator", "never below the cap on other requests"],
)
def test_the_attack_import_has_its_own_cap(settings, mb):
    assert attack_import_mb(settings) == mb


@pytest.mark.regression
def test_an_attack_bundle_over_the_cap_on_other_requests_is_read(org, attack_cap):
    """Regression: the ATT&CK import had only the cap on any request (27 MB by default), so it refused
    MITRE's Enterprise bundle (about 45 MB), the file SPEC tells admins to upload."""
    r = org.admin.post(
        "/v1/admin/attack/import",
        files={"file": ("enterprise-attack.json", _bundle(ATTACK_MB * BYTES_PER_MB), "application/json")},
    )

    assert r.status_code == 422  # read whole, and refused for its content: no techniques
    assert r.json()["detail"].startswith("The file has no ATT&CK techniques")


def test_an_attack_bundle_over_its_own_cap_is_refused_pointing_to_the_command(org, attack_cap):
    r = org.admin.post(
        "/v1/admin/attack/import",
        files={"file": ("enterprise-attack.json", _bundle((ATTACK_MB + 3) * BYTES_PER_MB), "application/json")},
    )

    assert r.status_code == 413
    assert r.json()["detail"] == (
        f"The ATT&CK bundle is larger than the {ATTACK_MB} MB the server accepts; "
        "import it on the server with bluemeld import-attack instead."
    )


def test_a_streamed_attack_bundle_over_its_own_cap_is_refused(org, attack_cap):
    head = b'--cut\r\nContent-Disposition: form-data; name="file"; filename="enterprise-attack.json"\r\n\r\n'
    form = head + _bundle((ATTACK_MB + 3) * BYTES_PER_MB).getvalue() + b"\r\n--cut--\r\n"

    r = org.admin.post(
        "/v1/admin/attack/import", content=_chunks(form), headers={"content-type": "multipart/form-data; boundary=cut"}
    )

    assert r.status_code == 413


def test_other_routes_keep_the_cap_on_any_request(org, attack_cap):
    r = org.admin.post(
        "/v1/admin/import/users",
        files={"file": ("users.csv", io.BytesIO(b"x" * (ATTACK_MB * BYTES_PER_MB)), "text/csv")},
    )

    assert r.status_code == 413
    assert r.json()["detail"] == "The request is larger than the 3 MB the server accepts."


def test_the_admin_page_learns_the_attack_import_cap(org, attack_cap):
    assert org.admin.ok("get", "/v1/admin/organization")["attack_import_max_mb"] == ATTACK_MB


# ---- CSV cells over the csv module's field limit ------------------------------------------

# A cell longer than the csv module's field limit (128 KiB), well inside the body cap.
LONG_CELL = "x" * (256 * 1024)


@pytest.mark.regression
@pytest.mark.parametrize(
    ("who", "path", "csv_text"),
    [
        ("admin", "/v1/admin/import/users", f"email,display_name\nlong@other.test,{LONG_CELL}\n"),
        ("admin", "/v1/admin/import/workspaces", f"name,slug,code\n{LONG_CELL},long,LONG\n"),
        ("lead", "/v1/workspaces/{ws}/environment/systems/import", f"hostname,ip\n{LONG_CELL},10.0.0.1\n"),
        ("intel_lead", "/v1/bulletins/import", f"type,value\nip,{LONG_CELL}\n"),
    ],
    ids=["users", "workspaces", "systems", "indicators"],
)
def test_a_csv_cell_over_the_field_limit_is_bad_input(org, who, path, csv_text):
    """Regression: a CSV cell longer than 128 KiB made the csv module raise `csv.Error`, which
    nothing handled, so the import failed with a server error (500)."""
    client = getattr(org, who)

    r = client.post(path.format(ws=org.ws_id), files={"file": ("big.csv", io.BytesIO(csv_text.encode()), "text/csv")})

    assert r.status_code == 422
    assert r.json()["detail"].startswith("The file could not be read as CSV")


# ---- the organization export --------------------------------------------------------------

# Many small files: the server holds one file at a time (about four times its size while reading
# and compressing it), so its peak stays well under the export's total; a buffered export is twice it.
EVIDENCE_FILES = 12
EVIDENCE_FILE_BYTES = BYTES_PER_MB


def _export_peak_memory(app, cookie: str, org_id: str) -> tuple[int, int, int]:
    """Run the export through the ASGI app, dropping each piece of the body as it arrives (as a
    browser saving it to disk would); the status, the bytes received, and the peak memory the
    server's Python allocations reached meanwhile."""
    status, received = 0, 0
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": f"/v1/organizations/{org_id}/export",
        "raw_path": f"/v1/organizations/{org_id}/export".encode(),
        "query_string": b"",
        "root_path": "",
        "headers": [(b"host", b"testserver"), (b"cookie", f"{SESSION_COOKIE}={cookie}".encode())],
        "client": ("127.0.0.1", 1),
        "server": ("testserver", 80),
    }

    async def receive() -> dict[str, object]:
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message: dict[str, object]) -> None:
        nonlocal status, received
        if message["type"] == "http.response.start":
            status = int(message["status"])  # type: ignore[call-overload]  # ASGI message field
        elif message["type"] == "http.response.body":
            received += len(message.get("body", b""))  # type: ignore[arg-type]  # ASGI message field

    tracemalloc.start()
    try:
        anyio.run(app, scope, receive, send)
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    return status, received, peak


@pytest.mark.regression
def test_the_organization_export_never_holds_the_whole_zip_in_memory(app, org):
    """Regression: the export zip was built in memory and then copied into the response, so an
    organization's whole evidence store was held at once, twice; a large one exhausted the server."""
    board = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": "Disk image"})
    for n in range(EVIDENCE_FILES):
        org.lead.ok(
            "post",
            f"/v1/investigations/{board['investigation']['id']}/evidence",
            files={"file": (f"part{n}.bin", io.BytesIO(os.urandom(EVIDENCE_FILE_BYTES)), "application/octet-stream")},
        )

    status, received, peak = _export_peak_memory(app, org.admin.http.cookies[SESSION_COOKIE], org.org_id)

    assert status == 200 and received > EVIDENCE_FILES * EVIDENCE_FILE_BYTES
    assert peak < EVIDENCE_FILES * EVIDENCE_FILE_BYTES
