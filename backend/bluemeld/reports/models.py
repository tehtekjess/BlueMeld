"""reports: pipeline stages, reviews, immutable versions and their references, review gaps.

The unit of review is a TTP report (`ttp/models.py`). A version freezes one TTP report's
snapshot; `version_refs` records the investigations, evidence, and systems it relies on, which
are exactly what Management may open from it.
"""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any, Final

from sqlalchemy import Boolean, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, new_id, utcnow


class StageKind(StrEnum):
    """Whether a pipeline stage is worked inside BlueMeld or by an external service client."""

    INTERNAL = "internal"
    EXTERNAL = "external"


class ReviewDecision(StrEnum):
    """What a stage decided about a TTP report."""

    RETURN = "return"
    HOLD = "hold"
    FORWARD = "forward"
    ACCEPT = "accept"
    RECALL = "recall"


class GapSource(StrEnum):
    """Where a stored review gap came from: the technique's template (blocking items), its
    recommendations (the rubric), or the Intel lead's version check."""

    TEMPLATE = "template"
    RUBRIC = "rubric"
    VERSION = "version"


class VersionState(StrEnum):
    """A version's lifecycle: pending with Management, then accepted, returned, recalled or superseded."""

    PENDING = "pending"
    ACCEPTED = "accepted"
    RETURNED = "returned"
    RECALLED = "recalled"
    SUPERSEDED = "superseded"


class RefType(StrEnum):
    """What a version reference points at; each is something Management may open from the version."""

    INVESTIGATION = "investigation"
    EVIDENCE = "evidence"
    SYSTEM = "system"
    OBSERVABLE = "observable"
    EVENT = "event"


VERSION_STATES: Final = tuple(VersionState)


class PipelineStage(Base):
    """One stage of the organization's review pipeline, in `position` order.

    The built-in stages are the Intel cell and Management (internal, owned by a role); an admin
    may add external stages that a service client works through the API. A stage the admin removes
    is `retired`: out of the pipeline, but kept for the reviews it held.
    """

    __tablename__ = "pipeline_stages"
    __table_args__ = (UniqueConstraint("org_id", "key"),)
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("stg"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    key: Mapped[str] = mapped_column(String(40))  # intel | management | judging | legal ...
    label: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(10), default="internal")  # internal | external
    owner_role: Mapped[str | None] = mapped_column(String(20), nullable=True)  # intel | management
    service_client_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    may_approve_actions: Mapped[bool] = mapped_column(Boolean, default=False)
    retired: Mapped[bool] = mapped_column(Boolean, default=False)


class Review(Base):
    """One pass of a TTP report through one stage."""

    __tablename__ = "reviews"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("rev"))
    ttp_report_id: Mapped[str] = mapped_column(ForeignKey("ttp_reports.id", ondelete="CASCADE"), index=True)
    stage_id: Mapped[str] = mapped_column(ForeignKey("pipeline_stages.id", ondelete="CASCADE"))
    version_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    entered_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    decided_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    decision: Mapped[str | None] = mapped_column(String(20), nullable=True)  # return | hold | forward | accept | recall
    decided_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    feedback: Mapped[str | None] = mapped_column(Text, nullable=True)
    questions: Mapped[list[str]] = mapped_column(JSONType, default=list)
    held: Mapped[bool] = mapped_column(Boolean, default=False)
    claimed_by: Mapped[str | None] = mapped_column(String(40), nullable=True)


class Version(Base):
    """An immutable snapshot of a TTP report as one stage forwarded or accepted it.

    `snapshot_json` and `keyframes_json` never change after creation; only the lifecycle fields
    (state, acceptance, return, recall) do.
    """

    __tablename__ = "versions"
    __table_args__ = (UniqueConstraint("ttp_report_id", "number"),)
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("ver"))
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    workspace_id: Mapped[str] = mapped_column(String(40), index=True)
    ttp_report_id: Mapped[str] = mapped_column(ForeignKey("ttp_reports.id", ondelete="CASCADE"), index=True)
    investigation_id: Mapped[str] = mapped_column(String(40), index=True)  # origin at the time
    threat_actor_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    attack_id: Mapped[str | None] = mapped_column(String(20), nullable=True)
    number: Mapped[int] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    snapshot_json: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)
    management_text: Mapped[str] = mapped_column(Text, default="")
    tlp: Mapped[str] = mapped_column(String(20), default="AMBER")
    change_note: Mapped[str] = mapped_column(Text, default="")
    title: Mapped[str] = mapped_column(String(300), default="")
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    accepted_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    accepted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    returned_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    returned_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    return_feedback: Mapped[str | None] = mapped_column(Text, nullable=True)
    return_questions: Mapped[list[str]] = mapped_column(JSONType, default=list)
    recalled_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    recall_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    keyframes_json: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)


class VersionRef(Base):
    """Written once when a version is created; these are Management's access grants."""

    __tablename__ = "version_refs"
    version_id: Mapped[str] = mapped_column(ForeignKey("versions.id", ondelete="CASCADE"), primary_key=True)
    ref_type: Mapped[str] = mapped_column(
        String(20), primary_key=True
    )  # investigation | evidence | system | observable | event
    ref_id: Mapped[str] = mapped_column(String(40), primary_key=True, index=True)


class ReviewGap(Base):
    """A stored item a TTP report still lacks, kept so that the team or the Intel lead can waive it."""

    __tablename__ = "review_gaps"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("gap"))
    ttp_report_id: Mapped[str] = mapped_column(ForeignKey("ttp_reports.id", ondelete="CASCADE"), index=True)
    source: Mapped[str] = mapped_column(String(10))  # ttp.constants.GapSource
    code: Mapped[str] = mapped_column(String(80))
    text: Mapped[str] = mapped_column(Text)
    blocking: Mapped[bool] = mapped_column(Boolean, default=False)
    target_type: Mapped[str | None] = mapped_column(String(20), nullable=True)
    target_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    waived: Mapped[bool] = mapped_column(Boolean, default=False)
    waiver_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    waived_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    open: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
