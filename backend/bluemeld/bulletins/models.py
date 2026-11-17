"""bulletins: releases from the Intel cell to workspaces."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import Boolean, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, new_id, utcnow


class BulletinStatus(StrEnum):
    """A bulletin's lifecycle: a scheduled bulletin publishes itself at its time."""

    DRAFT = "draft"
    SCHEDULED = "scheduled"
    PUBLISHED = "published"


class Bulletin(Base):
    """A release from the Intel cell: what to look for, the techniques and indicators it names, and
    the workspaces it goes to (all of them, or `workspace_ids`)."""

    __tablename__ = "bulletins"
    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("bul"))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(300))
    body: Mapped[str] = mapped_column(Text, default="")
    what_to_look_for: Mapped[str] = mapped_column(Text, default="")
    technique_ids: Mapped[list[str]] = mapped_column(JSONType, default=list)
    released_indicators_json: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONType, default=list
    )  # [{kind, value, note}]
    target_class: Mapped[str] = mapped_column(String(200), default="")
    tlp: Mapped[str] = mapped_column(String(20), default="GREEN")
    status: Mapped[str] = mapped_column(String(20), default="draft", index=True)  # draft | scheduled | published
    all_workspaces: Mapped[bool] = mapped_column(Boolean, default=True)
    workspace_ids: Mapped[list[str]] = mapped_column(JSONType, default=list)  # when not all_workspaces
    name_source: Mapped[bool] = mapped_column(Boolean, default=False)
    source_note: Mapped[str] = mapped_column(Text, default="")  # shown only when name_source
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_by_kind: Mapped[str] = mapped_column(String(10), default="user")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    published_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    scheduled_for: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class BulletinWorkspace(Base):
    """A workspace a bulletin was delivered to, and when."""

    __tablename__ = "bulletin_workspaces"
    bulletin_id: Mapped[str] = mapped_column(ForeignKey("bulletins.id", ondelete="CASCADE"), primary_key=True)
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True)
    delivered_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class BulletinSource(Base):
    """Intel only: which TTP reports a bulletin was composed from."""

    __tablename__ = "bulletin_sources"
    bulletin_id: Mapped[str] = mapped_column(ForeignKey("bulletins.id", ondelete="CASCADE"), primary_key=True)
    ttp_report_id: Mapped[str] = mapped_column(ForeignKey("ttp_reports.id", ondelete="CASCADE"), primary_key=True)
