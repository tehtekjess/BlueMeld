"""Questions: what the team still needs to find out, about a board, an observable, a campaign, or the
team itself. Team members and the Fusion cell (Intel) ask and answer them; the Fusion cell can ask
several teams, or all of them, at once (one question each, sharing a batch). A question is for one person,
everyone in the team, or everyone in the Fusion cell; anyone who can see the team's questions may
answer, and the answer records who gave it. Questions that came back on a returned TTP report can
be added here by a team member or Intel."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from http import HTTPStatus
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..boards.models import Evidence, Investigation
from ..core.audit import audit
from ..core.models import DEFAULT_LABELS, Cell, Membership, Organization, Role, User, Workspace
from ..core.principal import Principal
from ..core.scoping import not_found, team_evidence
from ..db import new_id, utcnow
from ..observables.models import Observable
from ..realtime import publish
from ..reports.models import PipelineStage, Review, ReviewDecision
from ..reports.stages import stage_label
from ..requirements.service import fileable
from ..serialize import iso, names_for
from ..ttp.assemble import key_for
from ..ttp.models import TTPReport
from .models import QUESTION_ANCHORS, QUESTION_FOR, Campaign, Question, QuestionAnchor, QuestionFor, QuestionStatus
from .shapes import (
    AnchorCount,
    PersonOut,
    QuestionAnswererOut,
    QuestionEvidenceOut,
    QuestionOut,
    QuestionSource,
    ReturnedQuestionOut,
    ReturnedReviewOut,
)

# The answers a question can get: answered, or can't be answered.
ANSWER_STATUSES: Final = (QuestionStatus.ANSWERED, QuestionStatus.CANT)
TEAM_ROLES: Final = (Role.INVESTIGATOR, Role.LEAD)
INTEL_ROLES: Final = (Role.INTEL, Role.INTEL_LEAD)
# People a question can be for: the team first, then the Intel cell.
CELL_ORDER: Final = {"team": 0, "intel": 1}
MAX_QUESTION_CHARS: Final = 4000
MAX_ANSWER_CHARS: Final = 8000


def _cell_label(db: Session, ws: Workspace) -> str:
    """The organization's name for the Intel cell ("Intel cell", "Fusion cell", …)."""
    org = db.get(Organization, ws.org_id)
    return org.labels()["intel_cell"] if org else DEFAULT_LABELS["intel_cell"]


def can_use(p: Principal, ws_id: str) -> bool:
    """Whether the person may read and answer the workspace's questions: its team, or Intel."""
    return p.is_user and (p.in_workspace(ws_id) or p.is_intel)


def cell_of(p: Principal, ws_id: str) -> str:
    """Which cell the person speaks for in the workspace: its team, or Intel."""
    return Cell.TEAM if p.in_workspace(ws_id) else Cell.INTEL


def get_question(db: Session, p: Principal, qid: str) -> Question:
    """A question the person may use; 404 otherwise."""
    q = db.get(Question, qid)
    if not q or q.org_id != p.org_id or not can_use(p, q.workspace_id):
        raise not_found("The question was not found")
    return q


def _board_label(db: Session, ws: Workspace, anchor_id: str) -> str | None:
    inv = db.get(Investigation, anchor_id)
    return f"#{inv.number} {inv.title}" if inv and inv.workspace_id == ws.id else None


def _observable_label(db: Session, ws: Workspace, anchor_id: str) -> str | None:
    o = db.get(Observable, anchor_id)
    return o.value if o and o.workspace_id == ws.id else None


def _campaign_label(db: Session, ws: Workspace, anchor_id: str) -> str | None:
    c = db.get(Campaign, anchor_id)
    return c.name if c and c.workspace_id == ws.id else None


def _team_label(_db: Session, ws: Workspace, anchor_id: str) -> str | None:
    return ws.name if anchor_id == ws.id else None


# Each anchor kind's label, or None when the anchor isn't this team's.
_ANCHOR_LABEL: Final[Mapping[str, Callable[[Session, Workspace, str], str | None]]] = {
    QuestionAnchor.INVESTIGATION: _board_label,
    QuestionAnchor.OBSERVABLE: _observable_label,
    QuestionAnchor.CAMPAIGN: _campaign_label,
    QuestionAnchor.WORKSPACE: _team_label,
}


