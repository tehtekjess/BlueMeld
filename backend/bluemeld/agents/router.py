"""Coach triggers and rewrites; Intel-maintained libraries (question bank, data sources, canned
questions) and coach controls; the agent exchange log."""

from __future__ import annotations

from collections.abc import Sequence
from http import HTTPStatus
from typing import Any, Final

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session
from typing_extensions import TypedDict

from ..api_errors import error
from ..boards.models import Event, Investigation
from ..boards.service import require_on_board
from ..core.audit import audit
from ..core.models import Workspace
from ..core.principal import Principal, current_principal, org_of, require_user, writable_when_archived
from ..core.scoping import get_investigation, get_ttp_report, require
from ..db import get_db
from ..serialize import iso
from ..ttp.models import TTPReport
from .adapter import models_usable
from .coach import coach_refusal, request_coach
from .coach_status import CoachSource, CoachStatusOut, save_source
from .coach_status import status as coach_status
from .guard import GuardHit
from .models import (
    REWRITE_TARGETS,
    AgentMessage,
    AgentName,
    CannedQuestion,
    CoachTrigger,
    DataSource,
    QuestionBankItem,
    RewriteTarget,
)
from .placeholders import PLACEHOLDERS, unknown_placeholders

router = APIRouter(prefix="/v1", tags=["agents"])

# Asking the coach outright: refused when the board has reached its rate limit.
COACH_ERRORS: Final[dict[int | str, dict[str, Any]]] = {
    HTTPStatus.TOO_MANY_REQUESTS.value: error("The coach is rate limited on this board")
}

# How many recent coach answers the Intel cell's controls look through, and show.
RECENT_ANSWERS: Final = 200
MAX_GUARD_HITS_SHOWN: Final = 50
MAX_LOG_ROWS: Final = 1000
LOGGED_RESPONSE_CHARS: Final = 2000


class QueuedOut(TypedDict):
    queued: bool


class QuestionBankItemOut(TypedDict):
    id: int
    trigger_kind: str
    question: str
    tags: list[str]
    enabled: bool


class DataSourceOut(TypedDict):
    id: int
    platform: str
    data_category: str
    description: str
    notes: str
    enabled: bool


class CannedQuestionOut(TypedDict):
    id: int
    text: str
    tags: list[str]


class PausedOut(TypedDict):
    paused: bool


class GuardHitsOut(TypedDict):
    """One coach answer the output guard caught."""

    investigation_id: str | None
    trigger: str
    mode: str | None
    hits: list[GuardHit]
    status: str
    at: str


class CoachControlsOut(TypedDict):
    paused: bool
    mode: str
    model_policy: str
    by_status: dict[str, int]
    guard_hits: list[GuardHitsOut]


class AgentLogEntryOut(TypedDict):
    """One agent run in the exchange log; the response is cut to its first 2,000 characters."""

    id: int
    agent: str
    trigger: str
    mode: str | None
    model: str | None
    prompt_hash: str
    status: str
    guard_hits: list[GuardHit]
    regenerations: int
    error: str | None
    investigation_id: str | None
    workspace_name: str | None  # the team's, for a run on its plan (which names no investigation)
    created_at: str
    response: str
    reasons: list[str]  # why the question bank asked each question; none for a model's answer


class CoachIn(BaseModel):
    message: str | None = None
    reply_to_id: str | None = None


