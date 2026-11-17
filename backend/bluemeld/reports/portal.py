"""The Management portal's views: version lists and pages within the reader's TLP clearance, the
boards Management may open live and the read-only view of one, with its vetted badges, comments,
and read receipts.

What Management may open from its versions is what a current version within its clearance refers
to (`VersionRef`, `scoping.management_refs`); a board also when the organization lets Management
read every board live (SPEC 3.12). The portal's routes (`routes/management*.py`,
`routes/acknowledgements.py`) authorize and commit.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from ..boards import service
from ..boards.models import (
    AuthorRole,
    Card,
    CardKind,
    Event,
    Evidence,
    Investigation,
    InvestigationStatus,
)
from ..core.audit import audit
from ..core.models import Acknowledgement, AckTarget, Organization, Workspace
from ..core.principal import Principal
from ..core.scoping import get_version, management_refs, management_version_visible, not_found, tlp_allowed
from ..core.unique import insert_missing
from ..observables.models import InvestigationObservable, Observable
from ..serialize import Chip, chips_for_cards, names_for, ser_card, ser_investigation, ser_version
from ..ttp import assemble as ttpx
from ..ttp import service as ttp_service
from ..ttp.models import TTPReport, TTPStatus
from .assemble import (
    EVIDENCE_TEXT_KEY,
    event_dict,
    evidence_dict,
    load_event_context,
    management_evidence_items,
    sort_events,
)
from .live_cards import TEXT_WITHHELD_KEY, listed_cards, withheld_card, withholds_text
from .models import RefType, Version, VersionRef, VersionState

# A version filter of "all" lists every state.
ALL_STATES: Final = "all"
# The unique key of a read receipt: one per person and thing read.
ACKNOWLEDGEMENT_KEY: Final = ("user_id", "target_type", "target_id")
# Versions whose references Management may open.
VETTING_STATES: Final = (VersionState.PENDING, VersionState.ACCEPTED)
# How the live view names a report Management has no decision on.
IN_PROGRESS: Final = "in_progress"
SHOWN_TTP_STATUSES: Final = frozenset({TTPStatus.WITH_MANAGEMENT, TTPStatus.ACCEPTED})
# Comments on a report that every version page shows.
COMMENT_KINDS: Final = (CardKind.MANAGEMENT, CardKind.INTEL)
# The cards that show their evidence once it is released: an image opens, a file downloads.
MEDIA_CARDS: Final = frozenset({CardKind.IMAGE, CardKind.FILE})


def management_snapshot(snap: Mapping[str, Any]) -> dict[str, Any]:
    """Management sees evidence metadata only for items the Intel lead marked management-visible,
    and never raw evidence text."""
    s = dict(snap or {})
    s["evidence"] = management_evidence_items(s.get("evidence", []))
    return s


def _workspace_name(db: Session, ws_id: str) -> str:
    return (db.get(Workspace, ws_id) or Workspace(name="")).name


def _history(db: Session, p: Principal, ver: Version, *, management: bool) -> list[Version]:
    history = db.scalars(
        select(Version)
        .where(Version.ttp_report_id == ver.ttp_report_id, Version.state != VersionState.SUPERSEDED)
        .order_by(Version.number.desc())
    ).all()
    return [h for h in history if not management or management_version_visible(p, h)]


def _comments(db: Session, ver: Version) -> Sequence[Card]:
    return db.scalars(
        select(Card)
        .where(Card.ttp_report_id == ver.ttp_report_id, Card.kind.in_(COMMENT_KINDS), Card.deleted_at.is_(None))
        .order_by(Card.created_at, Card.id)
    ).all()


def version_context(db: Session, p: Principal, ver: Version, *, management: bool) -> dict[str, Any]:
    """What every version page shows besides the version itself: its history, where the live
    report is now, its workspace, and the Intel and Management comments on the report. With
    `management`, the history keeps only versions the reader's clearance allows."""
    history = _history(db, p, ver, management=management)
    hnames = names_for(db, [h.created_by for h in history] + [h.accepted_by for h in history])
    t = db.get(TTPReport, ver.ttp_report_id)
    comments = _comments(db, ver)
    cnames = names_for(db, [c.author_id for c in comments])
    return {
        "history": [ser_version(h, hnames) for h in history],
        "ttp_status": t.status if t else None,
        "is_current": t is not None and t.current_version_id == ver.id,
        "workspace_name": _workspace_name(db, ver.workspace_id),
        "comments": [ser_card(c, [], cnames) for c in comments],
    }


def visible_versions(p: Principal, state: str | None = None) -> Select[tuple[Version]]:
    """The organization's versions within the reader's clearance (never superseded ones), in
    the comma-separated states, or every state for `all` or none."""
    stmt = select(Version).where(
        Version.org_id == p.org_id, Version.state != VersionState.SUPERSEDED, Version.tlp.in_(tlp_allowed(p))
    )
    if state and state != ALL_STATES:
        stmt = stmt.where(Version.state.in_(state.split(",")))
    return stmt


