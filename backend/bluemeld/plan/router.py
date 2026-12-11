"""Plan routes: the top of a team's plan, its working theory, what the team knows, and the requirements as the
team reads them (SPEC 2.21). What the plan lists under its top is in `routes/`."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..core.principal import Principal, current_principal
from ..db import get_db
from ..requirements import service as requirements
from ..requirements import suggestions
from ..requirements.views import PlanRequirementsOut, ser_for_plan, ser_suggestions
from ..serialize import OkOut
from . import service, suggested
from .access import get_plan_workspace
from .models import PlanHypothesis, PlanQuestion
from .routes import coach, export, hypotheses, links, questions
from .routes import rows as investigation_plans
from .routes import tactics
from .views import KnownOut, PlansWaitingOut, PlanTopOut, TheoryOut, names_of, ser_one_known, ser_theory, ser_top

router = APIRouter(prefix="/v1", tags=["plan"])
router.include_router(hypotheses.router)
router.include_router(questions.router)
router.include_router(tactics.router)
router.include_router(investigation_plans.router)
router.include_router(links.router)
router.include_router(export.router)
router.include_router(coach.router)


@router.get("/plans/waiting")
def plans_waiting(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> PlansWaitingOut:
    """The teams with something waiting for approval on their plan, by kind: what Management and the Intel cell
    decide."""
    return {
        "theory": service.teams_waiting(db, p),
        "hypotheses": suggested.teams_waiting(db, PlanHypothesis, p.org_id),
        "questions": suggested.teams_waiting(db, PlanQuestion, p.org_id),
    }


@router.get("/workspaces/{ws_id}/plan")
def get_plan(ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> PlanTopOut:
    """The top of the team's plan: its working theory, a change waiting for approval, and what it knows."""
    ws = get_plan_workspace(db, p, ws_id)
    return ser_top(db, p, ws)


@router.get("/workspaces/{ws_id}/plan/requirements")
def plan_requirements(
    ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> PlanRequirementsOut:
    """The incident's requirements as this team's plan shows them: the list in order, with why each matters and its
    answers for the incident and for this team; the suggestions waiting for approval; and what the reader may do."""
    ws = get_plan_workspace(db, p, ws_id)
    rows = requirements.on_list(db, ws.org_id)
    team = requirements.team_answers(db, ws.id, [r.id for r in rows])
    return {
        "requirements": ser_for_plan(db, rows, team),
        "suggestions": ser_suggestions(db, suggestions.waiting(db, ws.org_id)),
        "adds": requirements.adds(p),
        "answers": requirements.reads_answers(p),
    }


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
    return ser_one_known(db, item)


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
    service.edit_known(db, p, ws, item, wanted=service.KnownEdit(**body.model_dump()))
    db.commit()
    return ser_one_known(db, item)


@router.delete("/workspaces/{ws_id}/plan/known/{known_id}")
def remove_known(
    ws_id: str, known_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Take a fact or assumption off the team's plan."""
    ws = get_plan_workspace(db, p, ws_id)
    item = service.get_known(db, ws, known_id)
    service.remove_known(db, p, ws, item)
    db.commit()
    return {"ok": True}
