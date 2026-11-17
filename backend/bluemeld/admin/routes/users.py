"""Admin: people, their roles and clearance, and the CSV import."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ...core.audit import audit
from ...core.models import TLP, TLP_LEVELS, UNKNOWN_TLP_MESSAGE, Membership, User
from ...core.pictures import remove_picture
from ...core.principal import Principal, end_user_sessions, writable_when_archived
from ...core.scoping import not_found
from ...core.security import hash_password, password_problem
from ...db import get_db
from ...serialize import iso
from .. import csv_imports
from ..access import admin, csv_text
from ..roles import keeps_admin, set_roles

router = APIRouter(prefix="/v1/admin", tags=["admin"])

DEFAULT_CLEARANCE: Final = TLP.AMBER
NAME_AND_EMAIL: Final = "Name and email are required"
EMAIL_IN_USE: Final = "That email is already in use"


class UserRoleOut(TypedDict):
    """One role a user holds; `workspace_id` is set for workspace roles."""

    role: str
    workspace_id: str | None


class UserOut(TypedDict):
    """A person as the admin's user list shows them."""

    id: str
    display_name: str
    email: str
    active: bool
    tlp_clearance: str
    executor_groups: list[str]
    roles: list[UserRoleOut]
    sso: bool
    has_password: bool
    last_login_at: str | None


def _memberships(db: Session, user_ids: Sequence[str]) -> dict[str, list[Membership]]:
    """Each user's roles, organization roles first, then by workspace and role, in one query."""
    out: dict[str, list[Membership]] = {i: [] for i in user_ids}
    if not user_ids:
        return out
    for m in db.scalars(
        select(Membership)
        .where(Membership.user_id.in_(user_ids))
        .order_by(Membership.user_id, Membership.workspace_id.is_not(None), Membership.workspace_id, Membership.role)
    ).all():
        out[m.user_id].append(m)
    return out


def _user_out(db: Session, u: User, ms: Sequence[Membership] | None = None) -> UserOut:
    if ms is None:
        ms = _memberships(db, [u.id])[u.id]
    return {
        "id": u.id,
        "display_name": u.display_name,
        "email": u.email,
        "active": u.active,
        "tlp_clearance": u.tlp_clearance,
        "executor_groups": u.executor_groups or [],
        "roles": [{"role": m.role, "workspace_id": m.workspace_id} for m in ms],
        "sso": bool(u.idp_subject),
        "has_password": bool(u.password_hash),
        "last_login_at": iso(u.last_login_at),
    }


@router.get("/users")
def users(p: Principal = Depends(admin), db: Session = Depends(get_db)) -> list[UserOut]:
    """Everyone in the organization, by name."""
    people = db.scalars(select(User).where(User.org_id == p.org_id).order_by(User.display_name, User.id)).all()
    roles = _memberships(db, [u.id for u in people])
    return [_user_out(db, u, roles[u.id]) for u in people]


class UserIn(BaseModel):
    """A new person, or what to change about one; a missing field is left as it is."""

    display_name: str | None = None
    email: str | None = None
    password: str | None = None
    roles: list[dict[str, object]] | None = None  # [{role, workspace_id?}], checked by set_roles
    tlp_clearance: str | None = None
    executor_groups: list[str] | None = None
    active: bool | None = None


def _new_password_hash(password: str) -> str:
    """The hash of a new password that meets the policy (SPEC 6.4); 422 saying why otherwise."""
    problem = password_problem(password)
    if problem is not None:
        raise HTTPException(422, problem)
    return hash_password(password)


@router.post("/users", status_code=201)
@writable_when_archived
def create_user(body: UserIn, p: Principal = Depends(admin), db: Session = Depends(get_db)) -> UserOut:
    """Add a person with their roles; the email must be new to the organization, whatever its case
    and the spaces around it."""
    name, email = (body.display_name or "").strip(), (body.email or "").strip()
    if not email or not name:
        raise HTTPException(422, NAME_AND_EMAIL)
    if _email_taken(db, p.org_id, email):
        raise HTTPException(409, EMAIL_IN_USE)
    u = User(
        org_id=p.org_id,
        display_name=name,
        email=email,
        password_hash=_new_password_hash(body.password) if body.password else None,
        tlp_clearance=body.tlp_clearance if body.tlp_clearance in TLP_LEVELS else DEFAULT_CLEARANCE,
        executor_groups=body.executor_groups or [],
    )
    db.add(u)
    db.flush()
    set_roles(db, p.org_id, u, body.roles or [])
    audit(db, p, "admin.user.created", target_type="user", target_id=u.id, email=u.email)
    db.commit()
    return _user_out(db, u)


