"""Link chart routes: the chart, pinned positions, suggested links, campaigns, and questions.
The chart and campaigns are the team's own: members change them, and Intel reads the chart of
every workspace. Questions are for the team and the Fusion cell: Intel reads and answers them in
every workspace."""

from __future__ import annotations

import math
from http import HTTPStatus
from typing import Any, Final

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from typing_extensions import TypedDict

from ..boards import service as board_service
from ..boards.models import Investigation
from ..core.audit import audit
from ..core.models import AccessMode, Workspace
from ..core.principal import Principal, current_principal, org_of
from ..core.scoping import get_investigation, get_workspace, investigation_clause, not_found, require
from ..db import UTCTime, get_db, utcnow
from ..observables.models import Observable
from ..realtime import publish
from ..reports import replays
from ..reports.keyframes import workspace_keyframes
from ..serialize import OkOut, names_for
from ..ttp.models import ThreatActor
from . import campaigns as camp
from . import questions as qs
from .groups import GROUP_ID_PREFIX
from .models import Campaign, CampaignConfidence, ChartPosition, Question, QuestionAnchor, SuggestionDismissal
from .serialize import ser_actor, ser_campaign
from .service import build_chart, group_for_campaign
from .shapes import CampaignOut, Chart, PersonOut, QuestionOut, ReturnedReviewOut

router = APIRouter(prefix="/v1", tags=["link chart"])

# Node id prefixes on the chart: boards, observables, and named campaigns.
BOARD_PREFIX: Final = "inv_"
OBSERVABLE_PREFIX: Final = "obs_"
CAMPAIGN_PREFIX: Final = "cmp_"
# The most positions one request may pin or release.
MAX_POSITIONS: Final = 2000
MAX_NODE_ID_CHARS: Final = 40
BAD_POSITION: Final = "A position's x and y must be finite numbers"
MAX_INTEL_QUESTIONS: Final = 500


def coordinate(value: object, default: float) -> float:
    """A pinned position's x or y from the untyped body (`default` when it is missing).

    Raises:
        HTTPException: 422 for anything but a finite number (`"nan"` and `"inf"` included).
    """
    raw = default if value is None else value
    if not isinstance(raw, (int, float, str)):
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, BAD_POSITION)
    try:
        number = float(raw)
    except ValueError as e:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, BAD_POSITION) from e
    if not math.isfinite(number):
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, BAD_POSITION)
    return number


class QuestionTeamOut(TypedDict):
    id: str
    name: str


class QuestionPeopleOut(TypedDict):
    team: QuestionTeamOut
    people: list[PersonOut]


# ---- the chart --------------------------------------------------------------------------