def can_decide(ver: Version, t: TTPReport | None) -> bool:
    """Whether Management can accept or return the version: it is the pending one it has."""
    return (
        ver.state == VersionState.PENDING
        and t is not None
        and t.status == TTPStatus.WITH_MANAGEMENT
        and t.current_version_id == ver.id
    )


def can_request_update(ver: Version, t: TTPReport | None) -> bool:
    """Whether Management can ask for an update: the version is the report's accepted one."""
    return (
        ver.state == VersionState.ACCEPTED
        and t is not None
        and t.status == TTPStatus.ACCEPTED
        and t.current_version_id == ver.id
    )


def _acknowledged_ids(db: Session, p: Principal) -> set[str]:
    return set(
        db.scalars(
            select(Acknowledgement.target_id).where(
                Acknowledgement.user_id == p.id, Acknowledgement.target_type == AckTarget.VERSION
            )
        ).all()
    )


def management_rows(db: Session, p: Principal, rows: Sequence[Version]) -> list[dict[str, Any]]:
    """The portal's version rows, with the workspace's name, the reader's read receipt, and
    whether Management can decide on each."""
    ws = {w.id: w.name for w in db.scalars(select(Workspace).where(Workspace.org_id == p.org_id)).all()}
    names = names_for(db, [v.created_by for v in rows] + [v.accepted_by for v in rows])
    acks = _acknowledged_ids(db, p)
    ttps = (
        {t.id: t for t in db.scalars(select(TTPReport).where(TTPReport.id.in_({v.ttp_report_id for v in rows}))).all()}
        if rows
        else {}
    )
    out = []
    for v in rows:
        d = ser_version(v, names)
        d["workspace_name"] = ws.get(v.workspace_id)
        d["acknowledged"] = v.id in acks
        d["can_decide"] = can_decide(v, ttps.get(v.ttp_report_id))
        out.append(d)
    return out


def _is_acknowledged(db: Session, p: Principal, ver: Version) -> bool:
    receipt = db.scalar(
        select(Acknowledgement).where(
            Acknowledgement.user_id == p.id,
            Acknowledgement.target_type == AckTarget.VERSION,
            Acknowledgement.target_id == ver.id,
        )
    )
    return receipt is not None


def _pivot_investigations(db: Session, ver: Version) -> list[dict[str, Any]]:
    """The live investigations the version relies on."""
    inv_ids = db.scalars(
        select(VersionRef.ref_id).where(VersionRef.version_id == ver.id, VersionRef.ref_type == RefType.INVESTIGATION)
    ).all()
    if not inv_ids:
        return []
    return [
        {"id": i.id, "number": i.number, "title": i.title, "status": i.status}
        for i in db.scalars(
            select(Investigation).where(Investigation.id.in_(inv_ids)).order_by(Investigation.number, Investigation.id)
        ).all()
    ]


def management_version(db: Session, p: Principal, ver: Version) -> dict[str, Any]:
    """A version as Management's page shows it: the management snapshot, its context, the
    reader's read receipt, what Management can do with it, and the investigations to pivot to."""
    out = ser_version(ver, names_for(db, [ver.created_by, ver.accepted_by]), full=True)
    out["snapshot"] = management_snapshot(ver.snapshot_json)
    out.update(version_context(db, p, ver, management=True))
    t = db.get(TTPReport, ver.ttp_report_id)
    out["acknowledged"] = _is_acknowledged(db, p, ver)
    out["can_decide"] = can_decide(ver, t)
    out["can_request_update"] = can_request_update(ver, t)
    out["investigations"] = _pivot_investigations(db, ver)
    return out


# ---- the live investigation ---------------------------------------------------------------


# The boards each state of Management's board list holds: open ones are still worked (a draft too).
BOARD_STATES: Final[Mapping[str, tuple[str, ...]]] = {
    "open": (InvestigationStatus.OPEN, InvestigationStatus.DRAFT),
    "closed": (InvestigationStatus.CLOSED, InvestigationStatus.MERGED),
}
# The board list's state for every board, whatever its state.
ALL_BOARDS: Final = "all"
# The most boards Management's list returns, most recently active first (the team's own list's cap).
MANAGEMENT_BOARD_LIMIT: Final = 1000
# What a row of the list carries: enough to find and open a board, not its texts.
_BOARD_ROW_KEYS: Final = ("id", "number", "workspace_id", "title", "status", "raw_status", "last_activity_at")


