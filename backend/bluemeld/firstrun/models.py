"""firstrun: the first-run setup's one-time code, kept only as a hash."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Final

from sqlalchemy import Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, UTCDateTime, utcnow

# A setup code works for this long after it was made (SPEC 7, "First-run setup").
SETUP_CODE_LIFETIME: Final = timedelta(hours=24)


class SetupCode(Base):
    """The one-time code that proves a person runs this server while it has no organization. Only
    its SHA-256 is kept. There is at most one: making a new code deletes the others. It is the
    server's own state, tied to no organization (`incident/org_rows.py`, `SERVER_TABLES`)."""

    __tablename__ = "setup_codes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code_hash: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
