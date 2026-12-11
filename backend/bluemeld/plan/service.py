"""A team's plan, its top: the working theory and what the team knows (SPEC 2.21).

Management and the Intel cell write the working theory directly, each version kept, and approve or decline a
change someone on the team suggests; one suggestion waits at a time. Everyone who reads the plan adds, edits and
removes facts and assumptions, and rules an assumption out. Service functions never commit."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.locks import lock
from ..core.models import Workspace
from ..core.principal import Principal, org_of
from ..core.scoping import not_found, require
from ..core.written_text import checked_text
from ..db import as_utc, utcnow
from ..realtime import publish
from ..serialize import names_for
from .models import KNOWN_KINDS, KnownKind, PlanKnown, PlanTheory, TheoryState

MAX_THEORY_CHARS: Final = 4000
MAX_KNOWN_CHARS: Final = 1000
MAX_SOURCE_CHARS: Final = 500


def decides(p: Principal) -> bool:
    """Whether the person changes the plan directly (its working theory, its hypotheses, its questions) and decides
    suggestions: Management or the Intel cell. Anyone else on the team suggests."""
    return p.is_intel or p.is_management


def require_decider(db: Session, p: Principal, what: str) -> None:
    """403 "Only {Management} and the {Intel cell} {what}" for anyone else."""
    if not decides(p):
        labels = org_of(db, p).labels()
        require(False, f"Only {labels['management']} and the {labels['intel_cell']} {what}")


def orders(p: Principal, ws: Workspace) -> bool:
    """Whether the person sets the order of the team's questions, and who owns each: those who decide, and the team's
    lead."""
    return decides(p) or p.is_lead(ws.id)


def require_orderer(db: Session, p: Principal, ws: Workspace, what: str) -> None:
    """403 "Only {Management}, the {Intel cell} and the team's lead {what}" for anyone else."""
    if not orders(p, ws):
        labels = org_of(db, p).labels()
        require(False, f"Only {labels['management']}, the {labels['intel_cell']} and the team's lead {what}")


def works(p: Principal, ws: Workspace) -> bool:
    """Whether the person works on the team's investigation plans: the team does, and the Intel cell. Management reads
    them."""
    return p.is_intel or p.in_workspace(ws.id)


def require_worker(db: Session, p: Principal, ws: Workspace) -> None:
    """403 "Only the team and the {Intel cell} work on an investigation plan" for anyone else."""
    if not works(p, ws):
        intel_cell = org_of(db, p).labels()["intel_cell"]
        require(False, f"Only the team and the {intel_cell} work on an investigation plan")


# ---- the working theory ----------------------------------------------------------------------------------


def _in_state(db: Session, ws_id: str, state: TheoryState) -> PlanTheory | None:
    return db.scalars(
        select(PlanTheory)
        .where(PlanTheory.workspace_id == ws_id, PlanTheory.state == state)
        .order_by(PlanTheory.written_at.desc())
    ).first()


def current_theory(db: Session, ws_id: str) -> PlanTheory | None:
    """The working theory the team works from; None before anyone writes one."""
    return _in_state(db, ws_id, TheoryState.CURRENT)


def waiting_suggestion(db: Session, ws_id: str) -> PlanTheory | None:
    """The change to the working theory waiting for approval, if one is."""
    return _in_state(db, ws_id, TheoryState.SUGGESTED)


def teams_waiting(db: Session, p: Principal) -> list[str]:
    """The teams (by id) whose working theory has a change waiting for approval, for those who decide it.

    Raises:
        HTTPException: 403 for anyone but Management and the Intel cell.
    """
    require_decider(db, p, "approve what the teams suggest")
    rows = select(PlanTheory.workspace_id).where(
        PlanTheory.org_id == p.org_id, PlanTheory.state == TheoryState.SUGGESTED
    )
    return sorted(set(db.scalars(rows).all()))


def became_current(v: PlanTheory) -> datetime:
    """When a version became the working theory: when it was written, or for a suggestion, when it was
    approved."""
    return v.decided_at or v.written_at


def versions(db: Session, ws_id: str) -> list[PlanTheory]:
    """The current working theory and every earlier version, the newest first."""
    rows = db.scalars(
        select(PlanTheory).where(
            PlanTheory.workspace_id == ws_id, PlanTheory.state.in_((TheoryState.CURRENT, TheoryState.EARLIER))
        )
    ).all()
    return sorted(rows, key=lambda v: (v.state != TheoryState.CURRENT, -as_utc(became_current(v)).timestamp()))


def earlier_count(db: Session, ws_id: str) -> int:
    """How many earlier versions the working theory has."""
    return sum(1 for v in versions(db, ws_id) if v.state == TheoryState.EARLIER)


def _make_current(db: Session, ws_id: str, suggestion: PlanTheory) -> None:
    """Make an approved suggestion the working theory; the one it replaces becomes earlier."""
    old = current_theory(db, ws_id)
    if old is not None:
        old.state = TheoryState.EARLIER
    suggestion.state = TheoryState.CURRENT


def write_theory(db: Session, p: Principal, ws: Workspace, text: str) -> PlanTheory:
    """Write the working theory: directly for Management and the Intel cell, as a suggestion for anyone else.
    Changes to a team's working theory are made one at a time (its row is held until the commit).

    Raises:
        HTTPException: 422 for an empty or long theory, or one the same as the current one; 409 when someone
            else's suggestion is already waiting.
    """
    text = checked_text(text, limit=MAX_THEORY_CHARS, empty="Write the working theory", what="the working theory")
    lock(db, ws)
    current = current_theory(db, ws.id)
    if current is not None and current.text == text:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "The working theory already says that")
    version = PlanTheory(org_id=ws.org_id, workspace_id=ws.id, text=text, written_by=p.id, written_at=utcnow())
    if decides(p):
        if current is not None:
            current.state = TheoryState.EARLIER
        version.state = TheoryState.CURRENT
        audit(db, p, "plan.theory_changed", target_type="workspace", target_id=ws.id)
    else:
        _replace_own_suggestion(db, p, ws)
        version.state = TheoryState.SUGGESTED
        audit(db, p, "plan.theory_suggested", target_type="workspace", target_id=ws.id)
    db.add(version)
    db.flush()
    announce(db, ws.id)
    return version


def _replace_own_suggestion(db: Session, p: Principal, ws: Workspace) -> None:
    """Make way for a new suggestion: the person's own waiting one is withdrawn; someone else's is a 409."""
    waiting = waiting_suggestion(db, ws.id)
    if waiting is None:
        return
    if waiting.written_by == p.id:
        waiting.state, waiting.decided_by, waiting.decided_at = TheoryState.WITHDRAWN, p.id, utcnow()
        return
    who = names_for(db, [waiting.written_by]).get(waiting.written_by or "", "Someone")
    raise HTTPException(
        HTTPStatus.CONFLICT,
        f"{who}'s change to the working theory is waiting for approval. It has to be approved or declined first.",
    )


def decide(db: Session, p: Principal, ws: Workspace, *, approve: bool) -> PlanTheory:
    """Approve the waiting change to the working theory, which becomes the current version, or decline it.

    Raises:
        HTTPException: 403 for anyone but Management and the Intel cell; 409 when no change is waiting.
    """
    require_decider(db, p, "approve the working theory")
    lock(db, ws)
    waiting = waiting_suggestion(db, ws.id)
    if waiting is None:
        raise HTTPException(HTTPStatus.CONFLICT, "No change to the working theory is waiting for approval")
    waiting.decided_by, waiting.decided_at = p.id, utcnow()
    if approve:
        _make_current(db, ws.id, waiting)
        audit(db, p, "plan.suggestion_approved", target_type="workspace", target_id=ws.id)
    else:
        waiting.state = TheoryState.DECLINED
        audit(db, p, "plan.suggestion_declined", target_type="workspace", target_id=ws.id)
    announce(db, ws.id)
    return waiting


def withdraw(db: Session, p: Principal, ws: Workspace) -> None:
    """Withdraw the change to the working theory the person suggested; the working theory stays as it is.

    Raises:
        HTTPException: 409 when no change is waiting; 403 when someone else suggested it.
    """
    lock(db, ws)
    waiting = waiting_suggestion(db, ws.id)
    if waiting is None:
        raise HTTPException(HTTPStatus.CONFLICT, "No change to the working theory is waiting for approval")
    require(waiting.written_by == p.id, "Only the person who suggested a change withdraws it")
    waiting.state, waiting.decided_by, waiting.decided_at = TheoryState.WITHDRAWN, p.id, utcnow()
    audit(db, p, "plan.suggestion_withdrawn", target_type="workspace", target_id=ws.id)
    announce(db, ws.id)


# ---- what we know ---------------------------------------------------------------------------------------


def known(db: Session, ws_id: str) -> Sequence[PlanKnown]:
    """The team's facts and assumptions, newest first."""
    return db.scalars(
        select(PlanKnown).where(PlanKnown.workspace_id == ws_id).order_by(PlanKnown.added_at.desc(), PlanKnown.id)
    ).all()


