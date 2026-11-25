"""Plan routes: the top of a team's plan, its working theory and what the team knows (SPEC 2.21)."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..core.principal import Principal, current_principal
from ..db import get_db
from ..serialize import OkOut
from . import service
from .access import get_plan_workspace
from .views import KnownOut, PlanTopOut, TheoryOut, names_of, ser_known, ser_theory, ser_top

router = APIRouter(prefix="/v1", tags=["plan"])


@router.get("/workspaces/{ws_id}/plan")
def get_plan(ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> PlanTopOut:
    """The top of the team's plan: its working theory, a change waiting for approval, and what it knows."""
    ws = get_plan_workspace(db, p, ws_id)
    return ser_top(db, p, ws)


@router.get("/workspaces/{ws_id}/plan/theory/versions")
def theory_versions(
    ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[TheoryOut]:
    """The working theory and every earlier version, newest first."""
    ws = get_plan_workspace(db, p, ws_id)
    rows = service.versions(db, ws.id)
    names = names_of(db, rows, [])
    return [ser_theory(names, v) for v in rows]


class TheoryIn(BaseModel):
    text: str


@router.put("/workspaces/{ws_id}/plan/theory")
def write_theory(
    ws_id: str, body: TheoryIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> TheoryOut:
    """Write the working theory: Management and the Intel cell change it, anyone else on the team suggests a
    change for them to approve."""
    ws = get_plan_workspace(db, p, ws_id)
    v = service.write_theory(db, p, ws, body.text)
    db.commit()
    return ser_theory(names_of(db, [v], []), v)


@router.post("/workspaces/{ws_id}/plan/theory/suggestion/approve")
def approve_suggestion(
    ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> TheoryOut:
    """Approve the change waiting for approval: it becomes the working theory."""
    ws = get_plan_workspace(db, p, ws_id)
    v = service.decide(db, p, ws, approve=True)
    db.commit()
    return ser_theory(names_of(db, [v], []), v)


@router.post("/workspaces/{ws_id}/plan/theory/suggestion/decline")
def decline_suggestion(ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> OkOut:
    """Decline the change waiting for approval; the working theory stays as it is."""
    ws = get_plan_workspace(db, p, ws_id)
    service.decide(db, p, ws, approve=False)
    db.commit()
    return {"ok": True}


@router.post("/workspaces/{ws_id}/plan/theory/suggestion/withdraw")
def withdraw_suggestion(ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> OkOut:
    """Withdraw the change you suggested; the working theory stays as it is."""
    ws = get_plan_workspace(db, p, ws_id)
    service.withdraw(db, p, ws)
    db.commit()
    return {"ok": True}


class KnownIn(BaseModel):
    kind: str
    text: str
    source: str = ""


@router.post("/workspaces/{ws_id}/plan/known", status_code=201)
def add_known(
    ws_id: str, body: KnownIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> KnownOut:
    """Add a fact or an assumption to the team's plan."""
    ws = get_plan_workspace(db, p, ws_id)
    item = service.add_known(db, p, ws, kind=body.kind, text=body.text, source=body.source)
    db.commit()
    return ser_known(names_of(db, [], [item]), item)


class KnownPatchIn(BaseModel):
    text: str | None = None
    source: str | None = None
    ruled_out: bool | None = None


@router.patch("/workspaces/{ws_id}/plan/known/{known_id}")
def edit_known(
    ws_id: str,
    known_id: str,
    body: KnownPatchIn,
    *,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> KnownOut:
    """Change a fact or assumption: its words, its source, or whether an assumption is ruled out."""
    ws = get_plan_workspace(db, p, ws_id)
    item = service.get_known(db, ws, known_id)
    service.edit_known(db, p, item, text=body.text, source=body.source, ruled_out=body.ruled_out)
    db.commit()
    return ser_known(names_of(db, [], [item]), item)


@router.delete("/workspaces/{ws_id}/plan/known/{known_id}")
def remove_known(
    ws_id: str, known_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Take a fact or assumption off the team's plan."""
    ws = get_plan_workspace(db, p, ws_id)
    item = service.get_known(db, ws, known_id)
    service.remove_known(db, p, item)
    db.commit()
    return {"ok": True}
