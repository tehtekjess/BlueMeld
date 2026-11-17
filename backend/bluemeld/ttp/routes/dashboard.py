"""Management's dashboard route (by actor and by team)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ...core.principal import Principal, current_principal
from ...core.scoping import require
from ...db import get_db
from ..dashboard import management_dashboard

router = APIRouter(prefix="/v1", tags=["ttp"])


@router.get("/management/dashboard")
def mgmt_dashboard(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    """By actor: the latest published brief, TTP reports awaiting a decision (bulk accept), what
    has been accepted, and where it happened."""
    require(p.is_management, "Only Management can do this")
    return management_dashboard(db, p)
