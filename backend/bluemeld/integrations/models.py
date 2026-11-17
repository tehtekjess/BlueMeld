"""integrations: outbox (event feed), webhooks and deliveries, background jobs."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any, Final

from sqlalchemy import Boolean, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, new_id, utcnow


class WebhookKind(StrEnum):
    """The body format a webhook receives: BlueMeld's JSON, or a chat message for Slack or Teams."""

    GENERIC = "generic"
    SLACK = "slack"
    TEAMS = "teams"


class DeliveryStatus(StrEnum):
    """A webhook delivery's outcome so far."""

    PENDING = "pending"
    DELIVERED = "delivered"
    FAILED = "failed"


class JobStatus(StrEnum):
    """A background job's lifecycle."""

    QUEUED = "queued"
    RUNNING = "running"
    DONE = "done"
    FAILED = "failed"


WEBHOOK_EVENTS: Final = (
    "investigation.created",
    "investigation.closed",
    "investigation.reopened",
    "investigation.merged",
    "ttp_report.created",
    "ttp_report.submitted",
    "ttp_report.returned",
    "ttp_report.stage_changed",
    "ttp_report.withdrawn",
    "ttp_report.reattributed",
    "version.created",
    "version.accepted",
    "version.returned",
    "version.recalled",
    "bulletin.published",
    "actor_brief.published",
    "cop.released",
    "action_request.raised",
    "action_request.endorsed",
    "action_request.approved",
    "action_request.executed",
    "action_request.returned",
    "action_request.declined",
    "action_request.denied",
    "assistance_request.opened",
)


class Outbox(Base):
    """A domain event, written in the transaction that made the change (the transactional outbox)."""

    __tablename__ = "outbox"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    org_id: Mapped[str] = mapped_column(String(40), index=True)
    workspace_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    event_type: Mapped[str] = mapped_column(String(60), index=True)
    urgent: Mapped[bool] = mapped_column(Boolean, default=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    dispatched: Mapped[bool] = mapped_column(Boolean, default=False, index=True)


class Webhook(Base):
    """An organization's subscriber: a URL, its signing secret, and which events it wants."""

    __tablename__ = "webhooks"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("whk"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    url: Mapped[str] = mapped_column(String(1000))
    secret: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(20), default="generic")  # generic | slack | teams
    event_types: Mapped[list[str]] = mapped_column(JSONType, default=list)  # empty = all
    urgent_only: Mapped[bool] = mapped_column(Boolean, default=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class WebhookDelivery(Base):
    """One outbox event's delivery to one webhook, retried with backoff until it lands or gives up."""

    __tablename__ = "webhook_deliveries"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    webhook_id: Mapped[str] = mapped_column(ForeignKey("webhooks.id", ondelete="CASCADE"), index=True)
    outbox_id: Mapped[int] = mapped_column(Integer, index=True)
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)  # pending | delivered | failed
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    next_attempt_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    response_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    delivered_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class Job(Base):
    """A background job for the worker: its kind, JSON payload, attempts and outcome."""

    __tablename__ = "jobs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    kind: Mapped[str] = mapped_column(String(40), index=True)
    # the organization the job works for: the worker leaves an archived one's jobs queued (SPEC 2.20);
    # empty for a job of no organization, and for jobs queued before 0018
    org_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict)
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)  # queued | running | done | failed
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    run_after: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
