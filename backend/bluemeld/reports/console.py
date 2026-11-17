"""The Intel console's views: the rows of the report lists, the Overview's counts, and the Intel
lead's version draft (with the version check) and its edits.

The console's routes (`routes/intel_*.py`, `routes/version_drafts.py`) authorize and commit;
this module reads and applies the rules.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, Final, Protocol, TypeVar

from fastapi import HTTPException
from sqlalchemy import ColumnElement, func, select
from sqlalchemy.orm import InstrumentedAttribute, Session

from ..actions.models import OPEN_ACTION_STATUSES, ActionRequest, ActionStatus, Urgency
from ..boards.models import Event, Evidence, Investigation, InvestigationStatus
from ..bulletins.models import Bulletin, BulletinStatus
from ..core.models import TLP_LEVELS, UNKNOWN_TLP_MESSAGE, Organization, Role, Workspace
from ..db import Base, utcnow
from ..observables.models import IocState, Observable
from ..serialize import iso, ser_version
from ..ttp import assemble as ttpx
from ..ttp.constants import TEXT_MAX_CHARS
from ..ttp.models import Curation, ThreatActor, TTPReport, TTPStatus
from . import gate, pipeline
from .gate import GapOut
from .models import GapSource, PipelineStage, ReviewGap, Version
from .stages import stage_label, team_status

KeyT = TypeVar("KeyT")

# The Overview's "waiting": with the Intel cell, as the Queue's Waiting filter counts it.
WITH_INTEL: Final = (TTPStatus.SUBMITTED, TTPStatus.INTEL_REVIEW)
# The Overview's open investigations, as the Investigations page's Open filter counts them.
OPEN_INVESTIGATIONS: Final = (InvestigationStatus.OPEN, InvestigationStatus.DRAFT)
DRAFT_BULLETINS: Final = (BulletinStatus.DRAFT, BulletinStatus.SCHEDULED)
# Keys of a version draft's event and evidence edits.
MANAGEMENT_DESCRIPTION_KEY: Final = "description_management"
MANAGEMENT_VISIBLE_KEY: Final = "management_visible"


# ---- report rows --------------------------------------------------------------------------


@dataclass(frozen=True)
class _RowRefs:
    """What a page of report rows names, each loaded in one query."""

    workspaces: Mapping[str, Workspace]
    investigations: Mapping[str, Investigation]
    actors: Mapping[str, ThreatActor]
    stages: Mapping[str, PipelineStage]
    version_numbers: Mapping[str, int]
    waived: Mapping[str, int]
    techniques: Mapping[str, dict[str, Any]]


class _Identified(Protocol):
    @property
    def id(self) -> str:
        """The row's id."""


RowT = TypeVar("RowT", bound=_Identified)


def _by_id(
    db: Session, id_column: InstrumentedAttribute[str], model: type[RowT], ids: Collection[str | None]
) -> dict[str, RowT]:
    """The rows of `model` with these ids, by id (no query when there are none)."""
    wanted = {i for i in ids if i}
    if not wanted:
        return {}
    return {row.id: row for row in db.scalars(select(model).where(id_column.in_(wanted))).all()}


def _team_waivers(db: Session, rows: Sequence[TTPReport]) -> dict[str, int]:
    """Open waived gaps per report: the team's waivers at submit, not the Intel lead's version-check ones."""
    counts = db.execute(
        select(ReviewGap.ttp_report_id, func.count())
        .where(
            ReviewGap.ttp_report_id.in_([t.id for t in rows]),
            ReviewGap.waived.is_(True),
            ReviewGap.open.is_(True),
            ReviewGap.source != GapSource.VERSION,
        )
        .group_by(ReviewGap.ttp_report_id)
    )
    return dict(counts.tuples().all())


