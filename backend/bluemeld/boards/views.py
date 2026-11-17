"""Response shapes for a board that more than one router returns.

The board header (`board_header`), the rows of a board list (`list_rows`) and a single card
(`card_out`) are returned by the board routes and also by the bulletin, intake, action and report
routes, so they live here rather than in a router. They only read; nothing here changes a board.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Final, Literal

from sqlalchemy import func, or_, select
from sqlalchemy.orm import InstrumentedAttribute, Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12, and FastAPI turns a route's
# return annotation into its response model.
from typing_extensions import NotRequired, TypedDict

from ..actions.models import OPEN_ACTION_STATUSES, ActionRequest, AssistanceRequest, AssistanceStatus
from ..agents.adapter import models_usable
from ..core.models import Organization, Workspace
from ..core.principal import Principal
from ..db import utcnow
from ..observables.models import InvestigationObservable
from ..serialize import (
    CardOut,
    WorkspaceOut,
    chips_for_cards,
    iso,
    names_for,
    ser_card,
    ser_investigation,
    ser_workspace,
)
from ..ttp.models import UNDER_REVIEW, TTPReport, TTPStatus
from . import adjacency
from .holds import holds_while_archived
from .models import (
    CLOSABLE_STATUSES,
    READ_ONLY_STATUSES,
    Card,
    Event,
    Evidence,
    Hypothesis,
    Investigation,
    InvestigationLink,
    InvestigationMember,
    InvestigationStatus,
)

# How many adjacent boards the header counts, and the adjacency panel lists.
ADJACENT_LIMIT: Final = 50
# Assistance requests the team still waits on (or has an answer to read).
OPEN_ASSISTANCE_STATUSES: Final = (AssistanceStatus.OPEN, AssistanceStatus.ANSWERED)
# Boards that can no longer raise action requests.
NO_ACTION_STATUSES: Final = frozenset(
    {InvestigationStatus.MERGED, InvestigationStatus.CLOSED, InvestigationStatus.DRAFT}
)
UNKNOWN_NAME: Final = "?"
# The permissions that name a change to the board (`can_post`, `can_close`, ...), as against who the
# caller is (`team`, `lead`, ...).
CHANGE_PERMISSION: Final = "can_"


# ---- response shapes ----------------------------------------------------------------------
# A response model writes keys in declaration order, so each shape lists them as built.


class TTPCounts(TypedDict):
    """A board's TTP reports (withdrawn ones left out) by stage, and their techniques."""

    total: int
    draft: int
    under_review: int
    returned: int
    accepted: int
    techniques: list[str]


# the TTP report statuses `ttp_counts` counts, and the stage each counts toward
_COUNTED: Final[dict[str, Literal["draft", "under_review", "returned", "accepted"]]] = {
    TTPStatus.DRAFT: "draft",
    TTPStatus.RETURNED: "returned",
    TTPStatus.ACCEPTED: "accepted",
    **{s: "under_review" for s in UNDER_REVIEW},
}


class LinkedBoard(TypedDict):
    """The other end of a link; a board in another workspace is shown to the team without its
    identity (and without `workspace_id`)."""

    id: str | None
    number: int | None
    title: str
    status: str | None
    workspace_id: NotRequired[str]


class BoardLink(TypedDict):
    """A link to or from another board, seen from this board (`direction` is `out` or `in`)."""

    id: int
    relation: str
    direction: str
    note: str
    created_by_kind: str
    other: LinkedBoard


class Member(TypedDict):
    """A person working on the board."""

    user_id: str
    name: str


class HypothesisOut(TypedDict):
    """A hypothesis on a board."""

    id: str
    text: str
    tactic: str | None
    attack_id: str | None
    created_at: str


class CoachState(TypedDict):
    """The coach as this board sees it: its mode, and whether it can answer at all."""

    mode: str
    enabled: bool
    paused: bool


class LegalHoldPlaced(TypedDict):
    """Who placed the board's legal hold, and when (unknown for a hold set before it was recorded)."""

    by_name: str | None
    at: str | None


class BoardHeader(TypedDict):
    """The board page's header: the investigation and everything around it."""

    investigation: dict[str, Any]
    workspace: WorkspaceOut | None
    members: list[Member]
    opened_by_name: str | None
    links: list[BoardLink]
    hypothesis: HypothesisOut | None
    ttp_counts: TTPCounts
    pending_action_requests: int
    open_assistance_requests: int
    permissions: dict[str, bool]
    archived: bool  # the incident is archived, so the board is read-only for everyone (SPEC 2.20)
    legal_hold_placed: LegalHoldPlaced | None
    adjacent_count: int
    coach: CoachState
    labels: dict[str, str]
    settings: dict[str, Any]


