"""Admin: the organization's settings (labels, coach, model policy, retention, sign-in, options)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ...agents.allowance import DEFAULT_PER_DAY, DEFAULT_PER_HOUR, MAX_PER_DAY, MAX_PER_HOUR
from ...agents.routing import MODEL_CHOICES, MODEL_TASKS, default_model
from ...body_limit import attack_import_mb
from ...config import get_settings
from ...cop.models import NETWORK_MODELS
from ...core.audit import audit
from ...core.models import (
    API_SCOPES,
    COACH_MODES,
    MANAGEMENT_VIEWS,
    MODEL_POLICIES,
    ORG_ROLES,
    TLP_LEVELS,
    WORKSPACE_ROLES,
    Organization,
)
from ...core.principal import Principal, org_of, writable_when_archived
from ...core.router_auth import oidc_configured
from ...core.security import MIN_PASSWORD_CHARS
from ...db import get_db
from ...incident.archive import archive_state
from ...incident.closeout import package_marking
from ...integrations.models import WEBHOOK_EVENTS
from ...observables.internal_names import MAX_INTERNAL_DOMAINS
from ...observables.models import IOC_MODES
from ..access import admin
from ..settings import OrgIn, apply_changes

router = APIRouter(prefix="/v1/admin", tags=["admin"])


def _org_out(db: Session, o: Organization) -> dict[str, Any]:
    return {
        "id": o.id,
        "name": o.name,
        "slug": o.slug,
        "labels": o.labels(),
        "labels_override": o.labels_json or {},
        "coach_mode": o.coach_mode,
        "coach_mode_locked": o.coach_mode_locked,
        "coach_paused": o.coach_paused,
        "model_policy": o.model_policy,
        "pii_redaction": o.pii_redaction,
        "retention_days": o.retention_days,
        "legal_hold": o.legal_hold,
        "attack_version": o.attack_version,
        "attack_import_max_mb": attack_import_mb(get_settings()),  # the server's cap on the ATT&CK upload
        "internal_domains_max": MAX_INTERNAL_DOMAINS,  # the most internal DNS suffixes it keeps (SPEC 3.11)
        "allow_restricted_html_export": o.allow_restricted_html_export,
        "local_accounts": o.local_accounts,
        "next_steps_strip": o.next_steps_strip,  # the board's what's-next strip, for everyone
        "intel_lead_approves_urgent": o.intel_lead_approves_urgent,  # SPEC 2.9
        "allow_self_approval": o.allow_self_approval,  # SPEC 2.9
        "oidc_configured": oidc_configured(),  # local accounts can be turned off only when SSO works
        # the marking a close-out package is handled at: its records hold every version's material (SPEC 4.17)
        "close_out_marking": package_marking(db, o.id),
        "settings": o.settings_json or {},
        **archive_state(db, o),  # when the incident was archived read-only, and by whom (SPEC 2.20)
        "options": {
            "coach_modes": COACH_MODES,
            "model_policies": MODEL_POLICIES,
            "tlp": TLP_LEVELS,
            "scopes": API_SCOPES,
            "webhook_events": WEBHOOK_EVENTS,
            "roles": {"workspace": WORKSPACE_ROLES, "org": ORG_ROLES},
            "ioc_modes": list(IOC_MODES),
            "network_models": list(NETWORK_MODELS),
            "management_views": list(MANAGEMENT_VIEWS),
            "password_min_chars": MIN_PASSWORD_CHARS,  # a new password's least length (SPEC 6.4)
            # the Claude models an admin may choose, and the tasks with the model each asks by default
            "models": [{"id": m, "label": label} for m, label in MODEL_CHOICES.items()],
            "model_tasks": [
                {"task": t, "label": label, "default": default_model(t)} for t, label in MODEL_TASKS.items()
            ],
            # the coach's model allowance per person when an admin hasn't set it, and the most it may be
            "coach_allowance": {
                "per_hour": DEFAULT_PER_HOUR,
                "per_day": DEFAULT_PER_DAY,
                "max_per_hour": MAX_PER_HOUR,
                "max_per_day": MAX_PER_DAY,
            },
        },
    }


@router.get("/organization")
def get_org(p: Principal = Depends(admin), db: Session = Depends(get_db)) -> dict[str, Any]:
    """The organization's settings, with the choices each setting allows."""
    return _org_out(db, org_of(db, p))


@router.put("/organization")
@writable_when_archived
def put_org(body: OrgIn, p: Principal = Depends(admin), db: Session = Depends(get_db)) -> dict[str, Any]:
    """Change the organization's settings. Nothing is saved when any value is refused."""
    o = org_of(db, p)
    changes = body.model_dump(exclude_unset=True)
    management_view = o.management_view()
    apply_changes(db, o, body)
    # widening or narrowing what Management reads is recorded with both values (SPEC 3.12)
    view_change = {"management_view": {"from": management_view, "to": o.management_view()}}
    detail = view_change if o.management_view() != management_view else {}
    audit(
        db,
        p,
        "admin.organization.updated",
        target_type="organization",
        target_id=o.id,
        fields=sorted(changes),
        **detail,
    )
    db.commit()
    return _org_out(db, o)