def _row_refs(db: Session, rows: Sequence[TTPReport]) -> _RowRefs:
    versions = _by_id(db, Version.id, Version, [t.current_version_id for t in rows])
    return _RowRefs(
        workspaces=_by_id(db, Workspace.id, Workspace, [t.workspace_id for t in rows]),
        investigations=_by_id(db, Investigation.id, Investigation, [t.investigation_id for t in rows]),
        actors=_by_id(db, ThreatActor.id, ThreatActor, [t.threat_actor_id for t in rows]),
        stages=_by_id(db, PipelineStage.id, PipelineStage, [t.current_stage_id for t in rows]),
        version_numbers={v.id: v.number for v in versions.values()},
        waived=_team_waivers(db, rows),
        techniques=ttpx.technique_refs(db, (t.attack_id for t in rows)),
    )


def _stage_ref(org: Organization, st: PipelineStage | None) -> dict[str, str] | None:
    if st is None:
        return None
    return {"id": st.id, "key": st.key, "label": stage_label(org, st), "kind": st.kind}


def _actor_ref(a: ThreatActor | None) -> dict[str, Any] | None:
    if a is None:
        return None
    return {"id": a.id, "name": a.name, "is_default": a.is_default, "curation": a.curation}


def _investigation_ref(inv: Investigation | None) -> dict[str, Any] | None:
    if inv is None:
        return None
    return {"id": inv.id, "number": inv.number, "title": inv.title}


def _ttp_row(org: Organization, t: TTPReport, refs: _RowRefs) -> dict[str, Any]:
    w = refs.workspaces.get(t.workspace_id)
    version_number = refs.version_numbers.get(t.current_version_id or "")
    return {
        "id": t.id,
        "key": f"{ttpx.team_code(w)}-T{t.number}",
        "number": t.number,
        "attack_id": t.attack_id,
        "technique": refs.techniques.get(t.attack_id or ""),
        "title": t.title,
        "status": t.status,
        "status_label": team_status(org, t, refs.stages.get(t.current_stage_id or ""), version_number),
        "stage": _stage_ref(org, refs.stages.get(t.current_stage_id or "")),
        "held": t.held,
        "workspace_id": t.workspace_id,
        "workspace_name": w.name if w else None,
        "investigation": _investigation_ref(refs.investigations.get(t.investigation_id)),
        "threat_actor": _actor_ref(refs.actors.get(t.threat_actor_id or "")),
        "attribution_confidence": t.attribution_confidence,
        "first_seen": iso(t.first_seen),
        "submitted_at": iso(t.submitted_at),
        "updated_at": iso(t.updated_at),
        "tlp": t.tlp,
        "current_version_number": version_number,
        "waived_gaps": refs.waived.get(t.id, 0),
    }


def ttp_rows(db: Session, rows: Sequence[TTPReport]) -> list[dict[str, Any]]:
    """The console's rows for these reports (all of one organization), in the given order."""
    if not rows:
        return []
    refs = _row_refs(db, rows)
    org = db.get_one(Organization, rows[0].org_id)
    return [_ttp_row(org, t, refs) for t in rows]


# ---- the Overview -------------------------------------------------------------------------


def _count(db: Session, entity: type[Base], *where: ColumnElement[bool]) -> int:
    return db.scalar(select(func.count()).select_from(entity).where(*where)) or 0


def _counts_by(db: Session, column: InstrumentedAttribute[KeyT], *where: ColumnElement[bool]) -> dict[KeyT, int]:
    return dict(db.execute(select(column, func.count()).where(*where).group_by(column)).tuples().all())


