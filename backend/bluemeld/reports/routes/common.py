"""What the reports routes share: the role checks of the Intel console and the Management portal,
the stage-owner check on a report under review, the shape of a report the console returns,
and the body of a return."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...core.models import Role
from ...core.principal import Principal
from ...core.scoping import require
from ...ttp import assemble as ttpx
from ...ttp.constants import Audience
from ...ttp.models import TTPReport
from ..models import PipelineStage, StageKind


def require_intel(p: Principal) -> None:
    """Only the Intel cell (403 otherwise)."""
    require(p.is_intel, "Only the Intel cell can do this")


def require_management(p: Principal) -> None:
    """Only Management (403 otherwise)."""
    require(p.is_management, "Only Management can do this")


def require_stage_owner(db: Session, p: Principal, t: TTPReport) -> PipelineStage:
    """The internal stage the report is in, when the caller holds the role that owns it.

    Raises:
        HTTPException: 409 when the report is not in review or is with an external stage; 403
            for a caller without the owning role.
    """
    st = db.get(PipelineStage, t.current_stage_id) if t.current_stage_id else None
    if st is None:
        raise HTTPException(HTTPStatus.CONFLICT, "The report is not in review")
    if st.kind == StageKind.EXTERNAL:
        raise HTTPException(HTTPStatus.CONFLICT, "This report is with an external stage")
    if st.owner_role == Role.INTEL:
        require_intel(p)
    elif st.owner_role == Role.MANAGEMENT:
        require_management(p)
    return st


def require_with_intel(db: Session, p: Principal, t: TTPReport) -> None:
    """The report is in the Intel cell's stage and the caller is in the Intel cell.

    Raises:
        HTTPException: 403 for a caller outside the Intel cell; 409 when the report is not in
            review, is with an external stage, or has gone on to Management (a wrong state, not
            a missing right).
    """
    require_intel(p)
    st = db.get(PipelineStage, t.current_stage_id) if t.current_stage_id else None
    if st is not None and st.kind == StageKind.INTERNAL and st.owner_role != Role.INTEL:
        raise HTTPException(HTTPStatus.CONFLICT, "The report is not with the Intel cell")
    require_stage_owner(db, p, t)


def intel_ttp_out(db: Session, t: TTPReport) -> dict[str, Any]:
    """The report in full, as the Intel console shows it."""
    return ttpx.ttp_dict(db, t, audience=Audience.INTEL, internal=True)


class ReturnIn(BaseModel):
    """A return to the team, or a request for an update: feedback, questions, or both."""

    feedback: str = ""
    questions: list[str] = []
