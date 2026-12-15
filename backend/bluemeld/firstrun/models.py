"""firstrun: when the first-run setup opened, at the server's last start."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Final

from sqlalchemy import Integer
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, UTCDateTime, utcnow

# The setup stays open this long after a start (SPEC 7, "First-run setup").
SETUP_WINDOW: Final = timedelta(minutes=15)


class SetupWindow(Base):
    """When the setup opened: the server's last start while it had no organization. There is at most
    one: a start replaces it, and making an organization deletes it. It is the server's own state,
    tied to no organization (`incident/org_rows.py`, `SERVER_TABLES`)."""

    __tablename__ = "setup_windows"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    opened_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
