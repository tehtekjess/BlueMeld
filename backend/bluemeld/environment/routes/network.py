"""The workspace's network map, the positions people drag its systems to, and putting them back."""

from __future__ import annotations

from functools import partial
from typing import Final

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from ...cop.containment import activity_elsewhere
from ...core.models import AccessMode, ApiScope
from ...core.principal import Principal, current_principal, org_of
from ...core.scoping import get_workspace, require
from ...db import get_db
from .. import network_map
from ..network_map import MAX_POSITIONS, MapOut

router = APIRouter()

# A system's or a subnet's id: its column's length.
ID_MAX_CHARS: Final = 40
WHOLE_MAP_RESET_REFUSED: Final = "Only a lead can reset the whole map"


class MapPositionIn(BaseModel):
    """Where one system was put, as shares of the map's world (0 is the left or top edge, 1 the right
    or bottom): numbers only, so neither a string nor true or false passes for one."""

    system_id: str = Field(min_length=1, max_length=ID_MAX_CHARS)
    x: float = Field(ge=0, le=1, allow_inf_nan=False, strict=True)
    y: float = Field(ge=0, le=1, allow_inf_nan=False, strict=True)


class MapPositionsIn(BaseModel):
    """Where systems were dragged to: one system, a selection, or a whole subnet tile, saved
    together."""

    positions: list[MapPositionIn] = Field(max_length=MAX_POSITIONS)


class MapResetIn(BaseModel):
    """Whose positions to forget: one subnet's systems, or (without a subnet) every system's. Any other
    key is refused, so a subnet named under the wrong key never resets the whole map."""

    model_config = ConfigDict(extra="forbid")

    subnet_id: str | None = Field(None, min_length=1, max_length=ID_MAX_CHARS)


@router.get("/workspaces/{ws_id}/map")
def get_map(
    ws_id: str,
    *,
    layers: str = "ttp,events",
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> MapOut:
    """Systems (subnet tiles, host frames), static edges, and computed lines: TTP reports
    (source -> target, by actor; drafts dashed) and, for hunters, an events layer."""
    ws = get_workspace(db, p, ws_id, AccessMode.READ, scope=ApiScope.SYSTEMS_READ)
    elsewhere = partial(activity_elsewhere, db, org_of(db, p), ws.id)
    return network_map.workspace_map(db, p, ws.id, layers.split(","), elsewhere=elsewhere)


@router.put("/workspaces/{ws_id}/map/positions")
def put_positions(
    ws_id: str, *, body: MapPositionsIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, bool]:
    """Save where systems were dragged, in one go; systems of other workspaces are skipped."""
    ws = get_workspace(db, p, ws_id, AccessMode.MEMBER)
    network_map.save_positions(db, p, ws.id, body.positions)
    db.commit()
    return {"ok": True}


@router.post("/workspaces/{ws_id}/map/reset-positions")
def reset_positions(
    ws_id: str,
    *,
    body: MapResetIn | None = None,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    """Forget dragged positions, so those systems go back to the automatic layout: one subnet's (any
    member), or every system's (a lead only)."""
    ws = get_workspace(db, p, ws_id, AccessMode.MEMBER)
    subnet_id = body.subnet_id if body else None
    if subnet_id is None:
        require(p.is_lead(ws.id), WHOLE_MAP_RESET_REFUSED)
        network_map.reset_positions(db, p, ws.id)
    else:
        network_map.reset_subnet_positions(db, p, ws.id, subnet_id)
    db.commit()
    return {"ok": True}