def overview_counts(db: Session, org_id: str) -> dict[str, int | dict[str, int]]:
    """The Intel Overview's counts; each uses the same definition as the screen it opens."""
    ws_ids = list(db.scalars(select(Workspace.id).where(Workspace.org_id == org_id)).all())
    with_intel = _counts_by(db, TTPReport.held, TTPReport.org_id == org_id, TTPReport.status.in_(WITH_INTEL))
    return {
        "ttp_statuses": _counts_by(db, TTPReport.status, TTPReport.org_id == org_id),
        "waiting_for_review": with_intel.get(False, 0),
        "held": with_intel.get(True, 0),
        "action_requests": _counts_by(
            db, ActionRequest.status, ActionRequest.org_id == org_id, ActionRequest.status.in_(OPEN_ACTION_STATUSES)
        ),
        "urgent_actions": _count(
            db,
            ActionRequest,
            ActionRequest.org_id == org_id,
            ActionRequest.status == ActionStatus.RAISED,
            ActionRequest.urgency == Urgency.URGENT,
        ),
        "bulletin_drafts": _count(db, Bulletin, Bulletin.org_id == org_id, Bulletin.status.in_(DRAFT_BULLETINS)),
        "ioc_candidates": _count(
            db, Observable, Observable.workspace_id.in_(ws_ids), Observable.ioc == IocState.CANDIDATE
        ),
        "proposed_actors": _count(
            db,
            ThreatActor,
            ThreatActor.org_id == org_id,
            ThreatActor.curation == Curation.PROPOSED,
            ThreatActor.merged_into_id.is_(None),
        ),
        "open_investigations": _count(
            db, Investigation, Investigation.org_id == org_id, Investigation.status.in_(OPEN_INVESTIGATIONS)
        ),
    }


# ---- the version draft --------------------------------------------------------------------


def _intel_stage(stages: Sequence[PipelineStage], t: TTPReport) -> PipelineStage | None:
    """The Intel cell's stage: the report's current one if the Intel cell owns it, else the first Intel stage."""
    intel = [s for s in stages if s.owner_role == Role.INTEL]
    return next((s for s in intel if s.id == t.current_stage_id), None) or next(iter(intel), None)


def stage_after_intel(db: Session, t: TTPReport) -> PipelineStage | None:
    """The stage a forward from the Intel cell goes to (None: the Intel cell is the last stage)."""
    stages = pipeline.stages(db, t.org_id)
    cur = _intel_stage(stages, t)
    if cur is None:
        return None
    return next((s for s in stages if s.position > cur.position), None)


def _blocking_count(check: Sequence[GapOut]) -> int:
    """How many items block a forward, counted as `gate.blocking` counts them."""
    return len([g for g in check if g["blocking"] and not (g["waived"] and g["waivable"])])


def _next_stage_ref(org: Organization, nxt: PipelineStage | None) -> dict[str, Any] | None:
    if nxt is None:
        return None
    return {"key": nxt.key, "label": stage_label(org, nxt), "kind": nxt.kind, "owner_role": nxt.owner_role}


def _version_draft(db: Session, t: TTPReport, snap: Mapping[str, Any], check: list[GapOut]) -> dict[str, Any]:
    prev = db.scalar(select(Version).where(Version.ttp_report_id == t.id).order_by(Version.number.desc()))
    nxt = stage_after_intel(db, t)
    org = db.get_one(Organization, t.org_id)
    draft = t.version_draft or {}
    return {
        "management_text": t.management_text,
        "tlp": draft.get("tlp") or t.tlp,
        "change_note": draft.get("change_note", ""),
        "snapshot": snap,
        "events": snap["events"],
        "evidence": snap["evidence"],
        "check": check,
        "blocking": _blocking_count(check),
        "next_number": (prev.number + 1) if prev else 1,
        "previous": ser_version(prev) if prev else None,
        # Forwarding creates a version only into Management (or as the last stage); into an
        # external stage it creates none, and the version is made when the report reaches Management.
        "next_stage": _next_stage_ref(org, nxt),
        "creates_version": nxt is None or nxt.owner_role == Role.MANAGEMENT,
    }


def preview_version_draft(db: Session, t: TTPReport) -> dict[str, Any]:
    """The version draft and its check, computed without storing anything, so items seen for the
    first time have no id yet."""
    snap = ttpx.snapshot(db, t)
    computed = gate.compute_version_gaps(snap, t, t.version_draft or {})
    return _version_draft(db, t, snap, gate.preview_gaps(db, t, computed, gate.VERSION_GAP_SOURCES))


def stored_version_draft(db: Session, t: TTPReport) -> dict[str, Any]:
    """The version draft and its check, storing the check's items (the lead's save and forward do)."""
    snap = ttpx.snapshot(db, t)
    check = [gate.gap_dict(g) for g in pipeline.version_check(db, t) if g.open]
    return _version_draft(db, t, snap, check)