def management_boards(db: Session, p: Principal, state: str | None = None) -> list[dict[str, Any]]:
    """The boards Management may open live (`scoping.management_investigation_visible`), in a state
    of `BOARD_STATES` or all, most recently active first, each with its team's name: every board of
    the organization when it reads boards live (SPEC 3.12), else those a version it may see references."""
    org = db.get(Organization, p.org_id)
    query = (
        select(Investigation, Workspace.name)
        .join(Workspace, Workspace.id == Investigation.workspace_id)
        .where(Investigation.org_id == p.org_id)
        .order_by(Investigation.last_activity_at.desc(), Investigation.number.desc(), Investigation.id)
        .limit(MANAGEMENT_BOARD_LIMIT)
    )
    if state is not None:
        query = query.where(Investigation.status.in_(BOARD_STATES[state]))
    if org is None or not org.management_reads_live():
        query = query.where(Investigation.id.in_(management_refs(p, RefType.INVESTIGATION)))
    rows = db.execute(query).tuples()
    return [{**{k: ser_investigation(inv)[k] for k in _BOARD_ROW_KEYS}, "workspace_name": name} for inv, name in rows]


def vetted(db: Session, p: Principal, ref_type: str, ids: list[str]) -> set[str]:
    """Which of the ids a pending or accepted version within the reader's clearance refers to."""
    if not ids:
        return set()
    return set(
        db.scalars(
            select(VersionRef.ref_id)
            .join(Version, Version.id == VersionRef.version_id)
            .where(
                VersionRef.ref_type == ref_type,
                VersionRef.ref_id.in_(ids),
                Version.org_id == p.org_id,
                Version.state.in_(VETTING_STATES),
                Version.tlp.in_(tlp_allowed(p)),
            )
        ).all()
    )


@dataclass(frozen=True)
class _Live:
    """The live investigation's rows, loaded before the view is written."""

    cards: Sequence[Card]
    events: Sequence[Event]
    observables: Sequence[tuple[InvestigationObservable, Observable]]
    evidence: Sequence[Evidence]


def _load_live(db: Session, inv: Investigation) -> _Live:
    cards = db.scalars(
        select(Card).where(Card.investigation_id == inv.id, listed_cards()).order_by(Card.created_at, Card.id)
    ).all()
    events = sort_events(db.scalars(select(Event).where(Event.investigation_id == inv.id)).all())
    obs = db.execute(
        select(InvestigationObservable, Observable)
        .join(Observable, Observable.id == InvestigationObservable.observable_id)
        .where(InvestigationObservable.investigation_id == inv.id)
        .order_by(Observable.type, Observable.value, Observable.id)
    ).tuples()
    evidence = db.scalars(
        select(Evidence).where(Evidence.investigation_id == inv.id).order_by(Evidence.created_at, Evidence.id)
    ).all()
    return _Live(cards, events, obs.all(), evidence)


def _live_ttp_rows(db: Session, p: Principal, inv: Investigation) -> list[dict[str, Any]]:
    """The investigation's reports, with the version Management may open for each."""
    ttps = db.scalars(
        select(TTPReport)
        .where(TTPReport.investigation_id == inv.id, TTPReport.status != TTPStatus.WITHDRAWN)
        .order_by(TTPReport.number)
    ).all()
    rows = []
    for t in ttps:
        ver = db.get(Version, t.current_version_id) if t.current_version_id else None
        visible = ver if ver is not None and management_version_visible(p, ver) else None
        rows.append(
            {
                "key": ttpx.key_for(db, t),
                "attack_id": t.attack_id,
                "status": t.status if t.status in SHOWN_TTP_STATUSES else IN_PROGRESS,
                "version_id": visible.id if visible else None,
                "version_number": visible.number if visible else None,
            }
        )
    return rows


def _observable_out(link: InvestigationObservable, o: Observable, vetted_ids: set[str]) -> dict[str, Any]:
    ident = {"id": o.id, "type": o.type, "subtype": o.subtype, "value": o.value, "ioc": o.ioc}
    return {**ident, "mark": link.mark, "vetted": o.id in vetted_ids}


def _is_released(e: Evidence, vetted_ids: set[str]) -> bool:
    """Whether Management may open the evidence: in a version it can see, marked management-visible
    by the Intel lead, and not tombstoned."""
    return e.id in vetted_ids and e.management_visible and not e.tombstoned_at


def _evidence_out(e: Evidence, vetted_ids: set[str]) -> dict[str, Any]:
    return {
        **{k: v for k, v in evidence_dict(e, {}).items() if k != EVIDENCE_TEXT_KEY},
        "vetted": e.id in vetted_ids,
        "released": _is_released(e, vetted_ids),
    }


@dataclass(frozen=True)
class _CardContext:
    """What the live view's cards need besides themselves, each loaded once for the board."""

    chips: Mapping[str, list[Chip]]
    names: Mapping[str, str]
    evidence: Mapping[str, Evidence]  # the board's evidence by id
    released: set[str]  # ids of the evidence Management may open


