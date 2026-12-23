"""Consolidating a duplicate board into the one that survives it.

Everything on the duplicate moves (cards with their edit history, evidence, events, observables,
hypotheses, remediations, action and assistance requests, members, TTP reports, the questions about
it, its links to the questions on the team's plan with the technical questions it works, and the
chart suggestions dismissed on it), and so does its legal hold; the duplicate keeps a pointer to the
survivor and a permanent `duplicate_of` link.
"""

from __future__ import annotations

from http import HTTPStatus
from typing import Final, Protocol

from fastapi import HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and a merge's result is
# returned by routes.
from typing_extensions import TypedDict

from ..actions.models import ActionRequest, AssistanceRequest
from ..core.audit import audit
from ..core.locks import lock_and_reload
from ..core.principal import Principal
from ..integrations.outbox import emit, inv_ref
from ..linkchart.models import ChartPosition, Question, QuestionAnchor, SuggestionDismissal
from ..observables.models import InvestigationObservable, ObservableMention
from ..plan import links as plan_links
from ..ttp.models import EDITABLE as EDITABLE_TTP_STATUSES
from ..ttp.models import TTPReport, TTPReportSystem, TTPStatus
from .cards import post_system_record
from .guards import add_board_member, touch
from .holds import carry_hold
from .links import record_merge_link
from .models import (
    Card,
    CardRevision,
    Event,
    Evidence,
    Hypothesis,
    Investigation,
    InvestigationMember,
    InvestigationStatus,
    Remediation,
)
from .overlaps import settle_overlaps

# The answer to a merge of boards that another merge changed while this one was checked.
MERGED_MEANWHILE: Final = "Someone else merged one of these boards at the same moment; reload them and try again"


class MergeResult(TypedDict):
    """What a merge moved: how many TTP reports, and which drafts now look like duplicates."""

    ttp_reports_moved: int
    likely_duplicate_ttps: list[str]


class _OnBoard(Protocol):
    """A row that belongs to one investigation and moves with it in a merge."""

    investigation_id: str


# Rows that simply change board; observables and members can clash and are merged instead.
_MOVABLE: Final[tuple[type[_OnBoard], ...]] = (
    Card,
    CardRevision,
    Evidence,
    Event,
    ObservableMention,
    Hypothesis,
    Remediation,
    ActionRequest,
    AssistanceRequest,
)


def merge_into(
    db: Session, p: Principal, dup: Investigation, survivor: Investigation, *, note: str = ""
) -> MergeResult:
    """Consolidate `dup` into `survivor`, and say so on the survivor's stream (with the TTP
    drafts that now look like duplicates).

    Raises:
        HTTPException: 422 for the same board, boards in different workspaces, or a survivor that
            was merged into `dup`; 409 when `dup` is already merged, or when another merge
            changed either board after this request read it.
    """
    _lock_unmerged(db, dup, survivor)
    _check_merge(dup, survivor)
    settle_overlaps(db, dup, survivor)
    _move_rows(db, dup, survivor)
    plan_links.move(db, dup, survivor)
    carry_hold(db, p, dup, survivor)
    moved_ttp, likely_dupes = _move_ttp_reports(db, dup, survivor)
    db.execute(delete(ChartPosition).where(ChartPosition.node_id == dup.id))
    db.flush()
    record_merge_link(db, p, dup, survivor, note=note)
    dup.status = InvestigationStatus.MERGED
    dup.merged_into_id = survivor.id
    # A closed survivor still records the merge on its stream (SPEC 2.1: closing doesn't block it).
    post_system_record(
        db,
        p,
        survivor,
        body=_merge_note(dup, moved_ttp, likely_dupes),
        meta={"type": "merge", "from": dup.id, "likely_duplicate_ttps": likely_dupes},
    )
    merged = {"investigation": inv_ref(dup), "into": inv_ref(survivor), "ttp_reports_moved": moved_ttp}
    emit(db, dup.org_id, "investigation.merged", merged, workspace_id=dup.workspace_id)
    audit(db, p, "investigation.merged", target_type="investigation", target_id=dup.id, into=survivor.id)
    touch(db, dup, "status")
    return {"ttp_reports_moved": moved_ttp, "likely_duplicate_ttps": likely_dupes}


def _lock_unmerged(db: Session, *boards: Investigation) -> None:
    """Hold both boards for this merge (in one order, so two merges never wait on each other),
    and refuse when another merge changed either of them after this request read it."""
    seen = [(b.status, b.merged_into_id) for b in boards]
    for b in sorted(boards, key=lambda b: b.id):
        lock_and_reload(db, b)
    if [(b.status, b.merged_into_id) for b in boards] != seen:
        raise HTTPException(HTTPStatus.CONFLICT, MERGED_MEANWHILE)


