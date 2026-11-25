"""plan: a team's working theory, kept version by version with the changes suggested to it, and what the team
knows: its facts and assumptions (SPEC 2.21)."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Final

from sqlalchemy import ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, UTCDateTime, new_id, utcnow


class TheoryState(StrEnum):
    """Where a version of the working theory stands. A team has at most one current version and at most one
    suggestion waiting; writing or approving a new version makes the current one earlier. Whoever suggested a change
    may withdraw it, or replace it by suggesting again."""

    CURRENT = "current"
    EARLIER = "earlier"
    SUGGESTED = "suggested"
    DECLINED = "declined"
    WITHDRAWN = "withdrawn"


class KnownKind(StrEnum):
    """What the team knows: a fact, which a source shows, or an assumption, which it takes as true until it is
    tested."""

    FACT = "fact"
    ASSUMPTION = "assumption"


KNOWN_KINDS: Final = tuple(KnownKind)


class PlanTheory(Base):
    """One version of a team's working theory: the account of what is happening that the team works from, or
    a change someone suggested to it."""

    __tablename__ = "plan_theories"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("pth"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    state: Mapped[str] = mapped_column(String(10), default=TheoryState.CURRENT)
    written_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    written_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    # who approved or declined a suggestion, and when; for a version written directly, nobody
    decided_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class PlanKnown(Base):
    """A fact or an assumption on a team's plan: what it says, where it comes from (optional), who added it,
    and, for an assumption, whether it has been ruled out."""

    __tablename__ = "plan_known"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("pkn"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(12))
    text: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(Text, default="")
    added_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    added_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    ruled_out_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    ruled_out_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
