"""Changing the TTP report review pipeline (SPEC 3.7): what a valid pipeline is, which changes the
reports in it allow, and saving it. `routes/pipeline.py` saves an admin's edit with it, and a firm
kit's import (`incident/kit_import.py`) saves the kit's internal stages the same way."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Final

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.models import ApiClient, Organization, Role
from ..reports.models import PipelineStage, StageKind
from ..reports.stages import stage_label
from ..ttp.models import UNDER_REVIEW, TTPReport

# The first stage is always the Intel cell's.
INTEL_STAGE_KEY: Final = "intel"
# Who may own an internal stage.
INTERNAL_OWNERS: Final = (Role.INTEL, Role.MANAGEMENT)


class StageIn(BaseModel):
    """One stage of the pipeline: an internal one owned by a role, or an external one owned by a
    service account. Fields of the wrong JSON type are refused with 422 (FastAPI's field list)."""

    key: str
    label: str | None = None
    kind: str = StageKind.INTERNAL
    owner_role: str | None = None
    service_client_id: str | None = None
    may_approve_actions: bool | None = None


def _check_stage(db: Session, org_id: str, s: StageIn, *, is_last: bool) -> None:
    if not s.key.strip():
        raise HTTPException(422, "Every stage needs a key")
    if s.kind == StageKind.INTERNAL:
        _check_internal(s, is_last=is_last)
    elif s.kind == StageKind.EXTERNAL:
        cl = db.get(ApiClient, s.service_client_id or "")
        if not cl or cl.org_id != org_id:
            raise HTTPException(422, f"External stage {s.key} needs a registered service account")
    else:
        raise HTTPException(422, f"The stage {s.key} must be internal or external")


def _check_internal(s: StageIn, *, is_last: bool) -> None:
    """An internal stage is owned by the Intel or the Management role; Management's comes last."""
    if s.owner_role not in INTERNAL_OWNERS:
        raise HTTPException(422, f"The internal stage {s.key} must be owned by intel or management (owner_role)")
    if s.owner_role == Role.MANAGEMENT and not is_last:
        raise HTTPException(422, "Management must be the last stage when it is in the pipeline")


def _check_stages(db: Session, org_id: str, stages: Sequence[StageIn]) -> list[str]:
    """The stages' keys, once every stage is valid in its place. The first is the Intel cell's own
    stage: internal, keyed `intel`, owned by the Intel role."""
    first = stages[0] if stages else None
    if (
        first is None
        or first.key != INTEL_STAGE_KEY
        or first.kind != StageKind.INTERNAL
        or first.owner_role != Role.INTEL
    ):
        raise HTTPException(422, "The first stage must be the Intel cell")
    keys = [s.key for s in stages]
    if len(set(keys)) != len(keys):
        raise HTTPException(422, "Stage keys must be unique")
    for i, s in enumerate(stages):
        _check_stage(db, org_id, s, is_last=i == len(stages) - 1)
    return keys


def _save_stage(row: PipelineStage, position: int, s: StageIn) -> None:
    row.position = position
    row.retired = False
    row.label = s.label or s.key.capitalize()
    row.kind = s.kind
    row.owner_role = s.owner_role if row.kind == StageKind.INTERNAL else None
    row.service_client_id = s.service_client_id if row.kind == StageKind.EXTERNAL else None
    # Management always approves action requests and the Intel cell never does (actions/access.py
    # may_approve); only an external stage's service account needs the flag.
    row.may_approve_actions = (
        row.owner_role == Role.MANAGEMENT if row.kind == StageKind.INTERNAL else bool(s.may_approve_actions)
    )


def _reports_in(db: Session, stage: PipelineStage) -> int:
    """How many TTP reports are in the stage now."""
    return (
        db.scalar(
            select(func.count())
            .select_from(TTPReport)
            .where(TTPReport.current_stage_id == stage.id, TTPReport.status.in_(UNDER_REVIEW))
        )
        or 0
    )


def _refuse_while_occupied(db: Session, org: Organization, stage: PipelineStage, what: str) -> None:
    """Refuse to change a stage in a way that would strand the reports in it (409)."""
    n = _reports_in(db, stage)
    if n:
        plural = "s are" if n != 1 else " is"
        raise HTTPException(
            409, f"{n} TTP report{plural} in {stage_label(org, stage)}; {what} only when no report is in it"
        )


def _check_changes(
    db: Session, org: Organization, existing: Mapping[str, PipelineStage], stages: Sequence[StageIn]
) -> None:
    """A stage that reports are in can be relabelled, moved or given another service account, but
    not removed, nor made internal or external or given another owner role (SPEC 3.7)."""
    wanted = {s.key: s for s in stages}
    for key, row in existing.items():
        s = wanted.get(key)
        if s is None:
            _refuse_while_occupied(db, org, row, "a stage can be removed")
        elif (s.kind, s.owner_role if s.kind == StageKind.INTERNAL else None) != (row.kind, row.owner_role):
            _refuse_while_occupied(db, org, row, "its kind and owner role can change")


def replace_pipeline(db: Session, org: Organization, stages: Sequence[StageIn]) -> list[str]:
    """Make `stages` the organization's pipeline, in order; returns their keys. A removed stage is
    retired, not deleted, so the reviews it held stay in the reports' history; adding its key again
    brings it back. The caller audits and commits.

    Raises:
        HTTPException: 422 for an invalid pipeline; 409 for a change that would strand the reports
            in a stage.
    """
    keys = _check_stages(db, org.id, stages)
    rows = db.scalars(select(PipelineStage).where(PipelineStage.org_id == org.id)).all()
    _check_changes(db, org, {r.key: r for r in rows if not r.retired}, stages)
    by_key = {r.key: r for r in rows}
    for row in rows:
        if row.key not in keys:
            row.retired = True
            row.may_approve_actions = False  # a retired stage's account no longer approves anything
    for i, s in enumerate(stages):
        row = by_key.get(s.key) or PipelineStage(org_id=org.id, key=s.key)
        _save_stage(row, i, s)
        db.add(row)
    return keys