# ---- permissions --------------------------------------------------------------------------


def permissions(p: Principal, inv: Investigation, *, archived: bool) -> dict[str, bool]:
    """What the caller may do on this board. The page shows or hides its controls by these; the
    routes check the same rules again. While the incident is `archived` nobody may do anything that
    changes the board (SPEC 2.20), so every `can_` permission is false, but for an admin's legal hold."""
    granted = _granted(p, inv)
    if not archived:
        return granted
    frozen = {name: allowed and not name.startswith(CHANGE_PERMISSION) for name, allowed in granted.items()}
    frozen["can_legal_hold"] = granted["can_legal_hold"] and holds_while_archived(p)
    return frozen


def _granted(p: Principal, inv: Investigation) -> dict[str, bool]:
    """The caller's permissions on the board by their roles and its status."""
    team = p.in_workspace(inv.workspace_id)
    lead = p.is_lead(inv.workspace_id)
    postable = inv.status not in READ_ONLY_STATUSES
    return {
        "team": team,
        "lead": lead,
        "intel": p.is_intel,
        "intel_lead": p.is_intel_lead,
        "gold": p.is_gold and not team,
        "can_link": team or p.is_intel,  # link the board to another, open or closed
        "can_post": (team or p.is_intel) and postable,
        "can_edit": team and postable,
        "can_report_ttp": team and postable,
        **_lifecycle_permissions(p, inv, lead=lead),
        "can_raise_action": team and inv.status not in NO_ACTION_STATUSES,
        "can_tombstone": lead,
        "can_mark_management_visible": p.is_intel_lead,
    }


def _lifecycle_permissions(p: Principal, inv: Investigation, *, lead: bool) -> dict[str, bool]:
    return {
        "can_reopen": lead and inv.status == InvestigationStatus.CLOSED,
        "can_close": lead and inv.status in CLOSABLE_STATUSES,
        "can_merge": (lead or p.is_intel) and inv.status != InvestigationStatus.MERGED,
        "can_legal_hold": (lead or (p.is_user and p.is_admin)) and inv.status != InvestigationStatus.MERGED,
    }


# ---- TTP counts ---------------------------------------------------------------------------


def _no_ttp_reports() -> TTPCounts:
    return {"total": 0, "draft": 0, "under_review": 0, "returned": 0, "accepted": 0, "techniques": []}


def ttp_counts(db: Session, inv_ids: list[str]) -> dict[str, TTPCounts]:
    """Each board's TTP reports by stage and the techniques they report; boards without any
    reports are left out."""
    out: dict[str, TTPCounts] = {}
    if not inv_ids:
        return out
    rows = (
        db.execute(
            select(TTPReport.investigation_id, TTPReport.status, TTPReport.attack_id)
            .where(TTPReport.investigation_id.in_(inv_ids), TTPReport.status != TTPStatus.WITHDRAWN)
            .order_by(TTPReport.number)  # techniques in report order
        )
        .tuples()
        .all()
    )
    for inv_id, status, attack_id in rows:
        _count_report(out.setdefault(inv_id, _no_ttp_reports()), status, attack_id)
    return out


def _count_report(counts: TTPCounts, status: str, attack_id: str | None) -> None:
    counts["total"] += 1
    stage = _COUNTED.get(status)
    if stage is not None:
        counts[stage] += 1
    if attack_id and attack_id not in counts["techniques"]:
        counts["techniques"].append(attack_id)


# ---- the board header ---------------------------------------------------------------------


