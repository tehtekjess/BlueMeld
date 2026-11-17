"""Deciding action requests: the Intel cell endorses, returns or declines a raised request;
Management approves (maybe with a narrower scope) or denies an endorsed one. In the fast lane, the
Intel lead approves an urgent request it has not yet endorsed, on the incident commander's word.
Every approval records whose authority it rests on (`authority.py`), and whoever raised a request
decides nothing on it unless the organization allows it (SPEC 2.9).

Each decision records a history step, posts a status card on the board, and tells the queues.
The routes check who may decide; these functions hold the request (`core.locks`), so two decisions
on it happen one at a time, and then check its state.
"""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..boards.models import Investigation
from ..core.audit import audit
from ..core.locks import lock_and_reload
from ..core.models import Organization
from ..core.principal import Principal
from ..db import utcnow
from . import authority as authorities
from . import trail
from .models import ActionRequest, ActionStatus, ActionType, Urgency
from .service import MAX_SCOPE_CHARS

# The history steps whose author wrote what a request asks for: raising it, and resubmitting it.
AUTHORING_STEPS = frozenset({ActionStatus.RAISED, "resubmitted"})


def authors(ar: ActionRequest) -> set[str]:
    """Who wrote what the request asks for: whoever raised it, and whoever resubmitted it since."""
    steps = {str(h.get("by")) for h in ar.history or [] if h.get("action") in AUTHORING_STEPS and h.get("by")}
    return steps | ({ar.raised_by} if ar.raised_by else set())


def _decides_own(db: Session, p: Principal, ar: ActionRequest, decision: str) -> None:
    """Refuse a decision by whoever raised or resubmitted the request (409), unless the organization
    allows it; an allowed one that lets the request on (endorsed, approved) is audited as such."""
    if p.id not in authors(ar):
        return
    org = db.get(Organization, ar.org_id)
    if org is None or not org.allow_self_approval:
        raise HTTPException(409, "Someone else must decide on a request you raised")
    if decision in {ActionStatus.ENDORSED, ActionStatus.APPROVED}:
        audit(db, p, "action_request.self_approved", target_type="action_request", target_id=ar.id, decision=decision)


def endorse(db: Session, p: Principal, ar: ActionRequest, note: str = "") -> None:
    """The Intel cell endorses a raised request; it goes to Management for a decision."""
    lock_and_reload(db, ar)
    trail.require_status(ar, ActionStatus.RAISED)
    _decides_own(db, p, ar, ActionStatus.ENDORSED)
    inv, at = trail.load(db, ar)
    ar.status = ActionStatus.ENDORSED
    ar.endorsed_by = p.id
    ar.endorsed_at = utcnow()
    ar.intel_note = note or None
    trail.record(ar, p, ActionStatus.ENDORSED, note)
    cell = trail.intel_label(db, ar)
    trail.status_card(
        db, p, ar, inv=inv, text=f"{trail.label(at)} on {ar.target}: endorsed by the {cell}, awaiting approval."
    )
    trail.announce(db, "action_request.endorsed", ar, inv=inv, at=at)
    audit(db, p, "action_request.endorsed", target_type="action_request", target_id=ar.id)
    trail.notify(db, ar, inv)


def intel_return(db: Session, p: Principal, ar: ActionRequest, note: str) -> None:
    """The Intel cell returns a raised request to the team for more evidence; `note` says what."""
    lock_and_reload(db, ar)
    trail.require_status(ar, ActionStatus.RAISED)
    if not note.strip():
        raise HTTPException(422, "Say what evidence is missing")
    _decides_own(db, p, ar, ActionStatus.RETURNED)
    inv, at = trail.load(db, ar)
    ar.status = ActionStatus.RETURNED
    ar.intel_note = note
    trail.record(ar, p, ActionStatus.RETURNED, note)
    trail.status_card(
        db, p, ar, inv=inv, text=f"{trail.label(at)} on {ar.target}: returned for more evidence.\n\n{note}"
    )
    trail.announce(db, "action_request.returned", ar, inv=inv, at=at, note=note)
    audit(db, p, "action_request.returned", target_type="action_request", target_id=ar.id)
    trail.notify(db, ar, inv)


def decline(db: Session, p: Principal, ar: ActionRequest, note: str) -> None:
    """The Intel cell declines a raised or returned request."""
    lock_and_reload(db, ar)
    trail.require_status(ar, ActionStatus.RAISED, ActionStatus.RETURNED)
    _decides_own(db, p, ar, ActionStatus.DECLINED)
    inv, at = trail.load(db, ar)
    ar.status = ActionStatus.DECLINED
    ar.intel_note = note
    trail.record(ar, p, ActionStatus.DECLINED, note)
    cell = trail.intel_label(db, ar)
    trail.status_card(
        db, p, ar, inv=inv, text=f"{trail.label(at)} on {ar.target}: declined by the {cell}." + _paragraph(note)
    )
    trail.announce(db, "action_request.declined", ar, inv=inv, at=at, note=note)
    audit(db, p, "action_request.declined", target_type="action_request", target_id=ar.id)
    trail.notify(db, ar, inv)


@dataclass(frozen=True)
class Approval:
    """What an approval says: a narrower scope (kept when it differs from the request's), a note
    for the executor, whose authority it rests on, and whether it is the Intel lead's in the fast
    lane, before endorsement."""

    approved_scope: str | None = None
    note: str = ""
    given: authorities.AuthorityIn | None = None
    fast_lane: bool = False


