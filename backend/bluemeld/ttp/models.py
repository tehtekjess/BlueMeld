"""TTP reports (one characterized occurrence of an ATT&CK technique: the unit of review),
their links to systems, observables, evidence, and events; per-technique templates; the threat
actor catalog and its briefs."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any, Final

from sqlalchemy import Boolean, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..boards.models import Confidence
from ..db import Base, JSONType, UTCDateTime, new_id, utcnow


class TTPStatus(StrEnum):
    """A TTP report's lifecycle, from the team's draft through review to Management's decision."""

    DRAFT = "draft"
    SUBMITTED = "submitted"
    INTEL_REVIEW = "intel_review"
    EXTERNAL_REVIEW = "external_review"
    WITH_MANAGEMENT = "with_management"
    RETURNED = "returned"
    ACCEPTED = "accepted"
    WITHDRAWN = "withdrawn"


class SystemRole(StrEnum):
    """The part a system plays in a TTP report."""

    SOURCE = "source"
    TARGET = "target"
    AFFECTED = "affected"


class Attribution(StrEnum):
    """How sure the attribution of a TTP report to a threat actor is."""

    UNKNOWN = "unknown"
    SUSPECTED = "suspected"
    LIKELY = "likely"
    CONFIRMED = "confirmed"


class ActorKind(StrEnum):
    """What a threat actor record is: a named group, an unnamed cluster, or the placeholder for "unknown"."""

    NAMED = "named"
    CLUSTER = "cluster"
    UNKNOWN = "unknown"


class Curation(StrEnum):
    """Whether the Intel cell has curated a threat actor, or a team proposed it."""

    PROPOSED = "proposed"
    CURATED = "curated"


TTP_STATUSES: Final = tuple(TTPStatus)
EDITABLE: Final = (TTPStatus.DRAFT, TTPStatus.RETURNED)
UNDER_REVIEW: Final = (
    TTPStatus.SUBMITTED,
    TTPStatus.INTEL_REVIEW,
    TTPStatus.EXTERNAL_REVIEW,
    TTPStatus.WITH_MANAGEMENT,
)
SYSTEM_ROLES: Final = tuple(SystemRole)
CONFIDENCE: Final = tuple(Confidence)
ATTRIBUTION: Final = tuple(Attribution)
ACTOR_KINDS: Final = tuple(ActorKind)