def _update_profile(db: Session, p: Principal, u: User, body: UserIn) -> None:
    """Name, email (unique in the organization), password and clearance. A name or email sent blank
    is refused, as on create. A new password signs the person out everywhere (but the admin's own
    session, when it is their own password)."""
    if body.display_name is not None:
        if not body.display_name.strip():
            raise HTTPException(422, NAME_AND_EMAIL)
        u.display_name = body.display_name.strip()
    if body.email is not None:
        email = body.email.strip()
        if not email:
            raise HTTPException(422, NAME_AND_EMAIL)
        if _email_taken(db, p.org_id, email, other_than=u.id):
            raise HTTPException(409, EMAIL_IN_USE)
        u.email = email
    if body.password:
        u.password_hash = _new_password_hash(body.password)
        end_user_sessions(db, u.id, keep=p.session_id)
    if body.tlp_clearance:
        if body.tlp_clearance not in TLP_LEVELS:
            raise HTTPException(422, UNKNOWN_TLP_MESSAGE)
        u.tlp_clearance = body.tlp_clearance


def _update_access(db: Session, p: Principal, u: User, body: UserIn) -> None:
    """Executor groups, active, and roles; an admin can neither deactivate nor demote themselves.
    Deactivating someone signs them out everywhere."""
    if body.executor_groups is not None:
        u.executor_groups = body.executor_groups
    if body.active is not None:
        if u.id == p.id and not body.active:
            raise HTTPException(422, "You cannot deactivate yourself")
        u.active = body.active
        if not body.active:
            end_user_sessions(db, u.id)
    if body.roles is not None:
        if u.id == p.id and not keeps_admin(body.roles):
            raise HTTPException(422, "You cannot remove your own admin role")
        set_roles(db, p.org_id, u, body.roles)


@router.patch("/users/{user_id}")
@writable_when_archived
def update_user(user_id: str, body: UserIn, p: Principal = Depends(admin), db: Session = Depends(get_db)) -> UserOut:
    """Change a person's details, access or roles. Nothing is saved when any value is refused."""
    u = db.get(User, user_id)
    if not u or u.org_id != p.org_id:
        raise not_found("The user was not found")
    _update_profile(db, p, u, body)
    _update_access(db, p, u, body)
    audit(
        db,
        p,
        "admin.user.updated",
        target_type="user",
        target_id=u.id,
        fields=sorted(body.model_dump(exclude_unset=True)),
    )
    db.commit()
    return _user_out(db, u)


@router.delete("/users/{user_id}/picture")
@writable_when_archived
def remove_user_picture(user_id: str, p: Principal = Depends(admin), db: Session = Depends(get_db)) -> dict[str, bool]:
    """Remove a person's profile picture (one that shouldn't be shown, SPEC 4.26), so their initials
    show again. Removing none is not an error."""
    u = db.get(User, user_id)
    if not u or u.org_id != p.org_id:
        raise not_found("The user was not found")
    remove_picture(db, p, u, "admin.user.picture_removed")
    db.commit()
    return {"ok": True}


def _email_taken(db: Session, org_id: str, email: str, *, other_than: str | None = None) -> bool:
    """Whether someone else in the organization has this email, ignoring case (and spaces stored around it)."""
    stmt = select(User.id).where(User.org_id == org_id, func.lower(func.trim(User.email)) == email.strip().lower())
    if other_than:
        stmt = stmt.where(User.id != other_than)
    return db.scalar(stmt) is not None


class ImportUsersOut(TypedDict):
    """What a user import did, and the rows (by line) it could not use."""

    created: int
    updated: int
    errors: list[str]


@router.post("/import/users")
@writable_when_archived
def import_users(
    file: UploadFile = File(...), p: Principal = Depends(admin), db: Session = Depends(get_db)
) -> ImportUsersOut:
    """CSV: email, display_name, password, roles, tlp_clearance, executor_groups
    (`csv_imports.import_users`). roles: `investigator@<workspace-slug>;lead@<workspace-slug>;intel;
    intel_lead;management;gold;admin`. A non-blank roles cell replaces an existing user's roles; a blank
    one leaves them alone. The importing admin's own row never removes their admin role, nor changes
    their password or clearance. A row whose password breaks the policy (SPEC 6.4) is skipped, and the
    errors say why; a file without an email column, or one that isn't UTF-8, is refused."""
    result = csv_imports.import_users(db, p, csv_text(file))
    audit(
        db,
        p,
        "admin.users.imported",
        target_type="organization",
        target_id=p.org_id,
        created=result.created,
        updated=result.updated,
        **({"admins": result.admins} if result.admins else {}),  # who it made an admin
    )
    db.commit()
    return {"created": result.created, "updated": result.updated, "errors": result.errors}
