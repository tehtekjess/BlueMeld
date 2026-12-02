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
    """A requirement is open until it is answered; Management or the Intel cell closes it when it no longer
    matters. Opening an answered one again asks for a fresh answer, and keeps the last one meanwhile. One that
    anyone but Management adds is suggested until Management approves it (open) or declines it; whoever
    suggested it may withdraw it while it waits."""

    OPEN = "open"
    ANSWERED = "answered"
    CLOSED = "closed"
    SUGGESTED = "suggested"
    DECLINED = "declined"
    WITHDRAWN = "withdrawn"


REQUIREMENT_STATUSES: Final = tuple(RequirementStatus)
# The statuses a requirement is set to by hand; it becomes answered only by being answered.
SETTABLE_STATUSES: Final = (RequirementStatus.OPEN, RequirementStatus.CLOSED)
# The requirements on the list: these count toward its limit, take a place in its order, and have questions filed
# under them.
LIVE_STATUSES: Final = (RequirementStatus.OPEN, RequirementStatus.ANSWERED)
# A suggestion that was declined or withdrawn: kept, and shown nowhere.
SET_ASIDE_STATUSES: Final = (RequirementStatus.DECLINED, RequirementStatus.WITHDRAWN)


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
    # who approved, declined or withdrew a suggestion, and when
    decided_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class RequirementAnswer(Base):
    """An answer Management or the Intel cell gave a requirement, for the incident or for one team, kept when a
    later one for the same replaces it."""

    __tablename__ = "requirement_answers"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("rqa"))
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    requirement_id: Mapped[str] = mapped_column(ForeignKey("requirements.id", ondelete="CASCADE"), index=True)
    # the team it answers for; none for the incident's answer
    workspace_id: Mapped[str | None] = mapped_column(
        ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=True, index=True
    )
    text: Mapped[str] = mapped_column(Text)
    confidence: Mapped[str] = mapped_column(String(10))
    answered_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    answered_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
