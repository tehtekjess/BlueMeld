"""linkchart: the team's link chart (the mind map). Boards connect through the observables they
share; connected groups are candidate campaigns with the team's theory; questions track what the
team still needs to find out. Everything here is workspace data: teams never see each other's."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Final

from sqlalchemy import Boolean, Float, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, new_id, utcnow
from .shapes import QuestionSource


class CampaignConfidence(StrEnum):
    """How sure the team is that a campaign's investigations belong together."""

    SUSPECTED = "suspected"
    LIKELY = "likely"
    CONFIRMED = "confirmed"


class CampaignStatus(StrEnum):
    """Whether a campaign is still being worked."""

    OPEN = "open"
    CLOSED = "closed"


class TheoryMode(StrEnum):
    """Whose words a campaign theory is: the assistant's draft, or the team's own."""

    AI = "ai"
    OWN = "own"


class QuestionStatus(StrEnum):
    """A question's lifecycle; `cant` means the person asked can't answer it."""

    OPEN = "open"
    ANSWERED = "answered"
    CANT = "cant"


class QuestionAnchor(StrEnum):
    """What a question is about."""

    INVESTIGATION = "investigation"
    OBSERVABLE = "observable"
    CAMPAIGN = "campaign"
    WORKSPACE = "workspace"  # the team itself: what the Intel cell asks several teams at once


class QuestionFor(StrEnum):
    """Who a question is for: one person, everyone in the team, or everyone in the Fusion cell."""

    USER = "user"
    TEAM = "team"
    INTEL = "intel"


CAMPAIGN_CONFIDENCE: Final = tuple(CampaignConfidence)
CAMPAIGN_STATUSES: Final = tuple(CampaignStatus)
THEORY_MODES: Final = tuple(TheoryMode)
QUESTION_STATUSES: Final = tuple(QuestionStatus)
QUESTION_ANCHORS: Final = tuple(QuestionAnchor)
QUESTION_FOR: Final = tuple(QuestionFor)


class ChartPosition(Base):
    """Where a person pinned a node (board, observable, or campaign) on the chart. Unpinned nodes
    are laid out by the chart itself."""

    __tablename__ = "chart_positions"
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True)
    node_id: Mapped[str] = mapped_column(String(40), primary_key=True)
    x: Mapped[float] = mapped_column(Float)
    y: Mapped[float] = mapped_column(Float)
    updated_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class SuggestionDismissal(Base):
    """A suggested link ("this board mentions that observable but hasn't tagged it") a person
    dismissed; it doesn't come back."""

    __tablename__ = "chart_suggestion_dismissals"
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), primary_key=True)
    observable_id: Mapped[str] = mapped_column(ForeignKey("observables.id", ondelete="CASCADE"), primary_key=True)
    workspace_id: Mapped[str] = mapped_column(String(40), index=True)
    dismissed_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    dismissed_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Campaign(Base):
    """A candidate campaign: a named, connected group of boards with the team's theory. Its
    members are computed from the chart (boards linked through shared observables and links set
    by people); `board_ids` is the membership last seen, which keeps the campaign attached to its
    group as the group grows."""

    __tablename__ = "campaigns"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("cmp"))
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    confidence: Mapped[str] = mapped_column(String(12), default="suspected")
    threat_actor_id: Mapped[str | None] = mapped_column(String(40), nullable=True)  # suspected actor
    status: Mapped[str] = mapped_column(String(10), default="open")
    closed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    closed_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    board_ids: Mapped[list[str]] = mapped_column(JSONType, default=list)
    theory_mode: Mapped[str] = mapped_column(String(4), default="ai")  # ai: the assistant's draft; own: hand-written
    theory_text: Mapped[str] = mapped_column(Text, default="")
    draft_text: Mapped[str] = mapped_column(Text, default="")
    draft_board_ids: Mapped[list[str]] = mapped_column(JSONType, default=list)
    draft_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    draft_source: Mapped[str | None] = mapped_column(
        String(80), nullable=True
    )  # model route, or "outline" when no model is allowed
    draft_pending: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_cell: Mapped[str] = mapped_column(String(6), default="team")  # team | intel: who named it
    theory_by: Mapped[str | None] = mapped_column(String(40), nullable=True)  # who wrote the theory by hand
    theory_cell: Mapped[str | None] = mapped_column(String(6), nullable=True)  # team | intel
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Question(Base):
    """Something the team still needs to find out, about a board, an observable, or a campaign.
    For one person, everyone in the team, or everyone in the Fusion cell."""

    __tablename__ = "questions"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("qst"))
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    anchor_kind: Mapped[str] = mapped_column(String(14))
    anchor_id: Mapped[str] = mapped_column(String(40), index=True)
    text: Mapped[str] = mapped_column(Text)
    asked_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    asked_cell: Mapped[str] = mapped_column(String(6), default="team")  # team | intel
    source: Mapped[QuestionSource] = mapped_column(JSONType, default=dict)
    for_kind: Mapped[str] = mapped_column(String(6), default="team")
    for_user_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    status: Mapped[str] = mapped_column(String(10), default="open", index=True)
    answer: Mapped[str] = mapped_column(Text, default="")
    evidence_ids: Mapped[list[str]] = mapped_column(JSONType, default=list)
    answered_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    answered_cell: Mapped[str | None] = mapped_column(String(6), nullable=True)
    answered_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # the questions the Intel cell asked several teams in one go share this (SPEC 2.14)
    batch_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    # the requirement it helps answer, if any (SPEC 2.19)
    requirement_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
