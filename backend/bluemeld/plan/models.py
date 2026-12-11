"""plan: a team's working theory, kept version by version with the changes suggested to it, what the team knows (its
facts and assumptions), its hypotheses, the tactics it expects none under, its questions, and the investigations that
work them (SPEC 2.21)."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import ClassVar, Final

from sqlalchemy import ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, UTCDateTime, new_id, utcnow
from .suggested import SuggestedRow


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


class Verdict(StrEnum):
    """What testing has shown of a hypothesis so far; a refuted one stays on the plan."""

    TESTING = "testing"
    SUPPORTED = "supported"
    REFUTED = "refuted"


VERDICTS: Final = tuple(Verdict)


class PlanLevel(StrEnum):
    """How soon a question is worked, the soonest first."""

    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


LEVELS: Final = tuple(PlanLevel)


class PlanQuestionStatus(StrEnum):
    """Where a question stands. A reopened one was answered, and then someone said it was not really answered."""

    OPEN = "open"
    ANSWERED = "answered"
    REOPENED = "reopened"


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
    and, for an assumption, whether it has been ruled out and the question that tests it."""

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
    # the question last made from an assumption, whatever has become of it since (`assumptions.py` says which count)
    question_id: Mapped[str | None] = mapped_column(
        ForeignKey("plan_questions.id", ondelete="SET NULL"), nullable=True, index=True
    )


class PlanHypothesis(SuggestedRow):
    """What a team thinks the actor did at one stage, under an ATT&CK tactic; or a change suggested to one, with the
    fields it leaves alone empty. Not a board's own hypothesis (`boards.models.Hypothesis`)."""

    __tablename__ = "plan_hypotheses"
    noun: ClassVar[str] = "hypothesis"
    nouns: ClassVar[str] = "hypotheses"

    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("phy"))
    tactic: Mapped[str] = mapped_column(String(60), default="")  # its shortname: initial-access
    text: Mapped[str] = mapped_column(Text, default="")
    why: Mapped[str] = mapped_column(Text, default="")
    verdict: Mapped[str] = mapped_column(String(10), default=Verdict.TESTING)


class PlanHypothesisRequirement(Base):
    """A requirement a hypothesis would help answer; a suggested change's, the ones it would be left with."""

    __tablename__ = "plan_hypothesis_requirements"
    hypothesis_id: Mapped[str] = mapped_column(ForeignKey("plan_hypotheses.id", ondelete="CASCADE"), primary_key=True)
    requirement_id: Mapped[str] = mapped_column(
        ForeignKey("requirements.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)


class PlanUnexpectedTactic(Base):
    """An ATT&CK tactic a team expects to find nothing under, with the reason: no hypothesis on its plan is under it."""

    __tablename__ = "plan_unexpected_tactics"
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True)
    tactic: Mapped[str] = mapped_column(String(60), primary_key=True)  # its shortname: initial-access
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    reason: Mapped[str] = mapped_column(Text)
    # who said so last, and when: whoever changes the reason says so again
    marked_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    marked_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class PlanQuestion(SuggestedRow):
    """Something a team has to find out, under one of its hypotheses or straight under a requirement; or a change
    suggested to one, with the fields it leaves alone empty. Not a question one team asks another
    (`linkchart.models.Question`)."""

    __tablename__ = "plan_questions"
    noun: ClassVar[str] = "question"
    nouns: ClassVar[str] = "questions"

    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("pqn"))
    # what it sits under: one of the two, except on a change, which has the one it would move the question to, if any
    hypothesis_id: Mapped[str | None] = mapped_column(
        ForeignKey("plan_hypotheses.id", ondelete="CASCADE"), nullable=True, index=True
    )
    requirement_id: Mapped[str | None] = mapped_column(
        ForeignKey("requirements.id", ondelete="CASCADE"), nullable=True, index=True
    )
    text: Mapped[str] = mapped_column(Text, default="")
    # its place in the order of work: its level, then its position there, which a question has once it is on the plan
    level: Mapped[str] = mapped_column(String(10), default="")
    position: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(String(10), default=PlanQuestionStatus.OPEN)
    owner_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    # the current answer, kept while the question is reopened; every answer, this one included, is a PlanQuestionAnswer
    answer: Mapped[str] = mapped_column(Text, default="")
    answered_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    answered_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # while it is reopened: why the answer doesn't answer it, who said so and when
    reopened_why: Mapped[str] = mapped_column(Text, default="")
    reopened_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    reopened_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class PlanQuestionAnswer(Base):
    """An answer given to a question on a team's plan, kept when a later one replaces it."""

    __tablename__ = "plan_question_answers"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("pqa"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    question_id: Mapped[str] = mapped_column(ForeignKey("plan_questions.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    answered_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    answered_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class PlanQuestionInvestigation(Base):
    """A link between a question on a team's plan and an investigation of the team's that works it: any number each way.
    The links of a question taken off the plan are kept, and shown nowhere."""

    __tablename__ = "plan_question_investigations"
    question_id: Mapped[str] = mapped_column(ForeignKey("plan_questions.id", ondelete="CASCADE"), primary_key=True)
    investigation_id: Mapped[str] = mapped_column(
        ForeignKey("investigations.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    linked_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    linked_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
