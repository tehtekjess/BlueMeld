"""Admin: the TTP report review pipeline, as an ordered list of stages."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ...core.audit import audit
from ...core.principal import Principal, org_of
from ...db import get_db
from ...reports.models import PipelineStage
from ...reports.pipeline import ensure_default_pipeline
from ..access import admin
from ..pipeline_rules import StageIn, replace_pipeline

router = APIRouter(prefix="/v1/admin", tags=["admin"])


class StageOut(TypedDict):
    """A pipeline stage, in order."""

    id: str
    position: int
    key: str
    label: str
    kind: str
    owner_role: str | None
    service_client_id: str | None
    may_approve_actions: bool


def _stage_out(s: PipelineStage) -> StageOut:
    return {
        "id": s.id,
        "position": s.position,
        "key": s.key,
        "label": s.label,
        "kind": s.kind,
        "owner_role": s.owner_role,
        "service_client_id": s.service_client_id,
        "may_approve_actions": s.may_approve_actions,
    }


@router.get("/pipeline")
def get_pipeline(p: Principal = Depends(admin), db: Session = Depends(get_db)) -> list[StageOut]:
    """The organization's stages in order (the default pipeline is created on first read)."""
    stages = ensure_default_pipeline(db, org_of(db, p))
    db.commit()
    return [_stage_out(s) for s in stages]


class PipelineIn(BaseModel):
    """The whole pipeline, in order."""

    stages: list[StageIn]


@router.put("/pipeline")
def put_pipeline(body: PipelineIn, p: Principal = Depends(admin), db: Session = Depends(get_db)) -> list[StageOut]:
    """Ordered stages. The first is always the Intel cell; internal stages are owned by intel or
    management; external stages are owned by a registered service account (`replace_pipeline`)."""
    keys = replace_pipeline(db, org_of(db, p), body.stages)
    audit(db, p, "admin.pipeline.updated", target_type="organization", target_id=p.org_id, stages=keys)
    db.commit()
    return get_pipeline(p, db)
