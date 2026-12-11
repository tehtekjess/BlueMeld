"""plan: a question's investigation plan (SPEC 2.21). It is the technical questions that would answer the question, each
with the sources to look in, and for each source the queries or actions to run and what they came back with. A technical
question may be worked in an investigation, whose cards its results then cite."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Final

from sqlalchemy import ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, new_id


class StepOutcome(StrEnum):
    """What a query or an action came to."""

    TODO = "todo"
    RUNNING = "running"
    DONE = "done"
    FOUND = "found"
    NOTHING = "nothing"
    CANT = "cant"  # it couldn't be run, or its data is missing


OUTCOMES: Final = tuple(StepOutcome)


class PlanRow(Base):
    """A technical question: a row of a question's investigation plan."""

    __tablename__ = "plan_rows"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("prw"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    question_id: Mapped[str] = mapped_column(ForeignKey("plan_questions.id", ondelete="CASCADE"), index=True)
    # the investigation that works it, one of those linked to its question
    investigation_id: Mapped[str | None] = mapped_column(
        ForeignKey("investigations.id", ondelete="SET NULL"), nullable=True, index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)
    why: Mapped[str] = mapped_column(Text, default="")
    ttps: Mapped[list[str]] = mapped_column(JSONType, default=list)  # technique ids: T1059, T1059.001
    answer: Mapped[str] = mapped_column(Text, default="")  # empty while it has none
    answered_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    answered_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # raised when the row is saved, or a result on it is recorded: whoever saves it says which version they read
    version: Mapped[int] = mapped_column(Integer, default=1)


class PlanSource(Base):
    """Where a technical question is looked into, and why its data is missing, when it is."""

    __tablename__ = "plan_sources"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("psc"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    row_id: Mapped[str] = mapped_column(ForeignKey("plan_rows.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(Text)
    gap: Mapped[str] = mapped_column(Text, default="")


class PlanStep(Base):
    """A query or an action on a source: what is run, what it looks for, and what came of it."""

    __tablename__ = "plan_steps"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("pst"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    source_id: Mapped[str] = mapped_column(ForeignKey("plan_sources.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    what: Mapped[str] = mapped_column(Text)
    looking_for: Mapped[str] = mapped_column(Text, default="")
    outcome: Mapped[str] = mapped_column(String(10), default=StepOutcome.TODO)
    note: Mapped[str] = mapped_column(Text, default="")
    # who recorded its result last, and when
    done_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    done_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class PlanStepCard(Base):
    """A card that the result of a query or an action cites: one on the investigation that works its row. It is kept,
    and shown nowhere, while the card is deleted."""

    __tablename__ = "plan_step_cards"
    step_id: Mapped[str] = mapped_column(ForeignKey("plan_steps.id", ondelete="CASCADE"), primary_key=True)
    card_id: Mapped[str] = mapped_column(ForeignKey("cards.id", ondelete="CASCADE"), primary_key=True, index=True)
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