def board_header(db: Session, p: Principal, inv: Investigation) -> BoardHeader:
    """The board page's header as the caller sees it: the investigation, its team, links,
    latest hypothesis, TTP report counts, open requests, permissions and coach state."""
    org = db.get(Organization, inv.org_id)
    assert org is not None  # nosec B101  # an investigation's organization exists
    ws = db.get(Workspace, inv.workspace_id)
    members = db.scalars(
        select(InvestigationMember)
        .where(InvestigationMember.investigation_id == inv.id)
        .order_by(InvestigationMember.added_at, InvestigationMember.user_id)
    ).all()
    names = names_for(db, [m.user_id for m in members] + [inv.opened_by, inv.legal_hold_by])
    return {
        "investigation": ser_investigation(inv),
        "workspace": ser_workspace(ws) if ws else None,
        "members": [{"user_id": m.user_id, "name": names.get(m.user_id, UNKNOWN_NAME)} for m in members],
        "opened_by_name": names.get(inv.opened_by or ""),
        "links": _links(db, p, inv),
        "hypothesis": _latest_hypothesis(db, inv),
        "ttp_counts": ttp_counts(db, [inv.id]).get(inv.id, _no_ttp_reports()),
        "pending_action_requests": _pending_action_requests(db, inv),
        "open_assistance_requests": _open_assistance_requests(db, inv),
        "permissions": permissions(p, inv, archived=org.is_archived),
        "archived": org.is_archived,
        "legal_hold_placed": (
            {"by_name": names.get(inv.legal_hold_by or ""), "at": iso(inv.legal_hold_at)} if inv.legal_hold else None
        ),
        "adjacent_count": _adjacent_count(db, p, inv),
        "coach": {
            "mode": _coach_mode(org, ws),
            "enabled": models_usable(org.model_policy),
            "paused": org.coach_paused,
        },
        "labels": org.labels(),
        "settings": {
            "ioc_mode": org.setting("ioc_mode", "fusion_confirms"),
            "network_model": org.setting("network_model", "separate_enclaves"),
            "next_steps": org.next_steps_strip,  # the what's-next strip, unless an admin hid it
        },
    }


def _other_end(link: InvestigationLink, inv_id: str) -> str:
    return link.to_id if link.from_id == inv_id else link.from_id


def _links(db: Session, p: Principal, inv: Investigation) -> list[BoardLink]:
    rows = db.scalars(
        select(InvestigationLink)
        .where(or_(InvestigationLink.from_id == inv.id, InvestigationLink.to_id == inv.id))
        .order_by(InvestigationLink.id)
    ).all()
    other_ids = {_other_end(r, inv.id) for r in rows}
    others = (
        {o.id: o for o in db.scalars(select(Investigation).where(Investigation.id.in_(other_ids))).all()}
        if other_ids
        else {}
    )
    links: list[BoardLink] = []
    for r in rows:
        other = others.get(_other_end(r, inv.id))
        if other is not None:
            visible = other.workspace_id == inv.workspace_id or p.is_intel
            links.append(_board_link(r, inv, other, visible=visible))
    return links


def _board_link(link: InvestigationLink, inv: Investigation, other: Investigation, *, visible: bool) -> BoardLink:
    return {
        "id": link.id,
        "relation": link.relation,
        "direction": "out" if link.from_id == inv.id else "in",
        "note": link.note,
        "created_by_kind": link.created_by_kind,
        "other": _linked_board(other) if visible else _hidden_board(),
    }


def _linked_board(other: Investigation) -> LinkedBoard:
    return {
        "id": other.id,
        "number": other.number,
        "title": other.title,
        "status": other.status,
        "workspace_id": other.workspace_id,
    }


def _hidden_board() -> LinkedBoard:
    return {"id": None, "number": None, "title": "(another workspace)", "status": None}


def hypothesis_out(h: Hypothesis) -> HypothesisOut:
    """A hypothesis as the board shows it."""
    return {"id": h.id, "text": h.text, "tactic": h.tactic, "attack_id": h.attack_id, "created_at": iso(h.created_at)}


def _latest_hypothesis(db: Session, inv: Investigation) -> HypothesisOut | None:
    hyp = db.scalar(
        select(Hypothesis)
        .where(Hypothesis.investigation_id == inv.id)
        .order_by(Hypothesis.created_at.desc(), Hypothesis.id.desc())
    )
    return hypothesis_out(hyp) if hyp else None


def _pending_action_requests(db: Session, inv: Investigation) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(ActionRequest)
            .where(ActionRequest.investigation_id == inv.id, ActionRequest.status.in_(OPEN_ACTION_STATUSES))
        )
        or 0
    )


def _open_assistance_requests(db: Session, inv: Investigation) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(AssistanceRequest)
            .where(AssistanceRequest.investigation_id == inv.id, AssistanceRequest.status.in_(OPEN_ASSISTANCE_STATUSES))
        )
        or 0
    )


def _adjacent_count(db: Session, p: Principal, inv: Investigation) -> int:
    if not (p.in_workspace(inv.workspace_id) or p.is_intel):
        return 0
    return len(adjacency.adjacent(db, inv, limit=ADJACENT_LIMIT))