def _anchor(db: Session, ws: Workspace, kind: str, anchor_id: str) -> str:
    """The anchor's label, or 422 when it isn't this team's."""
    if kind not in QUESTION_ANCHORS:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, "A question is about a board, an observable, a campaign, or the team"
        )
    label = _ANCHOR_LABEL[kind](db, ws, anchor_id)
    if label is None:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, "That board, observable or campaign is not in this workspace"
        )
    return label


def people(db: Session, ws: Workspace) -> list[PersonOut]:
    """Who a question can be for: the team's members and the Fusion cell."""
    team = set(
        db.scalars(
            select(Membership.user_id).where(Membership.workspace_id == ws.id, Membership.role.in_(TEAM_ROLES))
        ).all()
    )
    intel = set(
        db.scalars(
            select(Membership.user_id).where(
                Membership.org_id == ws.org_id,
                Membership.workspace_id.is_(None),
                Membership.role.in_(INTEL_ROLES),
            )
        ).all()
    )
    users = (
        {u.id: u for u in db.scalars(select(User).where(User.id.in_(team | intel), User.active.is_(True))).all()}
        if team | intel
        else {}
    )
    out: list[PersonOut] = [
        {"id": uid, "name": users[uid].display_name, "cell": "team"} for uid in team if uid in users
    ]
    out += [{"id": uid, "name": users[uid].display_name, "cell": "intel"} for uid in intel - team if uid in users]
    return sorted(out, key=lambda x: (CELL_ORDER[x["cell"]], x["name"], x["id"]))


def create(db: Session, p: Principal, ws: Workspace, data: Mapping[str, Any]) -> Question:
    """Ask a question; `data` is the request body, as sent.

    Raises:
        HTTPException: 422 for an empty question, an anchor that isn't this team's, someone who
            isn't on the team or in the Intel cell, or a review question it doesn't match.
    """
    text = (data.get("text") or "").strip()
    if not text:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Write the question")
    _anchor(db, ws, data.get("anchor_kind", ""), data.get("anchor_id", ""))
    for_kind = data.get("for_kind") or QuestionFor.TEAM
    for_user = _recipient(db, ws, for_kind, data.get("for_user_id"))
    source: QuestionSource = _review_source(db, ws, data["review_id"], text) if data.get("review_id") else {}
    requirement = fileable(db, ws.org_id, data.get("requirement_id"))
    q = Question(
        org_id=ws.org_id,
        workspace_id=ws.id,
        anchor_kind=data["anchor_kind"],
        anchor_id=data["anchor_id"],
        text=text[:MAX_QUESTION_CHARS],
        asked_by=p.id,
        asked_cell=cell_of(p, ws.id),
        source=source,
        for_kind=for_kind,
        for_user_id=for_user,
        requirement_id=requirement,
    )
    db.add(q)
    db.flush()
    audit(db, p, "question.asked", target_type="question", target_id=q.id, workspace_id=ws.id, for_kind=for_kind)
    announce(db, q)
    return q


def ask_teams(
    db: Session, p: Principal, teams: Sequence[Workspace], text: str, *, requirement_id: str | None = None
) -> list[Question]:
    """The Fusion cell asks several teams the same question at once: one question about each team
    itself, for the whole team, all sharing a batch id so the cell sees their answers together, and
    filed under `requirement_id` when given.

    Raises:
        HTTPException: 422 for an empty question, no team to ask, or a requirement that can't be used.
    """
    text = (text or "").strip()
    if not text:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Write the question")
    if not teams:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Pick the teams to ask")
    requirement = fileable(db, p.org_id, requirement_id)
    batch = new_id("qbt")
    asked = [
        Question(
            org_id=ws.org_id,
            workspace_id=ws.id,
            anchor_kind=QuestionAnchor.WORKSPACE,
            anchor_id=ws.id,
            text=text[:MAX_QUESTION_CHARS],
            asked_by=p.id,
            asked_cell=Cell.INTEL,
            source={},
            for_kind=QuestionFor.TEAM,
            batch_id=batch,
            requirement_id=requirement,
        )
        for ws in teams
    ]
    db.add_all(asked)
    db.flush()
    for q in asked:
        audit(
            db, p, "question.asked", target_type="question", target_id=q.id, workspace_id=q.workspace_id, batch_id=batch
        )
        announce(db, q)
    return asked


