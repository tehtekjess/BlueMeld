"""agents: exchange log, question bank, data-source catalog, canned questions, and the closed sets
the agents use (agent names, run statuses, coach triggers, rewrite targets)."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Final

from sqlalchemy import Boolean, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, utcnow
from .guard import GuardHit
from .plan_records import PlanReviewRecord


class AgentName(StrEnum):
    """Which agent an exchange-log entry belongs to."""

    COACH = "coach"
    MAP = "map"
    CAMPAIGN = "campaign"


class AgentStatus(StrEnum):
    """How an agent run ended: answered, answered after the guard redacted it, answered by the
    offline coach, answered by the offline coach because the person's model allowance was used,
    failed, or skipped because the coach is paused. A coach run is `queued` until it runs, and
    `dropped` when it never did (the board closed, or the coach was paused, before its turn)."""

    OK = "ok"
    REDACTED = "redacted"
    OFFLINE = "offline"
    LIMITED = "limited"
    ERROR = "error"
    PAUSED = "paused"
    QUEUED = "queued"
    DROPPED = "dropped"


class CoachTrigger(StrEnum):
    """What asked the coach to run: a board opened, an @coach or button, a TTP review, a
    plain-language rewrite, or a quiet board; or, on a team's plan, a review of it or a question about it."""

    OPEN = "open"
    ON_DEMAND = "on_demand"
    REVIEW = "review"
    REWRITE = "rewrite"
    IDLE = "idle"
    PLAN_REVIEW = "plan_review"
    PLAN_ASK = "plan_ask"


class RewriteTarget(StrEnum):
    """Which text the plain-language rewrite works on."""

    MANAGEMENT_SUMMARY = "management_summary"
    SUMMARY = "summary"
    ASSESSMENT = "assessment"
    EVENT = "event"
    TTP_MANAGEMENT_TEXT = "ttp_management_text"


COACH_TRIGGERS: Final = tuple(CoachTrigger)
REWRITE_TARGETS: Final = tuple(RewriteTarget)


class AgentMessage(Base):
    """One agent run, for the exchange log: what triggered it, a hash of the prompt (never the
    prompt), the answer, and what the output guard caught. A coach run is logged when it is asked
    for (`queued`), so it counts toward the board's (or the plan's) rate limit and, when `assisted` (it may
    ask a model), the person's model allowance from then on. A run on a team's plan has its workspace and
    no investigation."""

    __tablename__ = "agent_messages"
    __table_args__ = (Index("ix_agent_messages_user_created", "user_id", "created_at"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    workspace_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    investigation_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    agent: Mapped[str] = mapped_column(String(20))  # AgentName
    trigger: Mapped[str] = mapped_column(String(20))
    mode: Mapped[str | None] = mapped_column(String(20), nullable=True)
    model: Mapped[str | None] = mapped_column(String(120), nullable=True)
    prompt_hash: Mapped[str] = mapped_column(String(64))
    response: Mapped[str] = mapped_column(Text, default="")
    guard_hits: Mapped[list[GuardHit]] = mapped_column(JSONType, default=list)
    regenerations: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default=AgentStatus.OK)  # AgentStatus
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    user_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    assisted: Mapped[bool] = mapped_column(Boolean, default=False)
    # the offline coach's reasons for its questions, one per question (SPEC 5)
    reasons: Mapped[list[str] | None] = mapped_column(JSONType, nullable=True)
    # on a team's plan (no investigation): the question a person asked about it, and a review's checks with what the
    # model added to them (SPEC 5)
    question: Mapped[str | None] = mapped_column(Text, nullable=True)
    review: Mapped[PlanReviewRecord | None] = mapped_column(JSONType, nullable=True)


class QuestionBankItem(Base):
    """A question the Intel cell wrote for the coach, filed under the kind of finding it fits."""

    __tablename__ = "question_bank"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    trigger_kind: Mapped[str] = mapped_column(String(60))
    question: Mapped[str] = mapped_column(Text)
    tags: Mapped[list[str]] = mapped_column(JSONType, default=list)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)


class DataSource(Base):
    """A platform and data category the teams can search; the coach names only these."""

    __tablename__ = "data_sources"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    platform: Mapped[str] = mapped_column(String(120))
    data_category: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)


class CannedQuestion(Base):
    """A question the Intel cell keeps ready to post on a board."""

    __tablename__ = "canned_questions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    tags: Mapped[list[str]] = mapped_column(JSONType, default=list)
