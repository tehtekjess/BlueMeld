"""What the first-run setup's tests share (SPEC 7, "First-run setup"): a live code, the body the
setup takes, a browser at an address of its own (the throttle counts per address), and the server's
own row for the code."""

from __future__ import annotations

from typing import Any, Final

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.firstrun.codes import issue_code
from bluemeld.firstrun.models import SetupCode

ORGANIZATION: Final = {"name": "Halcyon Health", "slug": "halcyon-health", "purpose": "incidents"}
ADMIN: Final = {"name": "Dana Whitfield", "email": "dana@halcyon.example", "password": "copper kettle harbor"}
# A code no draw makes: its characters are all one.
WRONG_CODE: Final = "2222-2222-2222"
ADDRESS: Final = "203.0.113.7"


def live_code(db: Session) -> str:
    """A new live code, committed; the one the start made stops working."""
    code = issue_code(db)
    db.commit()
    return code


def setup_body(code: str, organization: dict[str, Any] | None = None, admin: dict[str, Any] | None = None) -> Any:
    """What the page's Create sends: the code, and Halcyon Health and Dana unless others are given."""
    return {"code": code, "organization": {**ORGANIZATION, **(organization or {})}, "admin": {**ADMIN, **(admin or {})}}


def browser(app: FastAPI, address: str = ADDRESS) -> TestClient:
    """A browser at `address`, nobody signed in, that reads a server error as a 500."""
    return TestClient(app, client=(address, 50000), raise_server_exceptions=False)


def code_rows(db: Session) -> list[SetupCode]:
    """Every setup code the server keeps, as committed now."""
    db.expire_all()
    return list(db.scalars(select(SetupCode)).all())
