"""A person's roles in their organization: replacing them, and whether a set of them keeps the admin
role. The Users page's edits (`routes/users.py`) and the users CSV import (`csv_imports.py`) share these."""

from __future__ import annotations

from collections.abc import Mapping, Sequence

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..core.models import ORG_ROLES, WORKSPACE_ROLES, Membership, Role, User, Workspace


def _role_workspace(role: object, ws: object, ws_ids: set[str]) -> object:
    """The workspace a role is held in: one of `ws_ids` for a workspace role, none for the others."""
    if role in WORKSPACE_ROLES:
        if ws not in ws_ids:
            raise HTTPException(422, f"{role} needs a workspace")
        return ws
    if role in ORG_ROLES:
        return None
    raise HTTPException(422, f"{role} is not a BlueMeld role")


def set_roles(db: Session, org_id: str, u: User, roles: Sequence[Mapping[str, object]]) -> None:
    """Replace the user's roles; a workspace role needs one of the organization's workspaces.

    Raises:
        HTTPException: 422 for a role BlueMeld doesn't have, or a workspace role without one of
            the organization's workspaces.
    """
    ws_ids = {w.id for w in db.scalars(select(Workspace).where(Workspace.org_id == org_id)).all()}
    db.execute(delete(Membership).where(Membership.user_id == u.id))
    db.flush()
    seen: set[tuple[object, object]] = set()
    for r in roles:
        role = r.get("role")
        ws = _role_workspace(role, r.get("workspace_id") or None, ws_ids)
        if (role, ws) in seen:
            continue
        seen.add((role, ws))
        db.add(Membership(user_id=u.id, org_id=org_id, workspace_id=ws, role=role))


def keeps_admin(roles: Sequence[Mapping[str, object]]) -> bool:
    """Whether the roles include the admin's."""
    return any(r.get("role") == Role.ADMIN for r in roles)