def _card_context(db: Session, inv: Investigation, live: _Live, vetted_ids: set[str]) -> _CardContext:
    return _CardContext(
        chips=chips_for_cards(db, inv.id, [c.id for c in live.cards]),
        names=names_for(db, [c.author_id for c in live.cards]),
        evidence={e.id: e for e in live.evidence},
        released={e.id for e in live.evidence if _is_released(e, vetted_ids)},
    )


def _live_card(card: Card, ctx: _CardContext) -> dict[str, Any]:
    """A card as Management's live view shows it. A card that is text evidence carries no text:
    its body is the raw evidence, which Management never reads here, as in a version snapshot (nor
    a query's link to its search, which repeats the query); nor does it count the earlier texts of
    its edit history, which Management may not read either. An image or file card carries its
    evidence once that is released, so the image or the download shows; other cards carry none."""
    evidence = ctx.evidence.get(card.evidence_id or "")
    if withholds_text(evidence):
        return dict(withheld_card(card, ctx.names))
    shown = evidence if evidence is not None and evidence.id in ctx.released and card.kind in MEDIA_CARDS else None
    return {**ser_card(card, ctx.chips.get(card.id, []), ctx.names, shown), TEXT_WITHHELD_KEY: False}


def live_investigation(db: Session, p: Principal, inv: Investigation) -> dict[str, Any]:
    """A board Management may open live: cards, events, observables, and evidence metadata, each
    badged vetted (in a version the reader may see) or working (in none), and its reports."""
    live = _load_live(db, inv)
    ctx = load_event_context(db, live.events)
    v_events = vetted(db, p, RefType.EVENT, [e.id for e in live.events])
    v_obs = vetted(db, p, RefType.OBSERVABLE, [o.id for _, o in live.observables])
    v_ev = vetted(db, p, RefType.EVIDENCE, [e.id for e in live.evidence])
    cards = _card_context(db, inv, live, v_ev)
    return {
        "investigation": ser_investigation(inv),
        "workspace_name": _workspace_name(db, inv.workspace_id),
        "cards": [_live_card(c, cards) for c in live.cards],
        "events": [{**event_dict(e, *ctx), "vetted": e.id in v_events} for e in live.events],
        "observables": [_observable_out(link, o, v_obs) for link, o in live.observables],
        "evidence": [_evidence_out(e, v_ev) for e in live.evidence],
        "ttp_reports": _live_ttp_rows(db, p, inv),
    }


# ---- comments and read receipts -----------------------------------------------------------


@dataclass(frozen=True)
class CommentTarget:
    """What a Management comment on a live investigation is anchored to, if anything."""

    version_id: str | None = None
    ttp_report_id: str | None = None


def _anchored_report(db: Session, p: Principal, target: CommentTarget) -> TTPReport | None:
    """The report a comment anchors to: a version's report, or a report whose current version the reader may see."""
    if target.version_id:
        ver = get_version(db, p, target.version_id)
        return db.get(TTPReport, ver.ttp_report_id)
    if not target.ttp_report_id:
        return None
    t = db.get(TTPReport, target.ttp_report_id)
    if t is None or not (
        t.current_version_id and management_version_visible(p, db.get_one(Version, t.current_version_id))
    ):
        raise not_found("The TTP report was not found")
    return t


def management_comment(
    db: Session,
    p: Principal,
    inv: Investigation,
    *,
    body: str,
    target: CommentTarget,
    suggestion: dict[str, Any] | None,
) -> Card:
    """Post Management's comment on the live investigation, anchored to a report when the target
    names one; only an anchored comment may carry a suggestion.

    Raises:
        HTTPException: 404 for a report Management cannot see or of another workspace; 422 for a
            suggestion without a report, or an empty comment.
    """
    t = _anchored_report(db, p, target)
    if t is not None and t.workspace_id != inv.workspace_id:
        raise not_found("The TTP report was not found")
    if t is not None:
        return ttp_service.comment(db, p, t, body, kind=CardKind.MANAGEMENT, suggestion=suggestion, inv=inv)
    if suggestion:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "A suggestion needs the report it applies to")
    if not body.strip():
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Write the comment")
    return service.post_card(db, p, inv, body.strip(), kind=CardKind.MANAGEMENT, role=AuthorRole.MANAGEMENT)


def acknowledge(db: Session, p: Principal, *, target_type: str, target_id: str, note: str) -> None:
    """Record the reader's read receipt (once; a second acknowledgement changes nothing, also when
    the two arrive at the same instant)."""
    receipt = {"org_id": p.org_id, "user_id": p.id, "target_type": target_type, "target_id": target_id}
    if insert_missing(db, Acknowledgement, {**receipt, "note": note or None}, key=ACKNOWLEDGEMENT_KEY):
        audit(db, p, f"{target_type}.acknowledged", target_type=target_type, target_id=target_id)