def get_known(db: Session, ws: Workspace, known_id: str) -> PlanKnown:
    """A fact or assumption on this team's plan, as it is now; 404 otherwise."""
    db.flush()  # what this request changed in it already is kept
    item = db.get(PlanKnown, known_id, populate_existing=True)
    if item is None or item.workspace_id != ws.id:
        raise not_found("The fact or assumption was not found")
    return item


def _hold_known(db: Session, ws: Workspace, item: PlanKnown) -> None:
    """Take the team's row, so its plan is changed one request at a time, and read a fact or assumption again; 404
    when it was removed meanwhile."""
    lock(db, ws)
    get_known(db, ws, item.id)


def add_known(db: Session, p: Principal, ws: Workspace, *, kind: str, text: str, source: str) -> PlanKnown:
    """Add a fact or an assumption to the team's plan.

    Raises:
        HTTPException: 422 for an unknown kind, an empty or long text, or a long source.
    """
    if kind not in KNOWN_KINDS:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Choose whether it is a fact or an assumption")
    what = "the fact" if kind == KnownKind.FACT else "the assumption"
    item = PlanKnown(
        org_id=ws.org_id,
        workspace_id=ws.id,
        kind=kind,
        text=checked_text(text, limit=MAX_KNOWN_CHARS, empty=f"Write {what}", what=what),
        source=checked_text(source, limit=MAX_SOURCE_CHARS, empty=None, what="the source"),
        added_by=p.id,
    )
    db.add(item)
    db.flush()
    audit(db, p, "plan.known_added", target_type="plan_known", target_id=item.id, kind=kind)
    announce(db, ws.id)
    return item


