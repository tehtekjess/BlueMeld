"""actions: the action catalog, action requests (the fast lane), and Gold assistance requests."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any, Final

from sqlalchemy import Boolean, ColumnElement, ForeignKey, String, Text, UniqueConstraint, and_, or_
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, new_id, utcnow


class ActionStatus(StrEnum):
    """An action request's lifecycle: raised by the team, endorsed by a lead, decided by an approver."""

    RAISED = "raised"
    ENDORSED = "endorsed"
    RETURNED = "returned"
    DECLINED = "declined"
    APPROVED = "approved"
    DENIED = "denied"
    EXECUTED = "executed"
    FAILED = "failed"


class Urgency(StrEnum):
    """How fast an action request needs a decision."""

    ROUTINE = "routine"
    URGENT = "urgent"


class AssistanceStatus(StrEnum):
    """A Gold assistance request's lifecycle."""

    OPEN = "open"
    ANSWERED = "answered"
    RESOLVED = "resolved"


ACTION_STATUSES: Final = tuple(ActionStatus)
OPEN_ACTION_STATUSES: Final = (ActionStatus.RAISED, ActionStatus.ENDORSED, ActionStatus.APPROVED)
URGENCIES: Final = tuple(Urgency)
# What an executor group sees of the requests routed to it: approved tasks and their outcomes.
TASK_STATUSES: Final = (ActionStatus.APPROVED, ActionStatus.EXECUTED, ActionStatus.FAILED)
# The requests in Management's queues: those the Intel cell endorsed to it, and what came of them.
# Management sees the evidence these cite (raised, returned and declined ones are still the Intel cell's).
MANAGEMENT_STATUSES: Final = (ActionStatus.ENDORSED, ActionStatus.DENIED, *TASK_STATUSES)


class ActionType(Base):
    """An entry in the organization's action catalog: what can be done, on which platform, by which
    executor group, to which kind of target. Disabled, never deleted, once requests use it."""

    __tablename__ = "action_types"
    __table_args__ = (UniqueConstraint("org_id", "key"),)
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("act"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    key: Mapped[str] = mapped_column(String(60))
    label: Mapped[str] = mapped_column(String(200))
    platform: Mapped[str] = mapped_column(String(120), default="")
    executor_group: Mapped[str] = mapped_column(String(60), default="gold")
    target_kind: Mapped[str] = mapped_column(String(20), default="")  # ip | domain | user | host | subnet
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    # an approval must name the customer's authority (SPEC 3.9)
    needs_customer_approval: Mapped[bool] = mapped_column(Boolean, default=False)
    # carrying it out cuts its target off the network: the system, or the systems known in the range
    contains_target: Mapped[bool] = mapped_column(Boolean, default=False)


class ActionRequest(Base):
    """A request to act on a target (block an address, isolate a host) raised from an
    investigation, with its decisions and outcome; `history` keeps every step."""

    __tablename__ = "action_requests"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("ar"))
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    workspace_id: Mapped[str] = mapped_column(String(40), index=True)
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    remediation_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    action_type_id: Mapped[str] = mapped_column(String(40))
    target: Mapped[str] = mapped_column(String(500))  # display text; the structured target is below
    target_system_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    target_observable_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    ttp_report_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    scope: Mapped[str] = mapped_column(Text, default="")
    approved_scope: Mapped[str | None] = mapped_column(Text, nullable=True)
    justification: Mapped[str] = mapped_column(Text, default="")
    evidence_ids: Mapped[list[str]] = mapped_column(JSONType, default=list)
    urgency: Mapped[str] = mapped_column(String(10), default="routine")
    status: Mapped[str] = mapped_column(String(20), default="raised", index=True)
    executor_group: Mapped[str] = mapped_column(String(60), default="gold")
    raised_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    raised_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    endorsed_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    endorsed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    intel_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    decided_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    decision_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    executed_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    executed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    outcome: Mapped[str | None] = mapped_column(Text, nullable=True)
    containment_event_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    history: Mapped[list[dict[str, Any]]] = mapped_column(JSONType, default=list)  # [{at, by, by_name, action, note}]
    # whose authority the approval rests on: {kind, by, via, ref, at} (`authority.Authority`, SPEC 2.9)
    authority: Mapped[dict[str, Any] | None] = mapped_column(JSONType, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class AssistanceRequest(Base):
    """A team's question to the Gold cell about a platform, asked on a card and answered there."""

    __tablename__ = "assistance_requests"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("asr"))
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    workspace_id: Mapped[str] = mapped_column(String(40), index=True)
    investigation_id: Mapped[str] = mapped_column(ForeignKey("investigations.id", ondelete="CASCADE"), index=True)
    card_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    platform: Mapped[str] = mapped_column(String(120), default="")
    question: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)  # open | answered | resolved
    requested_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    resolved_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    resolved_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


def cited_for_management() -> ColumnElement[bool]:
    """The requests whose evidence Management reads: those in its queues (`MANAGEMENT_STATUSES`),
    and an urgent one still waiting for the Intel cell, which Management sees as soon as it is raised."""
    waiting = and_(ActionRequest.status == ActionStatus.RAISED, ActionRequest.urgency == Urgency.URGENT)
    return or_(ActionRequest.status.in_(MANAGEMENT_STATUSES), waiting)