class VersionDraftChanges(Protocol):
    """An edit of the version draft; None leaves a part as it is."""

    @property
    def management_text(self) -> str | None:
        """The management text (cut to `TEXT_MAX_CHARS`)."""

    @property
    def tlp(self) -> str | None:
        """The TLP marking; empty clears it."""

    @property
    def change_note(self) -> str | None:
        """The change note."""

    @property
    def events(self) -> Sequence[Mapping[str, Any]] | None:
        """`[{id, description_management}]` for events in the snapshot."""

    @property
    def evidence(self) -> Sequence[Mapping[str, Any]] | None:
        """`[{id, management_visible}]` for evidence in the snapshot."""


def _apply_draft(t: TTPReport, changes: VersionDraftChanges) -> bool:
    """Apply the draft's TLP and change note and the management text; True when the management
    text (the team's live data) changed."""
    draft = dict(t.version_draft or {})
    if changes.tlp is not None:
        if changes.tlp and changes.tlp not in TLP_LEVELS:
            raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, UNKNOWN_TLP_MESSAGE)
        draft["tlp"] = changes.tlp or None
    if changes.change_note is not None:
        draft["change_note"] = changes.change_note
    t.version_draft = draft
    if changes.management_text is None:
        return False
    text = changes.management_text[:TEXT_MAX_CHARS]
    changed = text != (t.management_text or "")
    t.management_text = text
    return changed


def _apply_event_descriptions(db: Session, t: TTPReport, edits: Sequence[Mapping[str, Any]]) -> list[Event]:
    """Set the events' descriptions for Management; returns the events whose description changed."""
    in_snapshot = {e["id"] for e in ttpx.snapshot(db, t)["events"]}
    changed: list[Event] = []
    for e in edits:
        ev = db.get(Event, e.get("id"))
        if not ev or ev.id not in in_snapshot:
            raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That event is not on this board")
        if MANAGEMENT_DESCRIPTION_KEY not in e or (e[MANAGEMENT_DESCRIPTION_KEY] or None) == ev.description_management:
            continue
        ev.description_management = e[MANAGEMENT_DESCRIPTION_KEY] or None
        ev.updated_at = utcnow()
        changed.append(ev)
    return changed


def _apply_evidence_visibility(db: Session, t: TTPReport, edits: Sequence[Mapping[str, Any]]) -> list[Evidence]:
    """Set which evidence Management sees; returns the items whose mark changed."""
    in_snapshot = {e["id"] for e in ttpx.snapshot(db, t)["evidence"]}
    changed: list[Evidence] = []
    for e in edits:
        evd = db.get(Evidence, e.get("id"))
        if not evd or evd.id not in in_snapshot:
            raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That evidence is not on this board")
        if MANAGEMENT_VISIBLE_KEY not in e or evd.tombstoned_at:
            continue
        if bool(e[MANAGEMENT_VISIBLE_KEY]) != evd.management_visible:
            evd.management_visible = bool(e[MANAGEMENT_VISIBLE_KEY])
            changed.append(evd)
    return changed


def save_version_draft(db: Session, t: TTPReport, changes: VersionDraftChanges) -> pipeline.LiveEdits:
    """Apply the Intel lead's edit of the version draft: the draft's TLP and change note, the
    management text, the events' management descriptions, and which evidence Management sees.

    Returns:
        What changed of the team's live data (the management text, event descriptions and
        evidence marks), so the team can be told.

    Raises:
        HTTPException: 409 for a withdrawn report; 422 for an unknown TLP, or an event or
            evidence item that is not in the report.
    """
    if t.status == TTPStatus.WITHDRAWN:
        raise HTTPException(HTTPStatus.CONFLICT, "The report is withdrawn")
    return pipeline.LiveEdits(
        management_text=_apply_draft(t, changes),
        events=_apply_event_descriptions(db, t, changes.events or []),
        evidence=_apply_evidence_visibility(db, t, changes.evidence or []),
    )
