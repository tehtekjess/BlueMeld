"""What `/v1/me` (and a sign-in) returns: the caller, their organization, roles, teams, and the
front-end bundles they may open; and the person's own preferences, which `PATCH /v1/me` saves."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ..observables import custom as custom_types
from ..observables.internal_names import org_internal_domains
from ..serialize import iso
from .models import Organization, User, Workspace
from .pictures import picture_versions
from .principal import Principal


def apps_for(p: Principal) -> list[str]:
    """The front-end bundles the caller may open, in menu order."""
    apps: list[str] = []
    if p.workspace_ids():
        apps.append("investigator")
    if p.is_intel:
        apps.append("intel")
    if p.is_management:
        apps.append("management")
    if p.is_gold or p.executor_groups:
        apps.append("gold")
    if p.is_admin:
        apps.append("admin")
    return apps


class MeUser(TypedDict):
    """The caller's identity."""

    id: str
    name: str
    email: str | None
    tlp_clearance: str
    kind: str
    show_advanced_tools: bool  # the person's choice (PATCH /me); false for a service account


class MeOrg(TypedDict):
    """The caller's organization, with its display labels and coach settings."""

    id: str
    name: str
    slug: str
    labels: dict[str, str]
    coach_mode: str
    model_policy: str
    coach_paused: bool
    management_view: str  # what Management sees of the boards: reviewed | live (SPEC 3.12)
    intel_lead_approves_urgent: bool  # the Intel lead may approve an urgent action request (SPEC 2.9)
    allow_self_approval: bool  # whoever raised an action request may decide on it (SPEC 2.9)
    internal_domains: list[str]  # its DNS suffixes: a name under one is a machine (SPEC 3.11)
    archived_at: str | None  # when the incident was archived read-only; null while it is live (SPEC 2.20)


class MeWorkspace(TypedDict):
    """A workspace the caller belongs to, with their roles there."""

    id: str
    name: str
    slug: str
    code: str
    roles: list[str]


class ObservableTypeOut(TypedDict):
    """An observable type the tag menu offers (built-in or the organization's own)."""

    key: str
    label: str


class MeOut(TypedDict):
    """The signed-in caller: who they are, their organization, roles, teams and apps."""

    user: MeUser
    org: MeOrg
    roles: list[str]
    org_roles: list[str]
    workspaces: list[MeWorkspace]
    executor_groups: list[str]
    csrf_token: str | None
    apps: list[str]
    observable_types: list[ObservableTypeOut]
    # whose profile picture there is, with its version (SPEC 4.26); none for a service account, which
    # can't read them
    pictures: dict[str, str]


def me_dict(db: Session, p: Principal) -> MeOut:
    """The `/v1/me` body for the caller."""
    org = db.get(Organization, p.org_id)
    assert org is not None  # nosec B101  # a principal's organization exists (memberships cascade with it)
    ws_rows = db.scalars(select(Workspace).where(Workspace.id.in_(list(p.ws_roles)))).all() if p.ws_roles else []
    return {
        "user": {
            "id": p.id,
            "name": p.name,
            "email": p.email,
            "tlp_clearance": p.tlp_clearance,
            "kind": p.kind,
            "show_advanced_tools": _shows_advanced_tools(db, p),
        },
        "org": {
            "id": org.id,
            "name": org.name,
            "slug": org.slug,
            "labels": org.labels(),
            "coach_mode": org.coach_mode,
            "model_policy": org.model_policy,
            "coach_paused": org.coach_paused,
            "management_view": org.management_view(),
            "intel_lead_approves_urgent": org.intel_lead_approves_urgent,
            "allow_self_approval": org.allow_self_approval,
            "internal_domains": list(org_internal_domains(org)),
            "archived_at": iso(org.archived_at),
        },
        "roles": p.all_roles(),
        "org_roles": sorted(p.org_roles),
        "workspaces": [
            {"id": w.id, "name": w.name, "slug": w.slug, "code": w.code, "roles": sorted(p.ws_roles.get(w.id, []))}
            for w in sorted(ws_rows, key=lambda w: (w.name, w.slug))
        ],
        "executor_groups": sorted(p.executor_groups),
        "csrf_token": p.csrf_token,
        "apps": apps_for(p),
        "observable_types": [{"key": t.key, "label": t.label} for t in custom_types.for_org(db, p.org_id)],
        "pictures": picture_versions(db, p.org_id) if p.is_user else {},
    }


def _shows_advanced_tools(db: Session, p: Principal) -> bool:
    """The person's choice; a service account has no board to show, so no advanced tools."""
    user = db.get(User, p.id) if p.is_user else None
    return user is not None and user.show_advanced_tools


def save_preferences(db: Session, p: Principal, *, show_advanced_tools: bool | None) -> None:
    """Save the caller's own preferences; one that is None is left as it is. The caller is a person
    (`require_user`), and the caller commits. Not audited (SPEC 4.21): it changes only their own view."""
    user = db.get(User, p.id)
    assert user is not None  # nosec B101  # a signed-in person's row exists (sessions cascade with it)
    if show_advanced_tools is not None:
        user.show_advanced_tools = show_advanced_tools
