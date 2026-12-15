"""What the first-run setup's tests share (SPEC 7, "First-run setup"): the body the setup takes, a
browser at an address of its own, the server's own row for the setup's window, and a window that has
passed. The `app` fixture starts the server on a database with no organization, so the setup is open."""

from __future__ import annotations

from typing import Any, Final

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.firstrun.models import SETUP_WINDOW, SetupWindow

ORGANIZATION: Final = {"name": "Halcyon Health", "slug": "halcyon-health", "purpose": "incidents"}
ADMIN: Final = {"name": "Dana Whitfield", "email": "dana@halcyon.example", "password": "copper kettle harbor"}
ADDRESS: Final = "203.0.113.7"


def setup_body(organization: dict[str, Any] | None = None, admin: dict[str, Any] | None = None) -> Any:
    """What the page's Create sends: Halcyon Health and Dana, unless others are given."""
    return {"organization": {**ORGANIZATION, **(organization or {})}, "admin": {**ADMIN, **(admin or {})}}


def browser(app: FastAPI, address: str = ADDRESS) -> TestClient:
    """A browser at `address`, nobody signed in, that reads a server error as a 500."""
    return TestClient(app, client=(address, 50000), raise_server_exceptions=False)


def window_rows(db: Session) -> list[SetupWindow]:
    """Every setup window the server keeps, as committed now."""
    db.expire_all()
    return list(db.scalars(select(SetupWindow)).all())


def let_the_window_pass(db: Session) -> None:
    """Move the start's window back by its whole length, as if the server had waited that long: the
    setup is closed."""
    [window] = window_rows(db)
    window.opened_at -= SETUP_WINDOW
    db.commit()