def _recipient(db: Session, ws: Workspace, for_kind: str, for_user_id: str | None) -> str | None:
    """The one person a question is for (None for the team or the Intel cell); 422 when the kind
    is unknown or the person isn't on the team or in the Intel cell."""
    cell = _cell_label(db, ws)
    if for_kind not in QUESTION_FOR:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, f"A question is for one person, the team, or the {cell}")
    if for_kind != QuestionFor.USER:
        return None
    if not any(x["id"] == for_user_id for x in people(db, ws)):
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, f"That person isn't on the team or in the {cell}")
    return for_user_id


def _review_source(db: Session, ws: Workspace, review_id: str, text: str) -> QuestionSource:
    r = db.get(Review, review_id)
    t = db.get(TTPReport, r.ttp_report_id) if r else None
    if not r or not t or t.workspace_id != ws.id or text not in (r.questions or []):
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "That question isn't on a returned report of this team")
    return {"type": "review", "review_id": r.id, "ttp_report_id": t.id, "key": key_for(db, t)}


def answer(db: Session, p: Principal, q: Question, *, status: str, text: str, evidence_ids: Sequence[str]) -> None:
    """Answer a question, or say why it can't be answered, citing evidence from the team's boards.

    Raises:
        HTTPException: 422 for an unknown status, an empty answer, or evidence from elsewhere.
    """
    if status not in ANSWER_STATUSES:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Mark it answered or can't answer")
    text = (text or "").strip()
    if not text:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY,
            "Write the answer" if status == QuestionStatus.ANSWERED else "Say why it can't be answered",
        )
    ids = list(dict.fromkeys(evidence_ids or []))
    if ids and set(ids) - team_evidence(db, q.workspace_id, ids):
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Evidence must come from this team's boards")
    q.status, q.answer, q.evidence_ids = status, text[:MAX_ANSWER_CHARS], ids
    q.answered_by, q.answered_cell, q.answered_at = p.id, cell_of(p, q.workspace_id), utcnow()
    action = "question.answered" if status == QuestionStatus.ANSWERED else "question.cant_answer"
    audit(db, p, action, target_type="question", target_id=q.id)
    announce(db, q)


def reopen(db: Session, p: Principal, q: Question) -> None:
    """Open an answered question again."""
    q.status = QuestionStatus.OPEN
    q.answered_at = None
    audit(db, p, "question.reopened", target_type="question", target_id=q.id)
    announce(db, q)


def announce(db: Session, q: Question) -> None:
    """Tell the team's question lists, and the Intel cell's when the question is its, that it changed;
    and Management and the Intel cell when it is filed under a requirement, whose counts it changes."""
    publish(db, f"ws:{q.workspace_id}", "questions")
    if q.for_kind == QuestionFor.INTEL or q.asked_cell == Cell.INTEL:
        publish(db, "intel", "questions")
    if q.requirement_id:
        for topic in ("mgmt", "intel"):
            publish(db, topic, "requirements")


# ---- serializing --------------------------------------------------------------------------


def _anchor_labels(db: Session, rows: Sequence[Question]) -> dict[tuple[str, str], str]:
    """Each anchor's label, by (kind, id): "#12 Title", the observable's value, or the campaign's name."""

    def ids(kind: str) -> list[str]:
        return [q.anchor_id for q in rows if q.anchor_kind == kind]

    labels: dict[tuple[str, str], str] = {}
    if inv_ids := ids(QuestionAnchor.INVESTIGATION):
        for inv in db.scalars(select(Investigation).where(Investigation.id.in_(inv_ids))).all():
            labels[(QuestionAnchor.INVESTIGATION, inv.id)] = f"#{inv.number} {inv.title}"
    if obs_ids := ids(QuestionAnchor.OBSERVABLE):
        for o in db.scalars(select(Observable).where(Observable.id.in_(obs_ids))).all():
            labels[(QuestionAnchor.OBSERVABLE, o.id)] = o.value
    if campaign_ids := ids(QuestionAnchor.CAMPAIGN):
        for c in db.scalars(select(Campaign).where(Campaign.id.in_(campaign_ids))).all():
            labels[(QuestionAnchor.CAMPAIGN, c.id)] = c.name
    if team_ids := ids(QuestionAnchor.WORKSPACE):
        for w in db.scalars(select(Workspace).where(Workspace.id.in_(team_ids))).all():
            labels[(QuestionAnchor.WORKSPACE, w.id)] = w.name
    return labels


