"""Bulletins as the API shows them: the released bulletin every reader sees, and the Intel cell's
view with its drafting fields, sources, deliveries, and acknowledgements."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.models import Acknowledgement, AckTarget
from ..serialize import iso, names_for
from ..ttp.assemble import ttp_refs
from ..ttp.models import TTPReport
from .models import Bulletin, BulletinSource, BulletinWorkspace


def _intel_fields(b: Bulletin, names: Mapping[str, str]) -> dict[str, Any]:
    return {
        "all_workspaces": b.all_workspaces,
        "workspace_ids": b.workspace_ids or [],
        "name_source": b.name_source,
        "source_note": b.source_note,
        "created_by_kind": b.created_by_kind,
        "created_by_name": names.get(b.created_by or ""),
        "published_by_name": names.get(b.published_by or ""),
        "created_at": iso(b.created_at),
    }


def _released_fields(b: Bulletin) -> dict[str, Any]:
    return {
        "id": b.id,
        "title": b.title,
        "body": b.body,
        "what_to_look_for": b.what_to_look_for,
        "technique_ids": b.technique_ids or [],
        "indicators": b.released_indicators_json or [],
        "target_class": b.target_class,
        "tlp": b.tlp,
        "status": b.status,
        "published_at": iso(b.published_at),
        "scheduled_for": iso(b.scheduled_for),
        "source_note": b.source_note if b.name_source else None,
    }


def ser_bulletin(
    b: Bulletin,
    *,
    intel: bool,
    names: Mapping[str, str] | None = None,
    extra: Mapping[str, object] | None = None,
) -> dict[str, Any]:
    """A bulletin; the Intel view adds drafting fields, and callers add route-specific `extra` keys.
    Outside the Intel view the source note shows only when the bulletin names its source."""
    d = _released_fields(b)
    if intel:
        d.update(_intel_fields(b, names or {}))
    if extra:
        d.update(extra)
    return d


def _source_reports(db: Session, b: Bulletin) -> list[TTPReport]:
    """The TTP reports a bulletin was composed from, oldest first."""
    sources = db.scalars(select(BulletinSource).where(BulletinSource.bulletin_id == b.id)).all()
    if not sources:
        return []
    ids = [s.ttp_report_id for s in sources]
    return list(db.scalars(select(TTPReport).where(TTPReport.id.in_(ids)).order_by(TTPReport.created_at, TTPReport.id)))


def intel_detail(db: Session, b: Bulletin) -> dict[str, Any]:
    """The Intel view of one bulletin: the TTP reports it was composed from, the workspaces it was
    delivered to, and who in Management acknowledged it."""
    delivered = db.scalars(
        select(BulletinWorkspace)
        .where(BulletinWorkspace.bulletin_id == b.id)
        .order_by(BulletinWorkspace.delivered_at, BulletinWorkspace.workspace_id)
    ).all()
    acks = db.scalars(
        select(Acknowledgement)
        .where(Acknowledgement.target_type == AckTarget.BULLETIN, Acknowledgement.target_id == b.id)
        .order_by(Acknowledgement.created_at, Acknowledgement.id)
    ).all()
    names = names_for(db, [b.created_by, b.published_by] + [a.user_id for a in acks])
    return ser_bulletin(
        b,
        intel=True,
        names=names,
        extra={
            "sources": ttp_refs(db, _source_reports(db, b)),
            "delivered_to": [{"workspace_id": d.workspace_id, "delivered_at": iso(d.delivered_at)} for d in delivered],
            "acknowledged_by": [{"name": names.get(a.user_id), "at": iso(a.created_at)} for a in acks],
        },
    )