def _coach_mode(org: Organization, ws: Workspace | None) -> str:
    """The workspace's own coach mode, unless the organization locks the mode."""
    if ws is not None and ws.coach_mode and not org.coach_mode_locked:
        return ws.coach_mode
    return org.coach_mode


# ---- board lists --------------------------------------------------------------------------


@dataclass(frozen=True)
class _ListContext:
    """What `list_rows` loads for all the boards at once, keyed by investigation id."""

    observables: dict[str, int]
    events: dict[str, int]
    hypotheses: dict[str, Hypothesis]
    members: dict[str, list[str]]
    names: dict[str, str]
    pending: dict[str, int]
    ttps: dict[str, TTPCounts]


def list_rows(db: Session, invs: Sequence[Investigation]) -> list[dict[str, Any]]:
    """Rows for a list of boards, in the order given: each investigation with its newest
    hypothesis, observable and event counts, members, open action requests and TTP counts."""
    if not invs:
        return []
    ids = [i.id for i in invs]
    members = _members_by_board(db, ids)
    ctx = _ListContext(
        observables=_count_by_board(db, InvestigationObservable.investigation_id, ids),
        events=_count_by_board(db, Event.investigation_id, ids),
        hypotheses=_latest_hypotheses(db, ids),
        members=members,
        names=names_for(db, {u for v in members.values() for u in v}),
        pending=_pending_by_board(db, ids),
        ttps=ttp_counts(db, ids),
    )
    return [_list_row(inv, ctx) for inv in invs]


def _list_row(inv: Investigation, ctx: _ListContext) -> dict[str, Any]:
    d = ser_investigation(inv)
    h = ctx.hypotheses.get(inv.id)
    tc = ctx.ttps.get(inv.id, _no_ttp_reports())
    d.update(
        {
            "hypothesis": h.text if h else None,
            "observable_count": ctx.observables.get(inv.id, 0),
            "event_count": ctx.events.get(inv.id, 0),
            "members": [{"user_id": u, "name": ctx.names.get(u, UNKNOWN_NAME)} for u in ctx.members.get(inv.id, [])],
            "pending_action_requests": ctx.pending.get(inv.id, 0),
            "techniques": tc["techniques"],
            "ttp_counts": tc,
        }
    )
    return d


def _count_by_board(db: Session, column: InstrumentedAttribute[str], inv_ids: list[str]) -> dict[str, int]:
    """Rows per board, counted on `column` (an `investigation_id` column)."""
    return dict(db.execute(select(column, func.count()).where(column.in_(inv_ids)).group_by(column)).tuples().all())


def _latest_hypotheses(db: Session, inv_ids: list[str]) -> dict[str, Hypothesis]:
    rows = db.scalars(
        select(Hypothesis)
        .where(Hypothesis.investigation_id.in_(inv_ids))
        .order_by(Hypothesis.created_at, Hypothesis.id)
    ).all()
    return {h.investigation_id: h for h in rows}  # oldest first, so the newest wins


def _members_by_board(db: Session, inv_ids: list[str]) -> dict[str, list[str]]:
    members: dict[str, list[str]] = {}
    for m in db.scalars(
        select(InvestigationMember)
        .where(InvestigationMember.investigation_id.in_(inv_ids))
        .order_by(InvestigationMember.added_at, InvestigationMember.user_id)
    ).all():
        members.setdefault(m.investigation_id, []).append(m.user_id)
    return members


def _pending_by_board(db: Session, inv_ids: list[str]) -> dict[str, int]:
    return dict(
        db.execute(
            select(ActionRequest.investigation_id, func.count())
            .where(ActionRequest.investigation_id.in_(inv_ids), ActionRequest.status.in_(OPEN_ACTION_STATUSES))
            .group_by(ActionRequest.investigation_id)
        )
        .tuples()
        .all()
    )


# ---- cards --------------------------------------------------------------------------------


def card_out(db: Session, card: Card) -> CardOut:
    """One card as the stream shows it: its chips, evidence and author's name, and its lock."""
    chips = chips_for_cards(db, card.investigation_id, [card.id])
    ev = db.get(Evidence, card.evidence_id) if card.evidence_id else None
    names = names_for(db, [card.author_id, card.locked_by])
    return ser_card(card, chips.get(card.id, []), names, ev, now=utcnow())
