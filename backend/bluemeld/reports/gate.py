"""The review gate for TTP reports: the resolved template's completeness at submit
(required items block and may be waived with a reason; recommended items advise), and the Intel
lead's version check before forwarding to Management (management text, TLP, and change note
cannot be waived)."""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from datetime import datetime
from typing import TYPE_CHECKING, Any, Final

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic (FastAPI response models) accepts only typing_extensions.TypedDict on Python < 3.12.
from typing_extensions import NotRequired, TypedDict

from ..observables.models import IocState
from .models import GapSource, RefType, ReviewGap

if TYPE_CHECKING:
    from ..ttp.models import TTPReport

# A report always names its technique; the version check's text, marking, and change note too.
UNWAIVABLE: Final = frozenset({"core_technique", "v_management_text", "v_tlp", "v_change_note"})
# The Intel lead's version check is stored as gaps of its own source.
VERSION_GAP_SOURCES: Final = (GapSource.VERSION,)
# How much of an event's description names it in a version-check item.
EVENT_LABEL_CHARS: Final = 60


class _VersionItem(TypedDict):
    """An item of the version check, before it is marked as a blocking version gap."""

    code: str
    text: str
    target_type: NotRequired[str]
    target_id: NotRequired[str]
    unwaivable: NotRequired[bool]


class ComputedGap(TypedDict):
    """A gap computed from the template, the rubric, or the version check, before it is stored."""

    code: str
    text: str
    source: str  # ttp.constants.GapSource
    blocking: bool
    target_type: NotRequired[str]
    target_id: NotRequired[str]
    unwaivable: NotRequired[bool]


class GapOut(TypedDict):
    """A stored (or previewed) gap as the API shows it."""

    id: str | None
    source: str
    code: str
    text: str
    blocking: bool
    target_type: str | None
    target_id: str | None
    waived: bool
    waiver_reason: str | None
    waived_by: str | None
    open: bool
    waivable: bool


GapKey = tuple[str, str, str | None]  # (source, code, target_id)


def compute_version_gaps(snap: Mapping[str, Any], ttp: TTPReport, draft: Mapping[str, Any]) -> list[ComputedGap]:
    """The Intel lead's version check: what the version would lack if it were forwarded now.

    Args:
        snap: The report's current snapshot (`ttp.assemble.snapshot`).
        ttp: The report; its management text and TLP count when the draft leaves them unset.
        draft: The version draft (TLP and change note).

    Returns:
        Every item as a blocking `version` gap, events first, then systems, IOCs and the texts.
    """
    gaps = [*_event_items(snap), *_system_items(snap), *_ioc_items(snap), *_text_items(ttp, draft)]
    return [{**g, "source": GapSource.VERSION, "blocking": True} for g in gaps]


def _event_items(snap: Mapping[str, Any]) -> Iterator[_VersionItem]:
    for ev in snap.get("events", []):
        if (ev.get("description_management") or "").strip():
            continue
        label = (ev["description_analyst"] or ev["kind"])[:EVENT_LABEL_CHARS]
        yield {
            "code": "v_event_mgmt_desc",
            "target_type": RefType.EVENT,
            "target_id": ev["id"],
            "text": f'Event "{label}" has no management description.',
        }


def _system_items(snap: Mapping[str, Any]) -> Iterator[_VersionItem]:
    if not snap.get("systems"):
        yield {"code": "v_systems", "text": "The report names no system; its replay will be a card without movement."}


def _ioc_items(snap: Mapping[str, Any]) -> Iterator[_VersionItem]:
    for o in snap.get("observables", []):
        if o.get("ioc") == IocState.CANDIDATE:
            yield {
                "code": "v_ioc_candidate",
                "target_type": RefType.OBSERVABLE,
                "target_id": o["observable_id"],
                "text": f"IOC candidate {o['value']} is not vetted yet (confirm or reject it).",
            }


def _text_items(ttp: TTPReport, draft: Mapping[str, Any]) -> Iterator[_VersionItem]:
    if not (ttp.management_text or "").strip():
        yield {"code": "v_management_text", "text": "The management text is empty.", "unwaivable": True}
    if not (draft.get("tlp") or ttp.tlp):  # the Intel zone's marking carries into the version
        yield {"code": "v_tlp", "text": "Set the TLP marking.", "unwaivable": True}
    if not (draft.get("change_note") or "").strip():
        yield {"code": "v_change_note", "text": "Write the change note.", "unwaivable": True}


def _rank(g: ReviewGap) -> tuple[bool, bool, float]:
    created: datetime | None = g.created_at  # None until the row is first flushed
    return bool(g.waived), bool(g.open), created.timestamp() if created else 0.0


