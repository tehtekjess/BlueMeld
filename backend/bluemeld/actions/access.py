"""Who sees and who decides action requests and assistance requests. A request someone may not
see is "not found", never "forbidden"."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Investigation
from ..core.models import ApiScope, Organization
from ..core.principal import Principal
from ..core.scoping import can_read_investigation, not_found
from ..reports.models import PipelineStage
from .models import TASK_STATUSES, ActionRequest, ActionStatus, AssistanceRequest


def get_request(db: Session, p: Principal, ar_id: str) -> ActionRequest:
    """An action request `p` may see (404 otherwise)."""
    ar = db.get(ActionRequest, ar_id)
    if not ar or ar.org_id != p.org_id or not _sees(db, p, ar):
        raise not_found("The action request was not found")
    return ar


def _sees(db: Session, p: Principal, ar: ActionRequest) -> bool:
    if p.is_intel or p.is_management:
        return True
    if p.is_user:
        # executors act on tasks routed to their groups, with or without the Gold role
        return p.in_workspace(ar.workspace_id) or (
            ar.executor_group in p.executor_groups and ar.status in TASK_STATUSES
        )
    if p.is_client:
        return _client_sees(db, p, ar)
    return False


def _client_sees(db: Session, p: Principal, ar: ActionRequest) -> bool:
    """A service account sees what it may approve in its workspaces, and what it may read on boards."""
    if ApiScope.ACTIONS_APPROVE in p.scopes and p.client_sees_workspace(ar.workspace_id):
        return True
    inv = db.get(Investigation, ar.investigation_id)
    return inv is not None and can_read_investigation(db, p, inv)


def may_approve(db: Session, p: Principal) -> bool:
    """Management always approves (the internal Management stage's flag is not
    consulted, and Admin → Pipeline shows no checkbox for it). A service account approves only when
    it owns an external stage marked may_approve_actions and holds actions:approve."""
    if p.is_management:
        return True
    if not p.is_client or ApiScope.ACTIONS_APPROVE not in p.scopes:
        return False
    stage = db.scalar(
        select(PipelineStage).where(
            PipelineStage.org_id == p.org_id,
            PipelineStage.service_client_id == p.id,
            PipelineStage.may_approve_actions.is_(True),
            PipelineStage.retired.is_(False),
        )
    )
    return stage is not None


def approves_in_fast_lane(db: Session, p: Principal, ar: ActionRequest) -> bool:
    """Whether `p` approves `ar` as the Intel lead, before endorsement: a request still waiting for
    it, in an organization that lets the Intel lead approve urgent requests (SPEC 2.9). Whether
    the request is urgent is the decision's to check (409), not the caller's right."""
    if not p.is_intel_lead or ar.status != ActionStatus.RAISED:
        return False
    org = db.get(Organization, ar.org_id)
    return org is not None and org.intel_lead_approves_urgent


def why_not_approve(db: Session, p: Principal, ar: ActionRequest) -> str:
    """Why `p` may not approve `ar` (403): Management approves, or, when it was allowed, the Intel lead."""
    org = db.get(Organization, ar.org_id)
    if p.is_intel_lead and ar.status == ActionStatus.RAISED and org is not None and not org.intel_lead_approves_urgent:
        return "This organization keeps every approval for Management, urgent ones too"
    return "Management approves action requests"


def get_assistance(db: Session, p: Principal, asr_id: str) -> AssistanceRequest:
    """An assistance request `p` may see: any in the organization for the Gold role, otherwise one
    on a board `p` can read (404 otherwise, so another team never learns it exists)."""
    a = db.get(AssistanceRequest, asr_id)
    if not a or a.org_id != p.org_id or not (p.is_gold or _reads_board(db, p, a.investigation_id)):
        raise not_found("The assistance request was not found")
    return a


def _reads_board(db: Session, p: Principal, inv_id: str) -> bool:
    inv = db.get(Investigation, inv_id)
    return inv is not None and can_read_investigation(db, p, inv)