def approve(db: Session, p: Principal, ar: ActionRequest, approval: Approval = Approval()) -> None:
    """Approve a request and route it to its executor group: an endorsed one (Management, or an
    approving service account), or in the fast lane an urgent one still waiting for endorsement
    (the Intel lead, on the incident commander's word). The approval records whose authority it
    rests on."""
    lock_and_reload(db, ar)
    _check_approvable(db, ar, fast_lane=approval.fast_lane)
    _decides_own(db, p, ar, ActionStatus.APPROVED)
    inv, at = trail.load(db, ar)
    ar.authority = dict(authorities.resolve(p, at, approval.given, fast_lane=approval.fast_lane))
    now = utcnow()
    if approval.fast_lane:  # the Intel lead's approval is its endorsement too
        ar.endorsed_by, ar.endorsed_at = p.id, now
    ar.status = ActionStatus.APPROVED
    ar.decided_by = p.id
    ar.decided_at = now
    ar.decision_note = approval.note or None
    if _narrows(ar, approval.approved_scope):
        ar.approved_scope = (approval.approved_scope or "").strip()[:MAX_SCOPE_CHARS]
    _record_approval(db, p, ar, at, inv=inv, approval=approval)
    trail.announce(
        db,
        "action_request.approved",
        ar,
        inv=inv,
        at=at,
        approved_scope=ar.approved_scope,
        authority=ar.authority,
        by_intel_lead=approval.fast_lane,
    )
    audit(
        db,
        p,
        "action_request.approved",
        target_type="action_request",
        target_id=ar.id,
        narrowed=bool(ar.approved_scope),
        authority=ar.authority["kind"],
        by_intel_lead=approval.fast_lane,
    )
    trail.notify(db, ar, inv)


def _check_approvable(db: Session, ar: ActionRequest, *, fast_lane: bool) -> None:
    """Raise 409 unless the request may be approved now: an endorsed one, or in the fast lane an
    urgent one still waiting for endorsement."""
    if fast_lane:
        trail.require_status(ar, ActionStatus.RAISED)
        if ar.urgency != Urgency.URGENT:
            cell = trail.intel_label(db, ar)
            raise HTTPException(409, f"Only an urgent request can be approved by the {cell} lead; endorse this one")
        return
    if ar.status == ActionStatus.RAISED:
        raise HTTPException(409, "Only an endorsed request can be approved")
    trail.require_status(ar, ActionStatus.ENDORSED)


def _record_approval(
    db: Session, p: Principal, ar: ActionRequest, at: ActionType | None, *, inv: Investigation, approval: Approval
) -> None:
    """The approval's history step and status card, naming who approved it on whose authority."""
    by = f" by the {trail.intel_label(db, ar)} lead" if approval.fast_lane else ""
    on_whose = authorities.sentence(ar.authority)
    note = "; ".join(x for x in (on_whose, approval.note or ar.approved_scope or "") if x)
    trail.record(ar, p, _approval_step(ar, by, fast_lane=approval.fast_lane), note or None)
    trail.status_card(db, p, ar, inv=inv, text=_approval_card(ar, at, by, on_whose))


def _approval_step(ar: ActionRequest, by: str, *, fast_lane: bool) -> str:
    """The history step's action: "approved", by the Intel lead in the fast lane, narrowed or not."""
    return f"approved{by}{' (urgent)' if fast_lane else ''}{' (narrowed)' if ar.approved_scope else ''}"


def _approval_card(ar: ActionRequest, at: ActionType | None, by: str, on_whose: str) -> str:
    """The board's card: what was approved, by whom, on whose authority, its scope, and where it goes."""
    whose = f", {on_whose}" if on_whose else ""
    scope = f" with a narrower scope: {ar.approved_scope}" if ar.approved_scope else ""
    return f"{trail.label(at)} on {ar.target}: approved{by}{whose}{scope}; routed to {ar.executor_group}."


def deny(db: Session, p: Principal, ar: ActionRequest, note: str) -> None:
    """Management denies an endorsed request."""
    lock_and_reload(db, ar)
    # Management decides only what the Intel cell has endorsed (the UI offers Deny there only)
    if ar.status == ActionStatus.RAISED:
        raise HTTPException(409, f"Only a request the {trail.intel_label(db, ar)} has endorsed can be denied")
    trail.require_status(ar, ActionStatus.ENDORSED)
    _decides_own(db, p, ar, ActionStatus.DENIED)
    inv, at = trail.load(db, ar)
    ar.status = ActionStatus.DENIED
    ar.decided_by = p.id
    ar.decided_at = utcnow()
    ar.decision_note = note or None
    trail.record(ar, p, ActionStatus.DENIED, note)
    trail.status_card(db, p, ar, inv=inv, text=f"{trail.label(at)} on {ar.target}: denied." + _paragraph(note))
    trail.announce(db, "action_request.denied", ar, inv=inv, at=at, note=note)
    audit(db, p, "action_request.denied", target_type="action_request", target_id=ar.id)
    trail.notify(db, ar, inv)


def _narrows(ar: ActionRequest, approved_scope: str | None) -> bool:
    """Whether Management gave a scope, and it differs from the one requested."""
    given = (approved_scope or "").strip()
    return bool(given) and given != (ar.scope or "").strip()


def _paragraph(note: str) -> str:
    """A note as a paragraph after a card's first line; nothing for an empty note."""
    return f"\n\n{note}" if note else ""
