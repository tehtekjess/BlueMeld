"""Response shapes shared across modules.

The small, fixed shapes (workspace, chip, evidence, card) are TypedDicts. An investigation and a
version are `dict[str, Any]`: callers extend them with route-specific keys, and a version carries
its snapshot blob.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from datetime import datetime
from typing import Any, Final, overload

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and FastAPI turns a route's
# return annotation into its response model, so these shapes must come from typing_extensions.
from typing_extensions import NotRequired, TypedDict

from .boards.models import AuthorRole, Card, Evidence, Investigation
from .core.models import User, Workspace
from .db import as_utc
from .observables.models import InvestigationObservable, Observable, ObservableMention
from .reports.models import PipelineStage, Version


class WorkspaceOut(TypedDict):
    """A workspace as lists and headers show it."""

    id: str
    name: str
    slug: str
    code: str
    coach_mode: str | None


class OkOut(TypedDict):
    """The change was made."""

    ok: bool


class Chip(TypedDict):
    """An observable span on a card, with its board and IOC state."""

    type: str
    subtype: str | None
    value: str
    start: int
    end: int
    source: str
    confirmed: bool
    observable_id: str | None
    ioc: str | None


class EvidenceOut(TypedDict):
    """An evidence item's metadata (never its contents)."""

    id: str
    investigation_id: str
    kind: str
    evidence_type: str
    filename: str | None
    mime: str
    size: int
    sha256: str
    caption: str
    uploaded_by: str | None
    uploaded_by_name: str | None
    created_at: str
    tombstoned: bool
    tombstoned_at: str | None
    tombstone_reason: str | None
    management_visible: bool
    card_id: str | None
    has_text: bool


class CardOut(TypedDict):
    """A board card with its chips, attached evidence, lock state, and how many earlier texts its
    edit history keeps (`revision_count`: 0 for a card never edited)."""

    id: str
    investigation_id: str
    kind: str
    author_id: str | None
    author_name: str | None
    author_role: str
    body: str
    evidence: EvidenceOut | None
    event_id: str | None
    ttp_report_id: str | None
    reply_to_id: str | None
    pinned: bool
    tags: list[str]
    meta: dict[str, Any]
    chips: list[Chip]
    created_at: str
    updated_at: str
    locked_by: str | None
    locked_by_name: str | None
    revision_count: int
    # True, with an empty body, for a card that is text evidence the reader may not read (SPEC 1.3
    # note 3, 3.12). Management's live view always sends it; the board's card list only when true.
    text_withheld: NotRequired[bool]


@overload
def iso(dt: datetime) -> str: ...


@overload
def iso(dt: datetime | None) -> str | None: ...


def iso(dt: datetime | None) -> str | None:
    """ISO 8601 in UTC with a `Z` suffix, or None: the one way the API writes a time.

    A time in another zone is converted to UTC, and a naive one is taken to be UTC already
    (`db.as_utc`). Readers still accept the `+00:00` form that older rows hold.
    """
    return None if dt is None else as_utc(dt).isoformat().replace("+00:00", "Z")


def names_for(db: Session, ids: Iterable[str | None]) -> dict[str, str]:
    """Display names of the users among `ids`, by id (one query; blanks are skipped)."""
    wanted = {i for i in ids if i}
    if not wanted:
        return {}
    return {u.id: u.display_name for u in db.scalars(select(User).where(User.id.in_(wanted))).all()}


def ser_workspace(ws: Workspace) -> WorkspaceOut:
    """A workspace's response shape."""
    return {"id": ws.id, "name": ws.name, "slug": ws.slug, "code": ws.code, "coach_mode": ws.coach_mode}


def stage_map(db: Session, org_id: str) -> dict[str, PipelineStage]:
    """The organization's pipeline stages by id."""
    return {s.id: s for s in db.scalars(select(PipelineStage).where(PipelineStage.org_id == org_id)).all()}


def version_numbers(db: Session, ids: Iterable[str | None]) -> dict[str, int]:
    """Version numbers of the versions among `ids`, by id (one query; blanks are skipped)."""
    wanted = {i for i in ids if i}
    if not wanted:
        return {}
    return {v.id: v.number for v in db.scalars(select(Version).where(Version.id.in_(wanted))).all()}


INVESTIGATION_LABELS = {"draft": "Draft", "open": "Open", "closed": "Closed", "merged": "Merged"}
# Card authors that are not people, and the name a card shows for each.
AUTOMATED_AUTHORS: Final = {AuthorRole.COACH: "Coach", AuthorRole.SYSTEM: "BlueMeld"}


def ser_investigation(inv: Investigation, *_args: object, **_kw: object) -> dict[str, Any]:
    """An investigation is never in the pipeline; its TTP reports are."""
    return {
        "id": inv.id,
        "number": inv.number,
        "workspace_id": inv.workspace_id,
        "title": inv.title,
        "summary": inv.summary,
        "management_summary": inv.management_summary,
        "assessment": inv.assessment,
        "assessment_confidence": inv.assessment_confidence,
        "origin": inv.origin,
        "origin_detail": inv.origin_detail,
        "bulletin_id": inv.bulletin_id,
        "status": {
            "code": inv.status,
            "label": INVESTIGATION_LABELS.get(inv.status, inv.status.capitalize()),
            "stage": None,
        },
        "raw_status": inv.status,
        "opened_by": inv.opened_by,
        "opened_at": iso(inv.opened_at),
        "last_activity_at": iso(inv.last_activity_at),
        "closed_at": iso(inv.closed_at),
        "merged_into_id": inv.merged_into_id,
        "legal_hold": inv.legal_hold,
    }


