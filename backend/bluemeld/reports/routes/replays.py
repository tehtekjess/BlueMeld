"""Draft replays of live events: one board, a campaign (a board and everything linked to it
same_campaign), or a workspace over a date range. They are watermarked drafts for the team and
the Intel cell; a version's replay is in `routes/versions.py`."""

from __future__ import annotations

from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, Final

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ...boards.models import Investigation
from ...core.models import AccessMode, ApiScope
from ...core.principal import Principal, current_principal, org_of
from ...core.scoping import get_investigation, get_workspace, require
from ...db import UTCTime, get_db
from .. import replays
from ..constants import Audience
from ..keyframes import workspace_keyframes

router = APIRouter()

INVESTIGATION_SCOPE: Final = "investigation"
WORKSPACE_SCOPE: Final = "workspace"
# The organization setting that overrides the replay's step window (seconds).
CLUSTER_WINDOW_SETTING: Final = "replay_cluster_window_s"


@router.get("/investigations/{inv_id}/replay")
def draft_replay(
    inv_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Draft replay of the board's events (watermarked), for the team and Intel."""
    inv = get_investigation(db, p, inv_id)
    require(p.in_workspace(inv.workspace_id) or p.is_intel, "Draft replays are for the team and Intel")
    org = org_of(db, p)
    window = org.setting(CLUSTER_WINDOW_SETTING)

    def build() -> dict[str, Any]:
        timeline, _ = replays.timeline_for(db, [inv])
        return workspace_keyframes(
            db,
            inv.workspace_id,
            timeline,
            scope={"kind": INVESTIGATION_SCOPE, "id": inv.id},
            cluster_window_s=window,
            evidence_captions=replays.captions_for(db, [inv]),
            draft=True,
            audience=Audience.TEAM,
        )

    # The step window is part of the key: an admin's new window reaches the replay at once.
    return replays.cached(("draft", inv.id, replays.board_stamp(db, inv), repr(window)), build)


@dataclass
class ReplayScope:
    """What a scoped replay covers: `investigation` and `campaign` start from `investigation_id`;
    `workspace` covers `workspace_id`, optionally only between `from` and `to`."""

    scope: str = Query(..., pattern="^(investigation|campaign|workspace)$")
    investigation_id: str | None = None
    workspace_id: str | None = None
    date_from: UTCTime | None = Query(None, alias="from")
    date_to: UTCTime | None = Query(None, alias="to")


def _board_replay_inputs(db: Session, p: Principal, q: ReplayScope) -> tuple[str, list[Investigation]]:
    """The workspace and investigations of an investigation or campaign replay (a service account
    needs only events:read)."""
    if not q.investigation_id:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Give the investigation to replay (investigation_id)")
    root = get_investigation(db, p, q.investigation_id, scope=ApiScope.EVENTS_READ)
    require(p.in_workspace(root.workspace_id) or p.is_intel or p.is_client, "You are not allowed to do this")
    invs = [root] if q.scope == INVESTIGATION_SCOPE else replays.campaign_boards(db, p, root)
    return root.workspace_id, invs


def _workspace_replay_inputs(db: Session, p: Principal, q: ReplayScope) -> tuple[str, list[Investigation]]:
    """The workspace and investigations of a workspace replay."""
    if not q.workspace_id:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Give the workspace to replay (workspace_id)")
    ws = get_workspace(db, p, q.workspace_id, AccessMode.READ, scope=ApiScope.EVENTS_READ)
    require(p.in_workspace(ws.id) or p.is_intel or p.is_client, "Workspace replays are for investigators and Intel")
    return ws.id, replays.workspace_boards(db, p, ws.id)


@router.get("/replay")
def scoped_replay(
    q: ReplayScope = Depends(), p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Campaign replays merge an investigation and everything linked same_campaign; workspace
    replays cover a date range (investigators and Intel only)."""
    require(
        not p.is_client or ApiScope.EVENTS_READ in p.scopes,
        "The token lacks the events:read scope; give the API client that scope",
    )
    org = org_of(db, p)
    if q.scope == WORKSPACE_SCOPE:
        ws_id, invs = _workspace_replay_inputs(db, p, q)
    else:
        ws_id, invs = _board_replay_inputs(db, p, q)
    timeline, boards = replays.timeline_for(db, invs)
    if q.scope == WORKSPACE_SCOPE:
        timeline = replays.in_range(timeline, q.date_from, q.date_to)
    return workspace_keyframes(
        db,
        ws_id,
        timeline,
        scope={"kind": q.scope, "id": q.investigation_id or q.workspace_id},
        cluster_window_s=org.setting(CLUSTER_WINDOW_SETTING),
        boards=boards,
        evidence_captions=replays.captions_for(db, invs),
        draft=True,
        audience=Audience.TEAM,
    )
