"""requirements: what Management needs to know about the incident (priority intelligence requirements),
and the Intel cell's answers to them."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Final

from sqlalchemy import ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, UTCDateTime, new_id, utcnow


class RequirementStatus(StrEnum):
    """A requirement is open until the Intel cell answers it; either side closes it when it no longer
    matters. Opening an answered one again asks for a fresh answer, and keeps the last one meanwhile."""

    OPEN = "open"
    ANSWERED = "answered"
    CLOSED = "closed"


REQUIREMENT_STATUSES: Final = tuple(RequirementStatus)
# The statuses a requirement is set to by hand; it becomes answered only by being answered.
SETTABLE_STATUSES: Final = (RequirementStatus.OPEN, RequirementStatus.CLOSED)


class Requirement(Base):
    """One thing Management needs to know (the question), why (the decision it informs), where it
    stands in the organization's list, and its current answer, if any."""

    __tablename__ = "requirements"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("req"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    why: Mapped[str] = mapped_column(Text, default="")
    position: Mapped[int] = mapped_column(Integer, default=0)  # its place in the list, from 0
    status: Mapped[str] = mapped_column(String(10), default=RequirementStatus.OPEN)
    # the current answer; every answer, this one included, is also a RequirementAnswer
    answer: Mapped[str] = mapped_column(Text, default="")
    confidence: Mapped[str | None] = mapped_column(String(10), nullable=True)
    answered_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    answered_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    closed_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    closed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class RequirementAnswer(Base):
    """An answer the Intel cell gave a requirement, kept when a later one replaces it."""

    __tablename__ = "requirement_answers"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("rqa"))
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    requirement_id: Mapped[str] = mapped_column(ForeignKey("requirements.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    confidence: Mapped[str] = mapped_column(String(10))
    answered_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    answered_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
