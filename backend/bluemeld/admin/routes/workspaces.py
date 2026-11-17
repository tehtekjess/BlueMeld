"""Admin: workspaces (teams), their codes, and the CSV import."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see serialize.py).
from typing_extensions import TypedDict

from ...core import teams
from ...core.audit import audit
from ...core.models import COACH_MODES, Membership, Workspace
from ...core.principal import Principal
from ...core.scoping import not_found
from ...db import get_db
from ...ttp.models import TTPReport
from ..access import admin, csv_text, slugify
from ..csv_imports import import_teams

router = APIRouter(prefix="/v1/admin", tags=["admin"])

# A workspace as the admin's list shows it, with counts.
WorkspaceRow = dict[str, str | int | None]


class WorkspaceIn(BaseModel):
    """A new workspace, or what to change about one; a missing field is left as it is."""

    name: str | None = None
    slug: str | None = None
    code: str | None = None  # the prefix on the team's report keys; derived from the slug when omitted
    coach_mode: str | None = None


def _coach_mode(value: str) -> str | None:
    """A workspace's coach-mode override: one of the modes, or none for an empty value.

    Raises:
        HTTPException: 422 for any other value (it used to clear the override silently).
    """
    if not value:
        return None
    if value not in COACH_MODES:
        raise HTTPException(422, f"The coach mode must be one of {', '.join(COACH_MODES)}, or empty for none")
    return value


def _ws_out(w: Workspace, **extra: int) -> WorkspaceRow:
    return {"id": w.id, "name": w.name, "slug": w.slug, "code": w.code, "coach_mode": w.coach_mode, **extra}


@router.get("/workspaces")
def workspaces(p: Principal = Depends(admin), db: Session = Depends(get_db)) -> list[WorkspaceRow]:
    """Every workspace, by name, with how many people and TTP reports it has."""
    rows = db.scalars(
        select(Workspace).where(Workspace.org_id == p.org_id).order_by(Workspace.name, Workspace.slug)
    ).all()
    # people, not membership rows: a user can hold two roles (investigator and lead) in one workspace
    counts = dict(
        db.execute(
            select(Membership.workspace_id, func.count(func.distinct(Membership.user_id)))
            .where(Membership.org_id == p.org_id, Membership.workspace_id.is_not(None))
            .group_by(Membership.workspace_id)
        )
        .tuples()
        .all()
    )
    reports = dict(
        db.execute(
            select(TTPReport.workspace_id, func.count())
            .where(TTPReport.org_id == p.org_id)
            .group_by(TTPReport.workspace_id)
        )
        .tuples()
        .all()
    )
    return [_ws_out(w, members=counts.get(w.id, 0), reports=reports.get(w.id, 0)) for w in rows]


@router.post("/workspaces", status_code=201)
def create_workspace(body: WorkspaceIn, p: Principal = Depends(admin), db: Session = Depends(get_db)) -> WorkspaceRow:
    """Add a workspace. Its code is checked, or derived from the slug when none is given."""
    if not body.name:
        raise HTTPException(422, "Give the workspace a name")
    slug = slugify(body.slug or body.name)
    if db.scalar(select(Workspace).where(Workspace.org_id == p.org_id, Workspace.slug == slug)):
        raise HTTPException(409, "Another workspace already uses that slug")
    code = (
        teams.check_code(db, p.org_id, body.code) if body.code is not None else teams.suggest_code(db, p.org_id, slug)
    )
    w = Workspace(
        org_id=p.org_id,
        name=body.name,
        slug=slug,
        code=code,
        coach_mode=_coach_mode(body.coach_mode or ""),
    )
    db.add(w)
    db.flush()
    audit(db, p, "admin.workspace.created", target_type="workspace", target_id=w.id, name=w.name, code=w.code)
    db.commit()
    return _ws_out(w, members=0, reports=0)


def _code_fixed(w: Workspace, reports: int) -> HTTPException:
    plural = "s" if reports != 1 else ""
    return HTTPException(
        409,
        f"{w.code} is already on {reports} report{plural}; a team's code can't change once it has filed a report",
    )


@router.patch("/workspaces/{ws_id}")
def update_workspace(
    ws_id: str, body: WorkspaceIn, p: Principal = Depends(admin), db: Session = Depends(get_db)
) -> WorkspaceRow:
    """Rename a workspace, set its coach mode, or change its code (only before its first report)."""
    w = db.get(Workspace, ws_id)
    if not w or w.org_id != p.org_id:
        raise not_found("The workspace was not found")
    if body.name:
        w.name = body.name
    if body.coach_mode is not None:
        w.coach_mode = _coach_mode(body.coach_mode)
    reports = teams.report_count(db, w.id)
    changed: dict[str, list[str]] = {}
    if body.code is not None and teams.normalize_code(body.code) != w.code:
        if reports:
            raise _code_fixed(w, reports)
        changed = {"code": [w.code, teams.check_code(db, p.org_id, body.code, ws_id=w.id)]}
        w.code = changed["code"][1]
    audit(db, p, "admin.workspace.updated", target_type="workspace", target_id=w.id, **changed)
    db.commit()
    return _ws_out(w, reports=reports)


class ImportTeamsOut(TypedDict):
    """What a teams import did, and the rows (by line) it skipped."""

    created: int
    skipped: list[str]


@router.post("/import/workspaces")
def import_workspaces(
    file: UploadFile = File(...), p: Principal = Depends(admin), db: Session = Depends(get_db)
) -> ImportTeamsOut:
    """CSV: name, slug, code (`csv_imports.import_teams`). Rows without a name, or whose slug is
    taken, are skipped and listed; a bad code, a file without a name column, or one that isn't UTF-8,
    refuses the file."""
    result = import_teams(db, p.org_id, csv_text(file))
    audit(db, p, "admin.workspaces.imported", target_type="organization", target_id=p.org_id, created=result.created)
    db.commit()
    return {"created": result.created, "skipped": result.skipped}