@dataclass(frozen=True)
class KnownEdit:
    """What a change of a fact or an assumption asks for; None for what it leaves alone."""

    text: str | None = None
    source: str | None = None
    ruled_out: bool | None = None


def edit_known(db: Session, p: Principal, ws: Workspace, item: PlanKnown, *, wanted: KnownEdit) -> None:
    """Change a fact or assumption: its words, its source, or whether an assumption is ruled out.

    Raises:
        HTTPException: 404 when it was removed meanwhile; 422 for an empty or long text, a long source, or ruling out
            a fact.
    """
    _hold_known(db, ws, item)
    what = "the fact" if item.kind == KnownKind.FACT else "the assumption"
    if wanted.text is not None:
        item.text = checked_text(wanted.text, limit=MAX_KNOWN_CHARS, empty=f"Write {what}", what=what)
    if wanted.source is not None:
        item.source = checked_text(wanted.source, limit=MAX_SOURCE_CHARS, empty=None, what="the source")
    if wanted.ruled_out is not None:
        _rule_out(p, item, wanted.ruled_out)
    item.updated_at = utcnow()
    audit(db, p, "plan.known_changed", target_type="plan_known", target_id=item.id)
    announce(db, item.workspace_id)


def _rule_out(p: Principal, item: PlanKnown, ruled_out: bool) -> None:
    if item.kind != KnownKind.ASSUMPTION:
        raise HTTPException(HTTPStatus.UNPROCESSABLE_ENTITY, "Only an assumption is ruled out")
    item.ruled_out_by, item.ruled_out_at = (p.id, utcnow()) if ruled_out else (None, None)


def remove_known(db: Session, p: Principal, ws: Workspace, item: PlanKnown) -> None:
    """Take a fact or assumption off the team's plan; 404 when it was removed meanwhile."""
    _hold_known(db, ws, item)
    audit(db, p, "plan.known_removed", target_type="plan_known", target_id=item.id, kind=item.kind)
    db.delete(item)
    announce(db, item.workspace_id)


def announce(db: Session, ws_id: str) -> None:
    """Tell the team, the Intel cell and Management that the team's plan changed."""
    publish(db, f"ws:{ws_id}", "plan")
    publish(db, "intel", "plan", workspace_id=ws_id)
    publish(db, "mgmt", "plan", workspace_id=ws_id)