@dataclass(frozen=True)
class _Lookups:
    """What serializing a page of questions draws on, loaded once for all of them."""

    names: Mapping[str, str]  # people, by user id
    labels: Mapping[tuple[str, str], str]  # anchors, by (kind, id)
    batches: Mapping[str, int]  # how many questions each batch asked, by batch id
    evidence: Mapping[str, Evidence]
    ws_names: Mapping[str, str]  # workspaces, by id; empty unless the list spans workspaces


def ser_questions(db: Session, rows: Sequence[Question], *, with_workspace: bool = False) -> list[QuestionOut]:
    """Questions for the API, with their anchors, people and evidence named.

    Args:
        db: The session; nothing is written.
        rows: The questions.
        with_workspace: Name each question's workspace (the Fusion cell's cross-team list).
    """
    lookups = _Lookups(
        names=names_for(db, _people_named(rows)),
        labels=_anchor_labels(db, rows),
        batches=_batch_sizes(db, rows),
        evidence=_evidence(db, rows),
        ws_names=_workspace_names(db, rows) if with_workspace and rows else {},
    )
    out: list[QuestionOut] = []
    for q in rows:
        d = _ser_question(q, lookups)
        if with_workspace:
            d["workspace"] = {"id": q.workspace_id, "name": lookups.ws_names.get(q.workspace_id)}
        out.append(d)
    return out


def _batch_sizes(db: Session, rows: Sequence[Question]) -> dict[str, int]:
    """How many questions each batch the rows belong to asked, whether or not the rows show them all."""
    ids = {q.batch_id for q in rows if q.batch_id}
    if not ids:
        return {}
    counted = select(Question.batch_id, func.count()).where(Question.batch_id.in_(ids)).group_by(Question.batch_id)
    return {str(b): int(n) for b, n in db.execute(counted).tuples()}


def _people_named(rows: Sequence[Question]) -> list[str | None]:
    """Everyone the questions name: who asked, who answered, and who each is for."""
    return [q.asked_by for q in rows] + [q.answered_by for q in rows] + [q.for_user_id for q in rows]


def _evidence(db: Session, rows: Sequence[Question]) -> dict[str, Evidence]:
    """The evidence the answers cite, by id."""
    ev_ids = {e for q in rows for e in (q.evidence_ids or [])}
    if not ev_ids:
        return {}
    return {e.id: e for e in db.scalars(select(Evidence).where(Evidence.id.in_(ev_ids))).all()}


def _workspace_names(db: Session, rows: Sequence[Question]) -> dict[str, str]:
    return {w.id: w.name for w in db.scalars(select(Workspace).where(Workspace.id.in_({q.workspace_id for q in rows})))}


def _ser_question(q: Question, lookups: _Lookups) -> QuestionOut:
    names = lookups.names
    return {
        "id": q.id,
        "anchor": {
            "kind": q.anchor_kind,
            "id": q.anchor_id,
            "label": lookups.labels.get((q.anchor_kind, q.anchor_id), "(removed)"),
        },
        "text": q.text,
        "asked_by": {"id": q.asked_by, "name": names.get(q.asked_by or "", "?"), "cell": q.asked_cell},
        "source": q.source or {},
        "for": {
            "kind": q.for_kind,
            "user_id": q.for_user_id,
            "name": names.get(q.for_user_id or "") if q.for_kind == QuestionFor.USER else None,
        },
        "status": q.status,
        "answer": q.answer,
        "evidence": [_ser_evidence(e, lookups.evidence.get(e)) for e in (q.evidence_ids or [])],
        "answered_by": _answerer(q, names),
        "answered_at": iso(q.answered_at),
        "created_at": iso(q.created_at),
        "batch_id": q.batch_id,
        "batch_size": lookups.batches.get(q.batch_id) if q.batch_id else None,
        "requirement_id": q.requirement_id,
    }


