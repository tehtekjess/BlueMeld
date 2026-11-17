"""observables: typed values seen during investigations (an IOC is an observable someone vetted),
the card spans they were tagged from, their links to investigations, and relations between them."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Final

from sqlalchemy import Boolean, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, new_id, utcnow


class IocState(StrEnum):
    """Whether an observable is an indicator of compromise: `yes`/`no` are decisions, `candidate` awaits one."""

    UNASSESSED = "unassessed"
    CANDIDATE = "candidate"
    YES = "yes"
    NO = "no"


class Mark(StrEnum):
    """How an observable got onto the board: seen in evidence, worked out from other observables, or a guess."""

    OBSERVED = "observed"
    DERIVED = "derived"
    HYPOTHESIZED = "hypothesized"


class RelationVerb(StrEnum):
    """How one observable relates to another."""

    RESOLVES_TO = "resolves_to"
    PARENT_OF = "parent_of"
    CONTAINS = "contains"
    RELATED_TO = "related_to"


class IocMode(StrEnum):
    """Who decides IOCs in this organization: the Fusion cell confirms the team's calls, or reviews them as a cell."""

    FUSION_CONFIRMS = "fusion_confirms"
    REVIEW_CELL = "review_cell"


class MentionSource(StrEnum):
    """Whether a mention was found by the extractor or tagged by hand."""

    AUTO = "auto"
    MANUAL = "manual"


class IocRole(StrEnum):
    """Who made an observable's current IOC call (`Observable.ioc_by_role`): its team or Intel."""

    TEAM = "team"
    INTEL = "intel"


class IocAction(StrEnum):
    """A request to change an observable's IOC state: a hunter flags or unflags it; Intel says yes,
    no, or unassessed."""

    FLAG = "flag"
    UNFLAG = "unflag"
    YES = "yes"
    NO = "no"
    UNASSESSED = "unassessed"


IOC_STATES: Final = tuple(IocState)
MARKS: Final = tuple(Mark)
RELATION_VERBS: Final = tuple(RelationVerb)
IOC_MODES: Final = tuple(IocMode)
INTEL_DECISIONS: Final = frozenset({IocAction.YES, IocAction.NO, IocAction.UNASSESSED})
TEAM_IOC_ACTIONS: Final = frozenset({IocAction.FLAG, IocAction.UNFLAG})


class Observable(Base):
    """A typed value seen in a workspace (an IP, a domain, a user, ...), stored once per workspace,
    with its IOC state."""

    __tablename__ = "observables"
    __table_args__ = (UniqueConstraint("workspace_id", "type", "value"),)
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("obs"))
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    type: Mapped[str] = mapped_column(String(20))
    subtype: Mapped[str | None] = mapped_column(String(20), nullable=True)
    value: Mapped[str] = mapped_column(String(1000))
    ioc: Mapped[str] = mapped_column(String(12), default="unassessed", index=True)
    ioc_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    ioc_by_role: Mapped[str | None] = mapped_column(String(10), nullable=True)  # team | intel
    ioc_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    ioc_note: Mapped[str] = mapped_column(Text, default="")
    common: Mapped[bool] = mapped_column(Boolean, default=False)  # too widespread to signal overlap
    first_seen: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)


class ObservableMention(Base):
    """A span on a card: `auto` from the extractor (rebuilt on every save) or `manual` from the
    tag menu (kept across edits while its text is still there)."""

    __tablename__ = "observable_mentions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    card_id: Mapped[str] = mapped_column(ForeignKey("cards.id", ondelete="CASCADE"), index=True)
    type: Mapped[str] = mapped_column(String(20))
    subtype: Mapped[str | None] = mapped_column(String(20), nullable=True)
    value: Mapped[str] = mapped_column(String(1000))
    start: Mapped[int] = mapped_column(Integer, default=0)
    end: Mapped[int] = mapped_column(Integer, default=0)
    source: Mapped[str] = mapped_column(String(8), default="auto")
    text: Mapped[str] = mapped_column(String(1000), default="")


class InvestigationObservable(Base):
    """An observable confirmed on an investigation: how it got there (`mark`) and its evidence."""

    __tablename__ = "investigation_observables"
    __table_args__ = (UniqueConstraint("investigation_id", "observable_id"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    observable_id: Mapped[str] = mapped_column(ForeignKey("observables.id", ondelete="CASCADE"), index=True)
    mark: Mapped[str] = mapped_column(String(20), default="observed")
    evidence_ids: Mapped[list[str]] = mapped_column(JSONType, default=list)
    note: Mapped[str] = mapped_column(Text, default="")
    added_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    added_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class ObservableRelation(Base):
    """A directed relation between two observables in one workspace (`from_id` resolves_to `to_id`)."""

    __tablename__ = "observable_relations"
    __table_args__ = (UniqueConstraint("from_id", "to_id", "verb"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    from_id: Mapped[str] = mapped_column(ForeignKey("observables.id", ondelete="CASCADE"), index=True)
    to_id: Mapped[str] = mapped_column(ForeignKey("observables.id", ondelete="CASCADE"), index=True)
    verb: Mapped[str] = mapped_column(String(20))
    evidence_ids: Mapped[list[str]] = mapped_column(JSONType, default=list)
    note: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class CustomObservableType(Base):
    """A type someone named while tagging, for values the built-in taxonomy has no type for.
    Shared across the organization so every team and Intel use one vocabulary. Its key is
    `x_` plus the slugged name; it has one subtype, `custom`, and no classifier patterns."""

    __tablename__ = "custom_observable_types"
    __table_args__ = (UniqueConstraint("org_id", "key"),)
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("otype"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    key: Mapped[str] = mapped_column(String(20))
    label: Mapped[str] = mapped_column(String(60))
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
