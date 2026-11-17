"""What the firm kit's tests share (SPEC 3.13): a new organization to import into, and the kit
routes as calls."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Final

from fastapi import FastAPI
from sqlalchemy.orm import Session

from bluemeld.core.models import Organization

from conftest import UserClient
from small_org import another_org

NEW_ADMIN: Final = "root@next.test"
NEW_PASSWORD: Final = "next-incident-2026"
# A technique no ATT&CK has, so the import leaves its template out.
UNKNOWN_TECHNIQUE: Final = "T9999"


def new_org(app: FastAPI, db: Session) -> tuple[Organization, UserClient]:
    """A fresh organization, as `bluemeld create-org` makes it, and its admin signed in."""
    org = another_org(db, "next", NEW_ADMIN, NEW_PASSWORD)
    return org, UserClient(app, NEW_ADMIN, NEW_PASSWORD)


def export_kit(c: UserClient) -> dict[str, Any]:
    """The kit the admin `c` downloads (`GET /admin/kit`)."""
    r = c.get("/v1/admin/kit")
    assert r.status_code == 200, r.text
    return dict(json.loads(r.content))


def import_kit(c: UserClient, kit: dict[str, Any]) -> Any:
    """The response to the admin `c` importing `kit` (`POST /admin/kit`)."""
    return c.post("/v1/admin/kit", files={"file": ("kit.json", json.dumps(kit).encode(), "application/json")})


def without_source(kit: dict[str, Any]) -> dict[str, Any]:
    """The kit without its `source`, which every export writes afresh."""
    return {k: v for k, v in kit.items() if k != "source"}


def minimal_kit(**parts: Any) -> dict[str, Any]:
    """A kit with only these parts."""
    return {"kit_version": 1, **parts}


def kit_file(tmp_path: Path, kit: dict[str, Any]) -> str:
    """The kit written to `kit.json` under `tmp_path`; its path."""
    path = tmp_path / "kit.json"
    path.write_bytes(json.dumps(kit).encode())
    return str(path)