@router.get("/workspaces/{ws_id}/chart")
def get_chart(
    ws_id: str,
    at: UTCTime | None = Query(None),
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> Chart:
    """The team's link chart, now or as it stood at `at`: for its members, and read-only for Intel."""
    ws = get_workspace(db, p, ws_id, AccessMode.READ if p.is_intel else AccessMode.MEMBER)
    return build_chart(db, ws, at)


class ChartPositionsIn(BaseModel):
    positions: list[dict[str, Any]] = []  # [{node_id, x, y}]: pinned where a person put them
    unpin: list[str] = []


def _node_ok(db: Session, ws: Workspace, node_id: str) -> bool:
    """Whether the node is one of the team's boards, observables, campaigns, or unnamed groups."""
    if node_id.startswith(BOARD_PREFIX):
        inv = db.get(Investigation, node_id)
        return bool(inv and inv.workspace_id == ws.id)
    if node_id.startswith(OBSERVABLE_PREFIX):
        o = db.get(Observable, node_id)
        return bool(o and o.workspace_id == ws.id)
    if node_id.startswith(CAMPAIGN_PREFIX):
        c = db.get(Campaign, node_id)
        return bool(c and c.workspace_id == ws.id)
    if node_id.startswith(GROUP_ID_PREFIX):  # an unnamed group, named after its first board
        return _node_ok(db, ws, node_id.removeprefix(GROUP_ID_PREFIX))
    return False


@router.put("/workspaces/{ws_id}/chart/positions")
def put_positions(
    ws_id: str, body: ChartPositionsIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Pin nodes where a person put them, and release others (`unpin`). Nodes that aren't the
    team's are ignored."""
    ws = get_workspace(db, p, ws_id, "member")
    for item in body.positions[:MAX_POSITIONS]:
        nid = str(item.get("node_id", ""))[:MAX_NODE_ID_CHARS]
        if not _node_ok(db, ws, nid):
            continue
        row = db.get(ChartPosition, (ws.id, nid)) or ChartPosition(workspace_id=ws.id, node_id=nid, x=0, y=0)
        row.x, row.y = coordinate(item.get("x"), 0), coordinate(item.get("y"), 0)
        row.updated_by, row.updated_at = p.id, utcnow()
        db.add(row)
    if body.unpin:
        db.execute(
            delete(ChartPosition).where(
                ChartPosition.workspace_id == ws.id, ChartPosition.node_id.in_(body.unpin[:MAX_POSITIONS])
            )
        )
    publish(db, f"ws:{ws.id}", "chart_positions", by=p.id)
    db.commit()
    return {"ok": True}


@router.post("/workspaces/{ws_id}/chart/positions/reset")
def reset_positions(ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> OkOut:
    """Release every pinned node so the chart lays itself out again."""
    ws = get_workspace(db, p, ws_id, "member")
    db.execute(delete(ChartPosition).where(ChartPosition.workspace_id == ws.id))
    audit(db, p, "chart.layout_reset", target_type="workspace", target_id=ws.id)
    publish(db, f"ws:{ws.id}", "chart_positions", by=p.id)
    db.commit()
    return {"ok": True}


class LinkSuggestionIn(BaseModel):
    investigation_id: str
    observable_id: str


def _suggestion(db: Session, p: Principal, ws: Workspace, body: LinkSuggestionIn) -> tuple[Investigation, Observable]:
    inv = get_investigation(db, p, body.investigation_id, "team")
    o = db.get(Observable, body.observable_id)
    if inv.workspace_id != ws.id or not o or o.workspace_id != ws.id:
        raise not_found("The board or observable was not found")
    return inv, o


@router.post("/workspaces/{ws_id}/chart/suggestions/accept")
def accept_suggestion(
    ws_id: str, body: LinkSuggestionIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Tag the observable on the board, which links the board on the chart."""
    ws = get_workspace(db, p, ws_id, "member")
    inv, o = _suggestion(db, p, ws, body)
    board_service.confirm_observable(db, p, inv, type_=o.type, value=o.value, subtype=o.subtype, mark="observed")
    audit(db, p, "chart.suggestion_accepted", target_type="investigation", target_id=inv.id, observable_id=o.id)
    publish(db, f"ws:{ws.id}", "chart", by=p.id)
    db.commit()
    return {"ok": True}


@router.post("/workspaces/{ws_id}/chart/suggestions/dismiss")
def dismiss_suggestion(
    ws_id: str, body: LinkSuggestionIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Dismiss a suggested link; it doesn't come back."""
    ws = get_workspace(db, p, ws_id, "member")
    inv, o = _suggestion(db, p, ws, body)
    if not db.get(SuggestionDismissal, (inv.id, o.id)):
        db.add(SuggestionDismissal(investigation_id=inv.id, observable_id=o.id, workspace_id=ws.id, dismissed_by=p.id))
    audit(db, p, "chart.suggestion_dismissed", target_type="investigation", target_id=inv.id, observable_id=o.id)
    publish(db, f"ws:{ws.id}", "chart", by=p.id)
    db.commit()
    return {"ok": True}


# ---- campaigns ----------------------------------------------------------------------------


def get_campaign(db: Session, p: Principal, cid: str) -> Campaign:
    """A campaign of one of the person's teams, or any team's for the Intel cell, which writes
    campaigns and their theories on a team's mind map too (SPEC 4.8); 404 otherwise."""
    c = db.get(Campaign, cid)
    if not c or c.org_id != p.org_id or not (p.in_workspace(c.workspace_id) or p.is_intel):
        raise not_found("The campaign was not found")
    return c


def _campaign_out(db: Session, c: Campaign) -> CampaignOut:
    a = db.get(ThreatActor, c.threat_actor_id) if c.threat_actor_id else None
    return ser_campaign(c, {a.id: ser_actor(a)} if a else {}, names=names_for(db, [c.created_by, c.theory_by]))


class CampaignIn(BaseModel):
    name: str | None = None
    board_ids: list[str] = []
    confidence: str | None = None
    threat_actor_id: str | None = None
    theory_mode: str | None = None
    theory_text: str | None = None
    status: str | None = None
    draft: bool = False


@router.post("/workspaces/{ws_id}/campaigns", status_code=201)
def create_campaign(
    ws_id: str, body: CampaignIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CampaignOut:
    """Name a connected group of boards: it becomes a candidate campaign. The team does it, and the
    Intel cell, on any team's mind map."""
    ws = get_workspace(db, p, ws_id, AccessMode.READ if p.is_intel else AccessMode.MEMBER)
    c = camp.create(
        db,
        p,
        ws,
        camp.NewCampaign(
            name=body.name or "",
            board_ids=body.board_ids,
            confidence=body.confidence or CampaignConfidence.SUSPECTED,
            threat_actor_id=body.threat_actor_id,
            theory_text=body.theory_text or "",
        ),
    )
    if body.draft:
        camp.request_draft(db, p, c)
    db.commit()
    return _campaign_out(db, c)


@router.patch("/campaigns/{campaign_id}")
def patch_campaign(
    campaign_id: str, body: CampaignIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CampaignOut:
    """Change the fields sent: name, confidence, suspected actor (null clears it), theory mode,
    theory text (which makes the theory the team's own), or status (open or closed)."""
    c = get_campaign(db, p, campaign_id)
    camp.update(db, p, c, body.model_dump(exclude_unset=True, exclude={"board_ids", "draft"}))
    db.commit()
    return _campaign_out(db, c)


@router.post("/campaigns/{campaign_id}/draft")
def draft_campaign(
    campaign_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> CampaignOut:
    """Redraft the theory from the campaign's boards (the assistant, or an outline without a model)."""
    c = get_campaign(db, p, campaign_id)
    camp.request_draft(db, p, c)
    db.commit()
    return _campaign_out(db, c)


@router.delete("/campaigns/{campaign_id}")
def delete_campaign(
    campaign_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """Forget the name and theory; the boards stay connected on the chart as an unnamed group."""
    c = get_campaign(db, p, campaign_id)
    ws_id = c.workspace_id
    for q in db.scalars(
        select(Question).where(Question.anchor_kind == QuestionAnchor.CAMPAIGN, Question.anchor_id == c.id)
    ).all():
        qs.announce(db, q)  # its questions go with it
        db.delete(q)
    db.delete(c)
    audit(db, p, "campaign.deleted", target_type="campaign", target_id=campaign_id)
    publish(db, f"ws:{ws_id}", "chart", by=p.id)
    db.commit()
    return {"ok": True}


@router.get("/campaigns/{campaign_id}/replay")
def campaign_replay(
    campaign_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """The campaign's boards played in order on the network map."""
    c = get_campaign(db, p, campaign_id)
    g = group_for_campaign(db, c)
    ids = g["board_ids"] if g else list(c.board_ids or [])
    invs = list(
        db.scalars(
            select(Investigation).where(
                Investigation.id.in_(ids), Investigation.workspace_id == c.workspace_id, investigation_clause(p)
            )
        ).all()
    )
    org = org_of(db, p)
    timeline, boards = replays.timeline_for(db, invs)
    return workspace_keyframes(
        db,
        c.workspace_id,
        timeline,
        scope={"kind": "campaign", "id": c.id},
        cluster_window_s=org.setting("replay_cluster_window_s"),
        boards=boards,
        evidence_captions=replays.captions_for(db, invs),
        draft=True,
        audience="team",
    )


# ---- questions ----------------------------------------------------------------------------


def _ws_for_questions(db: Session, p: Principal, ws_id: str) -> Workspace:
    """A workspace whose questions the person may use: its team, or Intel; 404 otherwise."""
    ws = db.get(Workspace, ws_id)
    if not ws or ws.org_id != p.org_id or not qs.can_use(p, ws.id):
        raise not_found("The workspace was not found")
    return ws


@router.get("/workspaces/{ws_id}/questions")
def list_questions(
    ws_id: str, status: str | None = None, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[QuestionOut]:
    """The team's questions, newest first; optionally only those with `status`."""
    ws = _ws_for_questions(db, p, ws_id)
    q = select(Question).where(Question.workspace_id == ws.id).order_by(Question.created_at.desc(), Question.id.desc())
    if status:
        q = q.where(Question.status == status)
    return qs.ser_questions(db, list(db.scalars(q).all()))


@router.get("/workspaces/{ws_id}/questions/people")
def question_people(
    ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> QuestionPeopleOut:
    """Who a question can be for: the team's members and the Fusion cell."""
    ws = _ws_for_questions(db, p, ws_id)
    return {"team": {"id": ws.id, "name": ws.name}, "people": qs.people(db, ws)}


@router.get("/workspaces/{ws_id}/questions/returned")
def returned_questions(
    ws_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[ReturnedReviewOut]:
    """Questions that came back on this team's returned TTP reports."""
    ws = _ws_for_questions(db, p, ws_id)
    return qs.returned(db, ws)


class QuestionIn(BaseModel):
    anchor_kind: str
    anchor_id: str
    text: str
    for_kind: str = "team"
    for_user_id: str | None = None
    review_id: str | None = None
    requirement_id: str | None = None


@router.post("/workspaces/{ws_id}/questions", status_code=201)
def ask_question(
    ws_id: str, body: QuestionIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> QuestionOut:
    """Ask a question about a board, an observable, or a campaign, for one person, the team, or
    the Fusion cell; `review_id` adds a question a reviewer sent back, and `requirement_id` files it
    under a requirement."""
    ws = _ws_for_questions(db, p, ws_id)
    q = qs.create(db, p, ws, body.model_dump())
    db.commit()
    return qs.ser_questions(db, [q])[0]


class AnswerIn(BaseModel):
    status: str = "answered"  # answered | cant
    answer: str = ""
    evidence_ids: list[str] = []


@router.post("/questions/{question_id}/answer")
def answer_question(
    question_id: str, body: AnswerIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> QuestionOut:
    """Answer a question, or say why it can't be answered, citing evidence from the team's boards."""
    q = qs.get_question(db, p, question_id)
    qs.answer(db, p, q, status=body.status, text=body.answer, evidence_ids=body.evidence_ids)
    db.commit()
    return qs.ser_questions(db, [q])[0]


@router.post("/questions/{question_id}/reopen")
def reopen_question(
    question_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> QuestionOut:
    """Open an answered question again."""
    q = qs.get_question(db, p, question_id)
    qs.reopen(db, p, q)
    db.commit()
    return qs.ser_questions(db, [q])[0]


@router.delete("/questions/{question_id}")
def delete_question(
    question_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> OkOut:
    """The person who asked, or the team's lead, can take a question back."""
    q = qs.get_question(db, p, question_id)
    require(
        q.asked_by == p.id or p.is_lead(q.workspace_id),
        "Only the person who asked, or the team lead, can remove a question",
    )
    qs.announce(db, q)
    db.delete(q)
    audit(db, p, "question.removed", target_type="question", target_id=question_id)
    db.commit()
    return {"ok": True}


class TeamsQuestionIn(BaseModel):
    """A question the Intel cell asks several teams at once: those named, or all of them."""

    text: str
    workspace_ids: list[str] = []
    all_teams: bool = False
    requirement_id: str | None = None


@router.post("/intel/questions", status_code=201)
def ask_teams(
    body: TeamsQuestionIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> list[QuestionOut]:
    """The Intel cell asks the teams named, or all of them, the same question: one question about each
    team itself, for the whole team, sharing a batch (SPEC 2.14)."""
    require(p.is_intel, "Only the Intel cell can do this")
    stmt = select(Workspace).where(Workspace.org_id == p.org_id).order_by(Workspace.name, Workspace.id)
    if not body.all_teams:
        stmt = stmt.where(Workspace.id.in_(body.workspace_ids))
    teams = list(db.scalars(stmt).all())
    if not body.all_teams and len(teams) != len(set(body.workspace_ids)):
        raise not_found("A team you named was not found")
    asked = qs.ask_teams(db, p, teams, body.text, requirement_id=body.requirement_id)
    db.commit()
    return qs.ser_questions(db, asked, with_workspace=True)


@router.get("/intel/questions")
def intel_questions(
    *,
    status: str | None = "open",
    for_kind: str | None = None,
    workspace_id: str | None = None,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
) -> list[QuestionOut]:
    """The Fusion cell's view: questions across every team (by default, the open ones)."""
    require(p.is_intel, "Only the Intel cell can do this")
    q = select(Question).where(Question.org_id == p.org_id).order_by(Question.created_at.desc(), Question.id.desc())
    if status:
        q = q.where(Question.status == status)
    if for_kind:
        q = q.where(Question.for_kind == for_kind)
    if workspace_id:
        q = q.where(Question.workspace_id == workspace_id)
    return qs.ser_questions(db, list(db.scalars(q.limit(MAX_INTEL_QUESTIONS)).all()), with_workspace=True)
