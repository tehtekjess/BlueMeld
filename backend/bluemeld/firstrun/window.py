"""The first-run setup's window (SPEC 7, "First-run setup").

While the server has no organization, each start opens the setup for `SETUP_WINDOW` to whoever
reaches the server first: there is no code to type. Once the window has passed, the setup stays
closed until the next start, so a server left waiting can't be set up by someone who finds it
later. A start replaces the window; making an organization, by any way, ends the setup and deletes
it (`end_setup`).
"""

from __future__ import annotations

from datetime import datetime
from typing import Final

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..core.models import Organization
from ..db import utcnow
from .models import SETUP_WINDOW, SetupWindow

SECONDS_PER_MINUTE: Final = 60
WINDOW_MINUTES: Final = int(SETUP_WINDOW.total_seconds()) // SECONDS_PER_MINUTE
# What opens a closed setup again: a restart of the server, as the compose file runs it.
RESTART_COMMAND: Final = "docker compose restart app"
# The log's clock: the time the setup closes, as the server keeps it.
LOGGED_TIME: Final = "%H:%M UTC"


def needs_setup(db: Session) -> bool:
    """Whether the server still needs setting up: it has no organization yet."""
    return db.scalar(select(Organization.id).limit(1)) is None


def closes_at(window: SetupWindow) -> datetime:
    """When `window` closes: `SETUP_WINDOW` after it opened."""
    return window.opened_at + SETUP_WINDOW


def open_window(db: Session) -> datetime:
    """Open the setup for `SETUP_WINDOW` from now, in place of any window before; the caller commits.

    Returns:
        When it closes.
    """
    db.execute(delete(SetupWindow))
    window = SetupWindow(opened_at=utcnow())
    db.add(window)
    db.flush()
    return closes_at(window)


def current_window(db: Session) -> SetupWindow | None:
    """The last start's window, open or closed; None when there is none."""
    return db.scalar(select(SetupWindow).order_by(SetupWindow.opened_at.desc(), SetupWindow.id.desc()).limit(1))


def open_until(db: Session) -> datetime | None:
    """When the setup closes, while it is open; None once it has closed, or when no start opened it."""
    window = current_window(db)
    if window is None:
        return None
    closes = closes_at(window)
    return closes if utcnow() < closes else None


def end_setup(db: Session) -> None:
    """An organization now exists, so the setup is over: delete its window (the caller commits).
    Every way of making an organization calls this, the setup itself included."""
    db.execute(delete(SetupWindow))


def setup_address() -> str:
    """Where the setup is: the sign-in page at the server's address (`BLUEMELD_BASE_URL`)."""
    return get_settings().base_url.rstrip("/") + "/"


def setup_message(closes: datetime) -> str:
    """What the log tells the operator when a start opens the setup."""
    return (
        f"Setup is open until {closes.strftime(LOGGED_TIME)} at {setup_address()}: whoever opens it first sets "
        f"BlueMeld up. After that it stays closed until BlueMeld restarts, which opens it for another "
        f"{WINDOW_MINUTES} minutes."
    )