def _by_key(db: Session, ttp: TTPReport, sources: tuple[str, ...]) -> tuple[dict[GapKey, ReviewGap], list[ReviewGap]]:
    """Stored gaps by (source, code, target), one per item, and the extra rows when an item was
    stored twice (a waived row wins, so a waiver is never lost; then an open one; then the newest)."""
    by_key: dict[GapKey, ReviewGap] = {}
    dupes: list[ReviewGap] = []
    for g in sorted(
        db.scalars(select(ReviewGap).where(ReviewGap.ttp_report_id == ttp.id, ReviewGap.source.in_(sources))).all(),
        key=_rank,
        reverse=True,
    ):
        key = (g.source, g.code, g.target_id)
        if key in by_key:
            dupes.append(g)
        else:
            by_key[key] = g
    return by_key, dupes


def sync_gaps(
    db: Session, ttp: TTPReport, computed: Sequence[ComputedGap], sources: tuple[str, ...]
) -> list[ReviewGap]:
    """Upsert gaps by (source, code, target); keep waivers; close gaps that no longer apply."""
    by_key, dupes = _by_key(db, ttp, sources)
    for dupe in dupes:
        dupe.open = False  # a second row for the same item (two requests once stored it at once)
    seen: set[GapKey] = set()
    out: list[ReviewGap] = []
    for c in computed:
        key = (c["source"], c["code"], c.get("target_id"))
        if key in seen:
            continue
        seen.add(key)
        g = by_key.get(key)
        if g is None:
            g = ReviewGap(
                ttp_report_id=ttp.id,
                source=c["source"],
                code=c["code"],
                text=c["text"],
                blocking=c["blocking"],
                target_type=c.get("target_type"),
                target_id=c.get("target_id"),
            )
            db.add(g)
        else:
            g.text = c["text"]
            g.blocking = c["blocking"]
            g.open = True
        out.append(g)
    for key, g in by_key.items():
        if key not in seen:
            g.open = False
    db.flush()
    return out


def preview_gaps(
    db: Session, ttp: TTPReport, computed: Sequence[ComputedGap], sources: tuple[str, ...]
) -> list[GapOut]:
    """What sync_gaps would store, without writing anything (reads must not write gap rows).
    Computed gaps are matched to stored rows by (source, code, target) so ids and waivers carry
    over; an item that was never stored has id None until a save or forward stores it."""
    by_key, _ = _by_key(db, ttp, sources)
    seen: set[GapKey] = set()
    out: list[GapOut] = []
    for c in computed:
        key = (c["source"], c["code"], c.get("target_id"))
        if key in seen:
            continue
        seen.add(key)
        g = by_key.get(key)
        if g is None:  # transient: never added to the session
            g = ReviewGap(
                ttp_report_id=ttp.id,
                source=c["source"],
                code=c["code"],
                text=c["text"],
                blocking=c["blocking"],
                target_type=c.get("target_type"),
                target_id=c.get("target_id"),
                waived=False,
            )
        out.append({**gap_dict(g), "text": c["text"], "blocking": c["blocking"], "open": True})
    return out


def close_satisfied(db: Session, ttp: TTPReport, computed: Sequence[ComputedGap], sources: tuple[str, ...]) -> None:
    """After an edit: stored open gaps that no longer apply close, and the rest take the current
    text. Nothing new is stored (Check and Submit do that), and waivers stay as they are."""
    open_rows = db.scalars(
        select(ReviewGap).where(
            ReviewGap.ttp_report_id == ttp.id, ReviewGap.source.in_(sources), ReviewGap.open.is_(True)
        )
    ).all()
    now = {(c["source"], c["code"], c.get("target_id")): c for c in computed}
    for g in open_rows:
        c = now.get((g.source, g.code, g.target_id))
        if c is None:
            g.open = False
        else:
            g.text, g.blocking = c["text"], c["blocking"]
    db.flush()


def blocking(gaps: Sequence[ReviewGap]) -> list[ReviewGap]:
    """The open blocking gaps that are not waived; an unwaivable item blocks even if an older
    build stored a waiver on it."""
    return [g for g in gaps if g.open and g.blocking and not (g.waived and g.code not in UNWAIVABLE)]


def gap_dict(g: ReviewGap) -> GapOut:
    """A stored gap as the API shows it; the waiver's author shows only while it is waived."""
    return {
        "id": g.id,
        "source": g.source,
        "code": g.code,
        "text": g.text,
        "blocking": g.blocking,
        "target_type": g.target_type,
        "target_id": g.target_id,
        "waived": g.waived,
        "waiver_reason": g.waiver_reason,
        "waived_by": g.waived_by if g.waived else None,
        "open": g.open,
        "waivable": g.code not in UNWAIVABLE,
    }