@router.post("/investigations/{inv_id}/coach", status_code=202, responses=COACH_ERRORS)
def ask_coach(
    inv_id: str,
    body: CoachIn = Body(default=CoachIn()),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> QueuedOut:
    """Ask the coach on the board (as @coach does). It answers on the board, as a coach card,
    replying to `reply_to_id` (a card on this board; 422 for one elsewhere).

    409 when the board is closed or the coach is paused; 429 when the board reached its rate
    limit."""
    inv = get_investigation(db, p, inv_id, "team")
    require_on_board(db, inv, reply_to_id=body.reply_to_id)
    request_coach(db, p, inv, CoachTrigger.ON_DEMAND, message=body.message, extra={"reply_to_id": body.reply_to_id})
    db.commit()
    return {"queued": True}


class CoachSourceIn(BaseModel):
    source: CoachSource


@router.get("/me/coach")
def my_coach(p: Principal = Depends(require_user), db: Session = Depends(get_db)) -> CoachStatusOut:
    """The caller's coach: whether it is still answering their last question (and until when that holds
    them), whether a model may answer, what they chose to have it answer from, and their model allowance."""
    return coach_status(db, org_of(db, p), p)


@router.put("/me/coach")
@writable_when_archived
def choose_coach_source(
    body: CoachSourceIn, p: Principal = Depends(require_user), db: Session = Depends(get_db)
) -> CoachStatusOut:
    """Choose what the caller's coach answers from: a model (when the policy allows one), or the question bank.
    A plain-language rewrite needs a model either way."""
    save_source(db, p, body.source)
    db.commit()
    return coach_status(db, org_of(db, p), p)


class RewriteIn(BaseModel):
    target: str  # RewriteTarget
    event_id: str | None = None
    ttp_report_id: str | None = None
    text: str | None = None


@router.post("/investigations/{inv_id}/coach/rewrite", status_code=202, responses=COACH_ERRORS)
def rewrite(
    inv_id: str, body: RewriteIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> QueuedOut:
    """Ask the coach to rewrite text in plain language for management. The draft arrives on the
    board as a coach card, with indicator values removed.

    422 for an unknown target, or an event or TTP report not on this board; 409 when the board is
    closed or the coach paused (429 rate limited), then when no model can answer under the
    organization's model policy (off, or local without a local model)."""
    inv = get_investigation(db, p, inv_id, "team")
    _check_rewrite_target(db, inv, body)
    org = org_of(db, p)
    refusal = coach_refusal(db, inv, org)
    if refusal is not None:
        raise refusal
    if not models_usable(org.model_policy):
        raise HTTPException(
            HTTPStatus.CONFLICT, "The plain-language rewrite needs a model; this organization's model policy is off"
        )
    request_coach(
        db,
        p,
        inv,
        CoachTrigger.REWRITE,
        extra={
            "target": body.target,
            "event_id": body.event_id,
            "ttp_report_id": body.ttp_report_id,
            "text": body.text,
        },
    )
    db.commit()
    return {"queued": True}


def _check_rewrite_target(db: Session, inv: Investigation, body: RewriteIn) -> None:
    """Refuse (422) an unknown target, or an event or TTP report that isn't on the board."""
    if body.target not in REWRITE_TARGETS:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, f"The rewrite target must be one of {', '.join(REWRITE_TARGETS)}"
        )
    if body.target == RewriteTarget.EVENT:
        ev = db.get(Event, body.event_id or "")
        if not ev or ev.investigation_id != inv.id:
            raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That event is not on this board")
    if body.target == RewriteTarget.TTP_MANAGEMENT_TEXT:
        t = db.get(TTPReport, body.ttp_report_id or "")
        if not t or t.investigation_id != inv.id:
            raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That TTP report is not on this board")


@router.post("/ttp-reports/{ttp_id}/coach-review", status_code=202)
def coach_review(ttp_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> QueuedOut:
    """The coach reads a TTP draft against the rubric and its template (offline: the template's
    open items as questions). Like the other automatic triggers it is skipped on a closed board,
    while the coach is paused, or at the rate limit: `queued` says whether it was queued."""
    t = get_ttp_report(db, p, ttp_id, "team")
    inv = db.get(Investigation, t.investigation_id)
    assert inv is not None  # nosec B101  # a TTP report's board outlives the report
    queued = request_coach(db, p, inv, CoachTrigger.REVIEW, extra={"ttp_report_id": t.id})
    db.commit()
    return {"queued": queued}


# ---- Intel libraries ----------------------------------------------------------------------


def _intel(p: Principal) -> None:
    require(p.is_intel, "Only the Intel cell can do this")


@router.get("/intel/question-bank")
def get_qb(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[QuestionBankItemOut]:
    """The organization's question bank, which the coach asks from (Intel cell and admins)."""
    require(p.is_intel or p.is_admin, "Only the Intel cell can do this")
    return [
        {"id": q.id, "trigger_kind": q.trigger_kind, "question": q.question, "tags": q.tags, "enabled": q.enabled}
        for q in db.scalars(
            select(QuestionBankItem)
            .where(QuestionBankItem.org_id == p.org_id)
            .order_by(QuestionBankItem.trigger_kind, QuestionBankItem.id)
        ).all()
    ]


def _check_placeholders(items: list[dict[str, Any]]) -> None:
    """Refuse (422) the first question naming a placeholder the coach can't fill."""
    for it in items:
        unknown = unknown_placeholders(str(it.get("question") or ""))
        if unknown:
            known = ", ".join(f"{{{name}}}" for name in PLACEHOLDERS)
            raise HTTPException(
                HTTPStatus.UNPROCESSABLE_ENTITY,
                f"The coach can't fill {{{unknown[0]}}} in \"{str(it['question']).strip()[:80]}\". It fills {known}",
            )


class QBIn(BaseModel):
    items: list[dict[str, Any]]  # rows as the library editor sends them; checked field by field below


@router.put("/intel/question-bank")
def put_qb(
    body: QBIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[QuestionBankItemOut]:
    """Replace the question bank (Intel cell). Rows without a question or a kind are dropped; a question
    naming a placeholder the coach can't fill is refused (422), and nothing is saved."""
    _intel(p)
    _check_placeholders(body.items)
    db.execute(delete(QuestionBankItem).where(QuestionBankItem.org_id == p.org_id))
    for it in body.items:
        if (it.get("question") or "").strip() and (it.get("trigger_kind") or "").strip():
            db.add(
                QuestionBankItem(
                    org_id=p.org_id,
                    trigger_kind=it["trigger_kind"].strip(),
                    question=it["question"].strip(),
                    tags=it.get("tags") or [],
                    enabled=it.get("enabled", True),
                )
            )
    audit(db, p, "question_bank.updated", target_type="organization", target_id=p.org_id, count=len(body.items))
    db.commit()
    return get_qb(p, db)


@router.get("/intel/data-sources")
def get_ds(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[DataSourceOut]:
    """The data-source catalog: the platforms the coach may point to (Intel cell and admins)."""
    require(p.is_intel or p.is_admin, "Only the Intel cell can do this")
    return [
        {
            "id": d.id,
            "platform": d.platform,
            "data_category": d.data_category,
            "description": d.description,
            "notes": d.notes,
            "enabled": d.enabled,
        }
        for d in db.scalars(
            select(DataSource).where(DataSource.org_id == p.org_id).order_by(DataSource.platform, DataSource.id)
        ).all()
    ]


@router.put("/intel/data-sources")
def put_ds(body: QBIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[DataSourceOut]:
    """Replace the data-source catalog (Intel cell). Rows without a platform or a category are dropped."""
    _intel(p)
    db.execute(delete(DataSource).where(DataSource.org_id == p.org_id))
    for it in body.items:
        if (it.get("platform") or "").strip() and (it.get("data_category") or "").strip():
            db.add(
                DataSource(
                    org_id=p.org_id,
                    platform=it["platform"].strip(),
                    data_category=it["data_category"].strip(),
                    description=it.get("description", ""),
                    notes=it.get("notes", ""),
                    enabled=it.get("enabled", True),
                )
            )
    audit(db, p, "data_sources.updated", target_type="organization", target_id=p.org_id, count=len(body.items))
    db.commit()
    return get_ds(p, db)


@router.get("/intel/canned-questions")
def get_canned(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> list[CannedQuestionOut]:
    """The Intel cell's canned questions."""
    _intel(p)
    return [
        {"id": c.id, "text": c.text, "tags": c.tags}
        for c in db.scalars(
            select(CannedQuestion).where(CannedQuestion.org_id == p.org_id).order_by(CannedQuestion.id)
        ).all()
    ]


@router.put("/intel/canned-questions")
def put_canned(
    body: QBIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[CannedQuestionOut]:
    """Replace the canned questions (Intel cell). Rows without text are dropped."""
    _intel(p)
    db.execute(delete(CannedQuestion).where(CannedQuestion.org_id == p.org_id))
    for it in body.items:
        if (it.get("text") or "").strip():
            db.add(CannedQuestion(org_id=p.org_id, text=it["text"].strip(), tags=it.get("tags") or []))
    db.commit()
    return get_canned(p, db)


class PauseIn(BaseModel):
    paused: bool


@router.post("/intel/coach-controls/pause")
def pause_coach(body: PauseIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> PausedOut:
    """Pause or resume the coach for the whole organization (Intel cell)."""
    _intel(p)
    org = org_of(db, p)
    org.coach_paused = body.paused
    audit(db, p, "coach.paused" if body.paused else "coach.resumed", target_type="organization", target_id=org.id)
    db.commit()
    return {"paused": org.coach_paused}


@router.get("/intel/coach-controls")
def coach_controls(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> CoachControlsOut:
    """The coach's state for the Intel cell: paused or not, the mode and model policy, runs by
    status, and the latest answers the output guard caught."""
    _intel(p)
    org = org_of(db, p)
    hits = db.scalars(
        select(AgentMessage)
        .where(AgentMessage.org_id == p.org_id, AgentMessage.agent == AgentName.COACH)
        .order_by(AgentMessage.created_at.desc(), AgentMessage.id.desc())
        .limit(RECENT_ANSWERS)
    ).all()
    by_status = dict(
        db.execute(
            select(AgentMessage.status, func.count())
            .where(AgentMessage.org_id == p.org_id, AgentMessage.agent == AgentName.COACH)
            .group_by(AgentMessage.status)
        )
        .tuples()
        .all()
    )
    caught: list[GuardHitsOut] = [
        {
            "investigation_id": m.investigation_id,
            "trigger": m.trigger,
            "mode": m.mode,
            "hits": m.guard_hits,
            "status": m.status,
            "at": iso(m.created_at),
        }
        for m in hits
        if m.guard_hits
    ]
    return {
        "paused": org.coach_paused,
        "mode": org.coach_mode,
        "model_policy": org.model_policy,
        "by_status": by_status,
        "guard_hits": caught[:MAX_GUARD_HITS_SHOWN],
    }


@router.get("/admin/agent-log")
def agent_log(
    agent: str | None = None,
    limit: int = Query(200, ge=1),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> list[AgentLogEntryOut]:
    """The exchange log, newest first (admins): every agent run, or one agent's (`agent`), up to
    `limit` rows (at most 1,000)."""
    require(p.is_admin, "Only an administrator can do this")
    stmt = select(AgentMessage).where(AgentMessage.org_id == p.org_id)
    if agent:
        stmt = stmt.where(AgentMessage.agent == agent)
    rows = db.scalars(
        stmt.order_by(AgentMessage.created_at.desc(), AgentMessage.id.desc()).limit(min(limit, MAX_LOG_ROWS))
    ).all()
    teams = _plan_teams(db, rows)
    return [
        {
            "id": m.id,
            "agent": m.agent,
            "trigger": m.trigger,
            "mode": m.mode,
            "model": m.model,
            "prompt_hash": m.prompt_hash,
            "status": m.status,
            "guard_hits": m.guard_hits,
            "regenerations": m.regenerations,
            "error": m.error,
            "investigation_id": m.investigation_id,
            "workspace_name": teams.get(m.workspace_id or "") if m.investigation_id is None else None,
            "created_at": iso(m.created_at),
            "response": m.response[:LOGGED_RESPONSE_CHARS],
            "reasons": list(m.reasons or []),
        }
        for m in rows
    ]


def _plan_teams(db: Session, rows: Sequence[AgentMessage]) -> dict[str, str]:
    """The names of the teams whose plans the coach ran on in `rows` (a run on a plan names its workspace and no
    investigation), by workspace id."""
    ids = {m.workspace_id for m in rows if m.investigation_id is None and m.workspace_id}
    if not ids:
        return {}
    return dict(db.execute(select(Workspace.id, Workspace.name).where(Workspace.id.in_(ids))).tuples().all())