def _answerer(q: Question, names: Mapping[str, str]) -> QuestionAnswererOut | None:
    """Who answered the question, and for which cell; none while it is open."""
    if not q.answered_by or q.status == QuestionStatus.OPEN:
        return None
    return {"id": q.answered_by, "name": names.get(q.answered_by, "?"), "cell": q.answered_cell}


def _ser_evidence(evidence_id: str, e: Evidence | None) -> QuestionEvidenceOut:
    """Cited evidence, by caption (or file name); a removed item is just "evidence"."""
    if e is None:
        return {"id": evidence_id, "caption": "evidence", "investigation_id": None}
    return {"id": evidence_id, "caption": e.caption or e.filename or "evidence", "investigation_id": e.investigation_id}


def anchor_counts(db: Session, ws_id: str, at: datetime | None = None) -> dict[str, AnchorCount]:
    """Open and total questions per anchor ("investigation:inv_..."), for the chart's badges."""
    out: dict[str, AnchorCount] = defaultdict(lambda: {"open": 0, "total": 0})
    for q in db.scalars(select(Question).where(Question.workspace_id == ws_id)).all():
        if at is not None and q.created_at > at:
            continue
        key = f"{q.anchor_kind}:{q.anchor_id}"
        out[key]["total"] += 1
        still_open = q.status == QuestionStatus.OPEN or (
            at is not None and q.answered_at is not None and q.answered_at > at
        )
        if still_open:
            out[key]["open"] += 1
    return dict(out)


# ---- questions that came back on returned TTP reports --------------------------------------


def returned(db: Session, ws: Workspace) -> list[ReturnedReviewOut]:
    """Questions reviewers sent back on this team's TTP reports, and whether each is already a
    question on the chart."""
    ttps = {t.id: t for t in db.scalars(select(TTPReport).where(TTPReport.workspace_id == ws.id)).all()}
    if not ttps:
        return []
    reviews = _returns_with_questions(db, list(ttps))
    added = _added_from_reviews(db, ws)
    names = names_for(db, [r.decided_by for r in reviews])
    org = db.get(Organization, ws.org_id)
    assert org is not None  # nosec B101  # a workspace is deleted with its organization
    stages = {s.id: s for s in db.scalars(select(PipelineStage).where(PipelineStage.org_id == ws.org_id)).all()}
    out: list[ReturnedReviewOut] = []
    for r in reviews:
        t = ttps[r.ttp_report_id]
        out.append(
            {
                "review_id": r.id,
                "ttp_report_id": t.id,
                "investigation_id": t.investigation_id,
                "key": key_for(db, t, ws),
                "stage": _stage_name(org, stages.get(r.stage_id)),
                "by": names.get(r.decided_by or ""),
                "at": iso(r.decided_at),
                "questions": _returned_questions(r, added),
            }
        )
    return out


def _added_from_reviews(db: Session, ws: Workspace) -> set[tuple[str | None, str]]:
    """The review questions already on the chart, by (review id, text)."""
    rows = db.scalars(select(Question).where(Question.workspace_id == ws.id)).all()
    return {(q.source.get("review_id"), q.text) for q in rows if q.source}


def _stage_name(org: Organization, stage: PipelineStage | None) -> str:
    return stage_label(org, stage) if stage else "Review"


def _returns_with_questions(db: Session, ttp_ids: Sequence[str]) -> list[Review]:
    """The reviews that returned the reports with questions, newest first."""
    rows = db.scalars(
        select(Review)
        .where(Review.ttp_report_id.in_(ttp_ids), Review.decision == ReviewDecision.RETURN)
        .order_by(Review.decided_at.desc(), Review.id.desc())
    ).all()
    return [r for r in rows if r.questions]


def _returned_questions(r: Review, added: set[tuple[str | None, str]]) -> list[ReturnedQuestionOut]:
    return [{"text": q, "added": (r.id, q) in added} for q in r.questions]
