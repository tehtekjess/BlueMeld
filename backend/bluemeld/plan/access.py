"""Who reads and works on a team's plan (SPEC 2.21), and the lookups of what is on it. They live here, beside the plan,
as a requirement's loader lives with the requirements; `core/scoping.py` holds the board-wide rules."""

from __future__ import annotations

from sqlalchemy.orm import Session

from ..core.models import Workspace
from ..core.principal import Principal
from ..core.scoping import not_found
from .models import PlanHypothesis
from .suggested import SET_ASIDE_STATES


def get_plan_workspace(db: Session, p: Principal, ws_id: str) -> Workspace:
    """A team whose plan the caller reads and works on: its members, and the Intel cell and Management, who read
    and change every team's plan in their organization. Nobody else sees it: 404 for another team, Gold, the
    admin and every service account."""
    ws = db.get(Workspace, ws_id)
    if ws is None or not _reads_plan(p, ws):
        raise not_found("The workspace was not found")
    return ws


def _reads_plan(p: Principal, ws: Workspace) -> bool:
    if ws.org_id != p.org_id or not p.is_user:
        return False
    return p.in_workspace(ws.id) or p.is_intel or p.is_management


def get_hypothesis(db: Session, ws: Workspace, hyp_id: str) -> PlanHypothesis:
    """A hypothesis of this team, or a change suggested to one: on the plan, waiting, or approved. 404 for another
    team's, and for one that was declined, withdrawn or removed. What a route may do with it is for the rules in
    `suggested.py` to say (`require_current`, `require_waiting`)."""
    h = db.get(PlanHypothesis, hyp_id)
    if h is None or h.workspace_id != ws.id or h.state in SET_ASIDE_STATES:
        raise not_found("The hypothesis was not found")
    return h