class ThreatActor(Base):
    """Org catalog, curated by the Intel cell. Teams may propose actors (visible to their
    workspace and Intel). "Known or suspected" is a TTP report's attribution, not the actor's."""

    __tablename__ = "threat_actors"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("ta"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    aliases: Mapped[list[str]] = mapped_column(JSONType, default=list)
    kind: Mapped[str] = mapped_column(String(10), default="cluster")  # named | cluster | unknown
    curation: Mapped[str] = mapped_column(String(10), default="curated")  # proposed | curated
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    proposed_workspace_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    description: Mapped[str] = mapped_column(Text, default="")
    attack_group_id: Mapped[str | None] = mapped_column(String(20), nullable=True)  # G0016
    merged_into_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class ActorBrief(Base):
    """The live Intel narrative for an actor; published versions are immutable."""

    __tablename__ = "actor_briefs"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("brf"))
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    threat_actor_id: Mapped[str] = mapped_column(ForeignKey("threat_actors.id", ondelete="CASCADE"), unique=True)
    brief_text: Mapped[str] = mapped_column(Text, default="")
    brief_tlp: Mapped[str] = mapped_column(String(20), default="AMBER")
    updated_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class ActorBriefVersion(Base):
    """A published actor brief: immutable, with the TTP report versions it covers, their summary,
    and the actor replay frozen at publication."""

    __tablename__ = "actor_brief_versions"
    __table_args__ = (UniqueConstraint("threat_actor_id", "number"),)
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("abv"))
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    threat_actor_id: Mapped[str] = mapped_column(ForeignKey("threat_actors.id", ondelete="CASCADE"), index=True)
    number: Mapped[int] = mapped_column(Integer)
    brief_text: Mapped[str] = mapped_column(Text, default="")
    tlp: Mapped[str] = mapped_column(String(20), default="AMBER")
    change_note: Mapped[str] = mapped_column(Text, default="")
    version_ids: Mapped[list[str]] = mapped_column(JSONType, default=list)  # TTP report versions it covers
    summary_json: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)  # techniques, systems, first/last seen
    keyframes_json: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)  # frozen actor replay
    # the Intel lead shared it with the teams too, who read its text and techniques (SPEC 2.12)
    shared_with_teams: Mapped[bool] = mapped_column(Boolean, default=False)
    published_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    published_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class TTPReport(Base):
    """One characterized occurrence of an ATT&CK technique, written by a team from an
    investigation, reviewed by the Intel cell, and decided on by Management as versions."""

    __tablename__ = "ttp_reports"
    __table_args__ = (UniqueConstraint("workspace_id", "number"),)
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("ttp"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    investigation_id: Mapped[str] = mapped_column(
        ForeignKey("investigations.id", ondelete="CASCADE"), index=True
    )  # origin
    number: Mapped[int] = mapped_column(Integer)
    attack_id: Mapped[str | None] = mapped_column(String(20), nullable=True, index=True)
    tactic: Mapped[str | None] = mapped_column(String(60), nullable=True)
    title: Mapped[str] = mapped_column(String(300), default="")
    behavior: Mapped[str] = mapped_column(Text, default="")
    management_text: Mapped[str] = mapped_column(Text, default="")
    first_seen: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    last_seen: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    precision: Mapped[str] = mapped_column(String(10), default="second")
    confidence: Mapped[str | None] = mapped_column(String(10), nullable=True)
    threat_actor_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    attribution_confidence: Mapped[str] = mapped_column(String(12), default="unknown")
    attribution_rationale: Mapped[str] = mapped_column(Text, default="")
    attribution_by_role: Mapped[str] = mapped_column(String(10), default="team")  # team | intel
    intel_assessment: Mapped[str] = mapped_column(Text, default="")
    template_values: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)  # scalar template fields
    status: Mapped[str] = mapped_column(String(20), default="draft", index=True)
    current_stage_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    held: Mapped[bool] = mapped_column(Boolean, default=False)
    returned_feedback: Mapped[dict[str, Any] | None] = mapped_column(JSONType, nullable=True)
    tlp: Mapped[str | None] = mapped_column(String(20), nullable=True)
    current_version_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    version_draft: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)  # Intel lead's {tlp, change_note}
    withdrawn_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    submitted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    accepted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class TTPReportSystem(Base):
    """A system a TTP report names, in a role (`SystemRole`)."""

    __tablename__ = "ttp_report_systems"
    ttp_report_id: Mapped[str] = mapped_column(ForeignKey("ttp_reports.id", ondelete="CASCADE"), primary_key=True)
    system_id: Mapped[str] = mapped_column(String(40), primary_key=True)
    role: Mapped[str] = mapped_column(String(10), primary_key=True)  # source | target | affected


class TTPReportObservable(Base):
    """`field_key` names the template field it fills ("" = general support)."""

    __tablename__ = "ttp_report_observables"
    ttp_report_id: Mapped[str] = mapped_column(ForeignKey("ttp_reports.id", ondelete="CASCADE"), primary_key=True)
    observable_id: Mapped[str] = mapped_column(ForeignKey("observables.id", ondelete="CASCADE"), primary_key=True)
    field_key: Mapped[str] = mapped_column(String(60), primary_key=True, default="")


class TTPReportEvidence(Base):
    """An evidence item a TTP report rests on."""

    __tablename__ = "ttp_report_evidence"
    ttp_report_id: Mapped[str] = mapped_column(ForeignKey("ttp_reports.id", ondelete="CASCADE"), primary_key=True)
    evidence_id: Mapped[str] = mapped_column(ForeignKey("evidence.id", ondelete="CASCADE"), primary_key=True)


class TTPReportEvent(Base):
    """A timeline event a TTP report cites."""

    __tablename__ = "ttp_report_events"
    ttp_report_id: Mapped[str] = mapped_column(ForeignKey("ttp_reports.id", ondelete="CASCADE"), primary_key=True)
    event_id: Mapped[str] = mapped_column(ForeignKey("events.id", ondelete="CASCADE"), primary_key=True)


class TTPTemplate(Base):
    """Per-technique reporting defaults. `attack_id` null is the base template every technique
    inherits; a sub-technique inherits its parent's fields, overriding by key."""

    __tablename__ = "ttp_templates"
    __table_args__ = (UniqueConstraint("org_id", "attack_id"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    attack_id: Mapped[str | None] = mapped_column(String(20), nullable=True)
    fields: Mapped[list[dict[str, Any]]] = mapped_column(JSONType, default=list)
    updated_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