def _check_merge(dup: Investigation, survivor: Investigation) -> None:
    if dup.id == survivor.id or dup.workspace_id != survivor.workspace_id:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Boards must be different and in the same workspace")
    if dup.status == InvestigationStatus.MERGED:
        raise HTTPException(HTTPStatus.CONFLICT, "This board is already merged")
    if dup.id == survivor.merged_into_id:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, "The board to keep was merged into this one, so this one cannot go into it"
        )


def _move_rows(db: Session, dup: Investigation, survivor: Investigation) -> None:
    for model in _MOVABLE:
        for moving in db.scalars(select(model).filter_by(investigation_id=dup.id)).all():
            moving.investigation_id = survivor.id
    _move_observables(db, dup, survivor)
    for m in db.scalars(select(InvestigationMember).where(InvestigationMember.investigation_id == dup.id)).all():
        add_board_member(db, survivor.id, m.user_id)
    db.execute(
        update(Question)
        .where(Question.anchor_kind == QuestionAnchor.INVESTIGATION, Question.anchor_id == dup.id)
        .values(anchor_id=survivor.id)
    )
    _move_dismissals(db, dup, survivor)


def _move_dismissals(db: Session, dup: Investigation, survivor: Investigation) -> None:
    """The suggested links dismissed on the duplicate stay dismissed on the survivor."""
    for row in db.scalars(select(SuggestionDismissal).where(SuggestionDismissal.investigation_id == dup.id)).all():
        if db.get(SuggestionDismissal, (survivor.id, row.observable_id)) is None:
            db.add(
                SuggestionDismissal(
                    investigation_id=survivor.id,
                    observable_id=row.observable_id,
                    workspace_id=row.workspace_id,
                    dismissed_by=row.dismissed_by,
                    dismissed_at=row.dismissed_at,
                )
            )
        db.delete(row)


def _move_observables(db: Session, dup: Investigation, survivor: Investigation) -> None:
    """Move the duplicate's observables; one the survivor already has keeps both boards' evidence."""
    rows = db.scalars(select(InvestigationObservable).where(InvestigationObservable.investigation_id == dup.id)).all()
    for row in rows:
        clash = db.scalar(
            select(InvestigationObservable).where(
                InvestigationObservable.investigation_id == survivor.id,
                InvestigationObservable.observable_id == row.observable_id,
            )
        )
        if clash:
            clash.evidence_ids = sorted(set(clash.evidence_ids or []) | set(row.evidence_ids or []))
            db.delete(row)
        else:
            row.investigation_id = survivor.id


def _move_ttp_reports(db: Session, dup: Investigation, survivor: Investigation) -> tuple[int, list[str]]:
    """Every report moves with its origin (withdrawn ones too, so a lead who reopens one finds it on
    the survivor); returns how many live (not withdrawn) reports moved, and the likely duplicates."""
    reports = db.scalars(select(TTPReport).where(TTPReport.investigation_id == dup.id)).all()
    for t in reports:
        t.investigation_id = survivor.id
    db.flush()
    moved = [t for t in reports if t.status != TTPStatus.WITHDRAWN]
    drafts = db.scalars(
        select(TTPReport)
        .where(TTPReport.investigation_id == survivor.id, TTPReport.status.in_(EDITABLE_TTP_STATUSES))
        .order_by(TTPReport.number)
    ).all()
    systems = {
        t.id: set(db.scalars(select(TTPReportSystem.system_id).where(TTPReportSystem.ttp_report_id == t.id)).all())
        for t in drafts
    }
    moved_ids = {t.id for t in moved}
    return len(moved), [
        f"{a.attack_id}: {a.id} / {b.id}"
        for a in drafts
        for b in drafts
        if _likely_duplicates(a, b, systems, moved_ids)
    ]


def _likely_duplicates(a: TTPReport, b: TTPReport, systems: dict[str, set[str]], moved_ids: set[str]) -> bool:
    """Two drafts, one from each board, on the same technique and sharing a system (each pair
    is reported once)."""
    return bool(
        a.id < b.id
        and a.attack_id == b.attack_id
        and (a.id in moved_ids) != (b.id in moved_ids)
        and systems[a.id] & systems[b.id]
    )


def _merge_note(dup: Investigation, moved_ttp: int, likely_dupes: list[str]) -> str:
    """The text of the system card the merge posts on the survivor."""
    lines = [
        f"#{dup.number} {dup.title} was consolidated into this board; its cards, evidence, events, "
        "and observables are preserved here."
    ]
    if (dup.summary or "").strip():
        lines += ["", f"Its summary: {dup.summary.strip()}"]
    if moved_ttp:
        lines += ["", f"{moved_ttp} TTP report(s) moved with it."]
    if likely_dupes:
        lines += [
            "",
            "These TTP drafts look like duplicates (same technique, overlapping systems); withdraw one of each pair: "
            + "; ".join(likely_dupes),
        ]
    return "\n".join(lines)
