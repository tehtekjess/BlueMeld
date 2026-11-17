"""The action catalog: what a team can ask for."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core.principal import Principal, current_principal
from ...db import get_db
from ..models import ActionType
from ..views import ActionTypeOut, ser_action_type

router = APIRouter()


@router.get("/action-types")
def action_types(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[ActionTypeOut]:
    """The organization's enabled catalog entries, by label."""
    return [
        ser_action_type(a)
        for a in db.scalars(
            select(ActionType)
            .where(ActionType.org_id == p.org_id, ActionType.enabled.is_(True))
            .order_by(ActionType.label, ActionType.key)
        ).all()
    ]