def confirmed_observables(db: Session, inv_id: str) -> dict[tuple[str, str], Observable]:
    """The observables confirmed on a board, by (type, value)."""
    links = (
        select(InvestigationObservable, Observable)
        .join(Observable, Observable.id == InvestigationObservable.observable_id)
        .where(InvestigationObservable.investigation_id == inv_id)
    )
    return {(o.type, o.value): o for _, o in db.execute(links).all()}


def chips_for_cards(db: Session, inv_id: str, card_ids: list[str]) -> dict[str, list[Chip]]:
    """Every observable span on these cards, with whether it is confirmed on the board and its
    IOC state (a chip is the same whether the extractor or the tag menu made it)."""
    if not card_ids:
        return {}
    confirmed = confirmed_observables(db, inv_id)
    out: dict[str, list[Chip]] = {}
    for m in db.scalars(
        select(ObservableMention)
        .where(ObservableMention.card_id.in_(card_ids))
        .order_by(ObservableMention.start, ObservableMention.end, ObservableMention.id)
    ).all():
        o = confirmed.get((m.type, m.value))
        out.setdefault(m.card_id, []).append(
            {
                "value": m.value,
                "type": m.type,
                "subtype": (o.subtype if o else None) or m.subtype,
                "start": m.start,
                "end": m.end,
                "source": m.source,
                "confirmed": o is not None,
                "observable_id": o.id if o else None,
                "ioc": o.ioc if o else None,
            }
        )
    return out


def ser_evidence(ev: Evidence, names: Mapping[str, str] | None = None) -> EvidenceOut:
    """An evidence item's metadata; `names` supplies the uploader's display name."""
    return {
        "id": ev.id,
        "investigation_id": ev.investigation_id,
        "kind": ev.kind,
        "evidence_type": ev.evidence_type,
        "filename": ev.filename,
        "mime": ev.mime,
        "size": ev.size,
        "sha256": ev.sha256,
        "caption": ev.caption,
        "uploaded_by": ev.uploaded_by,
        "uploaded_by_name": (names or {}).get(ev.uploaded_by or ""),
        "created_at": iso(ev.created_at),
        "tombstoned": ev.tombstoned_at is not None,
        "tombstoned_at": iso(ev.tombstoned_at),
        "tombstone_reason": ev.tombstone_reason,
        "management_visible": ev.management_visible,
        "card_id": ev.card_id,
        "has_text": bool(ev.raw_text),  # readable text the board can suggest events from
    }


def _author_name(card: Card, names: Mapping[str, str]) -> str | None:
    if card.author_role in AUTOMATED_AUTHORS:
        return AUTOMATED_AUTHORS[AuthorRole(card.author_role)]
    return names.get(card.author_id or "")


def _is_locked(card: Card, now: datetime | None) -> bool:
    return bool(card.locked_by and card.locked_until and now and card.locked_until > now)


def ser_card(
    card: Card,
    chips: list[Chip],
    names: Mapping[str, str],
    evidence: Evidence | None = None,
    *,
    now: datetime | None = None,
) -> CardOut:
    """A card's response shape. The lock shows only while it lasts at `now` (no `now`: unlocked)."""
    locked = _is_locked(card, now)
    return {
        "id": card.id,
        "investigation_id": card.investigation_id,
        "kind": card.kind,
        "author_id": card.author_id,
        "author_name": _author_name(card, names),
        "author_role": card.author_role,
        "body": card.body,
        "evidence": ser_evidence(evidence) if evidence else None,
        "event_id": card.event_id,
        "ttp_report_id": card.ttp_report_id,
        "reply_to_id": card.reply_to_id,
        "pinned": card.pinned,
        "tags": card.tags or [],
        "meta": card.meta or {},
        "chips": chips,
        "created_at": iso(card.created_at),
        "updated_at": iso(card.updated_at),
        "locked_by": card.locked_by if locked else None,
        "locked_by_name": names.get(card.locked_by or "") if locked else None,
        "revision_count": card.revision_count,
    }


def ser_version(ver: Version, names: Mapping[str, str] | None = None, full: bool = False) -> dict[str, Any]:
    """A version's response shape, read mostly from its snapshot; `full` adds the snapshot itself."""
    snap = ver.snapshot_json or {}
    names = names or {}
    d: dict[str, Any] = {
        "id": ver.id,
        "ttp_report_id": ver.ttp_report_id,
        "investigation_id": ver.investigation_id,
        "workspace_id": ver.workspace_id,
        "threat_actor_id": ver.threat_actor_id,
        "threat_actor": snap.get("threat_actor"),
        "attack_id": ver.attack_id,
        "technique": snap.get("technique"),
        "key": snap.get("key"),
        "number": ver.number,
        "state": ver.state,
        "title": ver.title,
        "tlp": ver.tlp,
        "change_note": ver.change_note,
        "management_text": ver.management_text,
        "first_seen": snap.get("first_seen"),
        "last_seen": snap.get("last_seen"),
        "attribution_confidence": snap.get("attribution_confidence"),
        "created_by": ver.created_by,
        "created_by_name": names.get(ver.created_by or ""),
        "created_at": iso(ver.created_at),
        "accepted_by": ver.accepted_by,
        "accepted_by_name": names.get(ver.accepted_by or ""),
        "reattributed_from": snap.get("reattributed_from"),
        "accepted_at": iso(ver.accepted_at),
        "returned_at": iso(ver.returned_at),
        "return_feedback": ver.return_feedback,
        "return_questions": ver.return_questions or [],
        "recalled_at": iso(ver.recalled_at),
        "recall_reason": ver.recall_reason,
        "counts": snap.get("counts", {}),
        "event_count": len(snap.get("events", [])),
        "systems": [
            {"system_id": x["system_id"], "label": x["label"], "role": x["role"], "band": x["band"]}
            for x in snap.get("systems", [])
        ],
    }
    if full:
        d["snapshot"] = snap
    return d
