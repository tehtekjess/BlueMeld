"""Suggest and approve, for the rows a team's plan lists (SPEC 2.21): the columns they share, and the rules.

A row is on the plan, or suggested and waiting for Management or the Intel cell; once it was declined, withdrawn or
removed it is kept and shown nowhere. A change suggested to a row is a row of its own: it names the row it would
change and the fields it sets, so approving it copies those alone and never undoes an edit made while it waited.

A team's plan is changed one request at a time: each takes the team's row first, then the plan rows it decides on, by
id (`hold`), and the organization's row only as it commits (`core/principal.py`). Another order deadlocks on PostgreSQL.
Nothing here commits."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from datetime import datetime
from enum import StrEnum
from http import HTTPStatus
from typing import ClassVar, Final, TypeVar

from fastapi import HTTPException
from sqlalchemy import ForeignKey, String, func, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from ..core.audit import audit
from ..core.locks import lock, lock_and_reload
from ..core.models import Workspace
from ..core.principal import Principal, org_of
from ..core.scoping import not_found, require
from ..db import Base, JSONType, UTCDateTime, utcnow
from ..serialize import names_for

# How many suggestions may wait on one team's plan at once, so what has to be decided stays short.
MAX_WAITING: Final = 20


class ItemState(StrEnum):
    """Where a row stands: on the plan (`current`), waiting (`suggested`), a suggested change that was approved and
    copied into its target (`applied`), or kept and shown nowhere."""

    CURRENT = "current"
    SUGGESTED = "suggested"
    DECLINED = "declined"
    WITHDRAWN = "withdrawn"
    APPLIED = "applied"
    REMOVED = "removed"


class Act(StrEnum):
    """What is done with a row, as its audit entry names it: `plan.hypothesis_added`."""

    ADDED = "added"
    SUGGESTED = "suggested"
    CHANGED = "changed"
    CHANGE_SUGGESTED = "change_suggested"
    APPROVED = "approved"
    DECLINED = "declined"
    WITHDRAWN = "withdrawn"
    REMOVED = "removed"


# The states a row is kept in and shown nowhere.
SET_ASIDE_STATES: Final = (ItemState.DECLINED, ItemState.WITHDRAWN, ItemState.REMOVED)
# The states of what a plan shows: what is on it, and what waits.
SHOWN_STATES: Final = (ItemState.CURRENT, ItemState.SUGGESTED)


class SuggestedRow(Base):
    """A row a team's plan lists: what suggesting and approving it keeps."""

    __abstract__ = True
    # what a message calls one, and several
    noun: ClassVar[str]
    nouns: ClassVar[str]

    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    state: Mapped[str] = mapped_column(String(10), default=ItemState.CURRENT)
    # on a suggested change: the row it would change, and the fields it sets (the rest are left empty)
    changes_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    change_fields: Mapped[list[str]] = mapped_column(JSONType, default=list)
    created_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    # who approved, declined, withdrew or removed it, and when; for one added directly, nobody
    decided_by: Mapped[str | None] = mapped_column(String(40), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


RowT = TypeVar("RowT", bound=SuggestedRow)


# ---- reading --------------------------------------------------------------------------------------------


def shown(db: Session, kind: type[RowT], ws_id: str) -> list[RowT]:
    """The rows of one kind on a team's plan, and those waiting for approval (suggested changes among them), oldest
    first."""
    rows = db.scalars(
        select(kind).where(kind.workspace_id == ws_id, kind.state.in_(SHOWN_STATES)).order_by(kind.created_at, kind.id)
    )
    return list(rows.all())


def waiting_changes(db: Session, kind: type[RowT], ids: Sequence[str]) -> dict[str, RowT]:
    """The change waiting for approval on each of these rows that has one, by the row's id."""
    rows = db.scalars(select(kind).where(kind.changes_id.in_(ids), kind.state == ItemState.SUGGESTED)).all()
    return {change.changes_id: change for change in rows if change.changes_id}


def teams_waiting(db: Session, kind: type[SuggestedRow], org_id: str) -> list[str]:
    """The organization's teams (by id) with a row of this kind, or a change to one, waiting for approval."""
    waiting = select(kind.workspace_id).where(kind.org_id == org_id, kind.state == ItemState.SUGGESTED)
    return sorted(set(db.scalars(waiting).all()))


def current_count(db: Session, kind: type[SuggestedRow], ws_id: str) -> int:
    """How many rows of this kind are on the team's plan."""
    current = select(func.count()).select_from(kind).where(kind.workspace_id == ws_id, kind.state == ItemState.CURRENT)
    return int(db.scalar(current) or 0)


def _waiting_count(db: Session, ws_id: str) -> int:
    """How many suggestions of every kind wait on the team's plan, changes among them."""
    kinds = SuggestedRow.__subclasses__()
    waiting = [
        select(func.count()).select_from(k).where(k.workspace_id == ws_id, k.state == ItemState.SUGGESTED)
        for k in kinds
    ]
    return sum(int(db.scalar(count) or 0) for count in waiting)


# ---- what a row may be asked to do ------------------------------------------------------------------------


def hold(db: Session, ws: Workspace, *rows: SuggestedRow) -> None:
    """Take the team's row, so its plan is changed one request at a time, then `rows` by id, each read again: what
    another request changed in them before it committed is seen. The rows are taken too because a change to one row
    alone may hold that row and not the team's."""
    lock(db, ws)
    for row in sorted(rows, key=lambda r: r.id):
        lock_and_reload(db, row)


def hold_current(db: Session, ws: Workspace, row: SuggestedRow) -> None:
    """Take the team's row and a row on its plan (`hold`); refuse one that is not on it (`require_current`)."""
    hold(db, ws, row)
    require_current(row)


def is_waiting_new(row: SuggestedRow) -> bool:
    """Whether the row is a suggestion of its own waiting for approval, and not a change to another."""
    return row.state == ItemState.SUGGESTED and row.changes_id is None


def is_own_waiting(p: Principal, row: SuggestedRow) -> bool:
    """Whether the row is a suggestion of its own that the person made and that is still waiting."""
    return is_waiting_new(row) and row.created_by == p.id


def require_waiting(row: SuggestedRow) -> None:
    """409 unless the row is waiting for approval, a suggestion of its own or a change to another row."""
    if row.state != ItemState.SUGGESTED:
        raise HTTPException(HTTPStatus.CONFLICT, "That suggestion is not waiting for approval")


def require_current(row: SuggestedRow) -> None:
    """Refuse anything but a row on the plan.

    Raises:
        HTTPException: 409 for a suggestion, which is approved or declined as it is first; 404 for a change to another
            row, and for one that is no longer on the plan.
    """
    if is_waiting_new(row):
        raise HTTPException(HTTPStatus.CONFLICT, f"Approve the suggested {row.noun} first")
    if row.state != ItemState.CURRENT:
        raise not_found(f"The {row.noun} was not found")


def check_room(db: Session, p: Principal, ws_id: str) -> None:
    """409 when as many suggestions as may wait on the team's plan are waiting. Call it with the team's row held."""
    db.flush()  # one this request withdrew no longer counts
    if _waiting_count(db, ws_id) >= MAX_WAITING:
        labels = org_of(db, p).labels()
        raise HTTPException(
            HTTPStatus.CONFLICT,
            f"{MAX_WAITING} suggestions are waiting for approval on this plan: {labels['management']} or the "
            f"{labels['intel_cell']} approves or declines them before more are suggested",
        )


def check_not_full(db: Session, kind: type[SuggestedRow], ws_id: str, *, most: int) -> None:
    """409 when the team's plan holds `most` rows of this kind, as many as it may. Call it with the team's row held."""
    if current_count(db, kind, ws_id) >= most:
        raise HTTPException(HTTPStatus.CONFLICT, f"Keep to {most} {kind.nouns}: remove one first")


# ---- adding and changing one ------------------------------------------------------------------------------


def record(db: Session, p: Principal, row: SuggestedRow, act: Act, **detail: object) -> None:
    """Audit what was done with a row. A change is recorded on the row it would change, with its own id and the fields
    it sets."""
    change = {"change": row.id, "fields": row.change_fields} if row.changes_id else {}
    audit(
        db,
        p,
        f"plan.{row.noun}_{act}",
        target_type=f"plan_{row.noun}",
        target_id=row.changes_id or row.id,
        workspace_id=row.workspace_id,
        **change,
        **detail,
    )


def _store(db: Session, row: SuggestedRow, state: ItemState) -> None:
    row.state = state
    db.add(row)
    db.flush()


def add(db: Session, p: Principal, row: SuggestedRow, **detail: object) -> None:
    """Put a new row on the team's plan; `detail` goes in its audit entry. Call it with the team's row held, as every
    function here that stores one."""
    _store(db, row, ItemState.CURRENT)
    record(db, p, row, Act.ADDED, **detail)


def suggest(db: Session, p: Principal, row: SuggestedRow, **detail: object) -> None:
    """Suggest a new row, for Management or the Intel cell to approve; 409 when as many suggestions as may wait are."""
    check_room(db, p, row.workspace_id)
    _store(db, row, ItemState.SUGGESTED)
    record(db, p, row, Act.SUGGESTED, **detail)


def suggest_again(db: Session, p: Principal, old: RowT, new: RowT) -> None:
    """Suggest a row again in other words: `new` takes the waiting one's place, so nobody approves words they haven't
    seen."""
    settle(p, old, ItemState.WITHDRAWN)
    _store(db, new, ItemState.SUGGESTED)
    record(db, p, new, Act.SUGGESTED, replaces=old.id)


def changed(db: Session, p: Principal, row: SuggestedRow, fields: Sequence[str]) -> None:
    """Record a change made to a row on the plan, and the fields it set."""
    row.updated_at = utcnow()
    record(db, p, row, Act.CHANGED, fields=list(fields))


def settle(p: Principal, row: SuggestedRow, state: ItemState) -> None:
    """Record what was decided about a row, by whom and when."""
    now = utcnow()
    row.state, row.decided_by, row.decided_at, row.updated_at = state, p.id, now, now


def suggest_change(
    db: Session, p: Principal, target: RowT, *, fields: Sequence[str], values: Mapping[str, object]
) -> RowT:
    """Suggest a change to a row on the plan, in place of the person's own waiting one. Call it with the team's row
    held.

    Args:
        db: The request's session.
        p: Who suggests it.
        target: The row it would change.
        fields: The fields it sets, all that approving it copies.
        values: The values of those of them that are columns.

    Returns:
        The change, waiting for approval.

    Raises:
        HTTPException: 409 when someone else's change to the row is waiting, or as many suggestions as may wait are.
    """
    _make_way(db, p, target)
    check_room(db, p, target.workspace_id)
    change = type(target)(
        org_id=target.org_id,
        workspace_id=target.workspace_id,
        changes_id=target.id,
        change_fields=list(fields),
        created_by=p.id,
        **values,
    )
    _store(db, change, ItemState.SUGGESTED)
    record(db, p, change, Act.CHANGE_SUGGESTED)
    return change


def _make_way(db: Session, p: Principal, target: SuggestedRow) -> None:
    """Make way for a new change to a row: the person's own waiting one is withdrawn; someone else's is a 409."""
    waiting = waiting_changes(db, type(target), [target.id]).get(target.id)
    if waiting is None:
        return
    if waiting.created_by == p.id:
        settle(p, waiting, ItemState.WITHDRAWN)
        return
    who = names_for(db, [waiting.created_by]).get(waiting.created_by or "", "Someone")
    raise HTTPException(
        HTTPStatus.CONFLICT,
        f"{who}'s change to this {target.noun} is waiting for approval. It has to be approved or declined first.",
    )


# ---- deciding -------------------------------------------------------------------------------------------


def approve(
    db: Session,
    p: Principal,
    ws: Workspace,
    row: RowT,
    *,
    join: Callable[[RowT], None],
    apply: Callable[[RowT, RowT], None],
) -> RowT:
    """Approve a suggestion: a new row goes on the plan; a change is made to the row it names, the fields it sets and
    no others.

    Args:
        db: The request's session.
        p: Who approves it.
        ws: The team.
        row: The suggestion.
        join: Checks that the new row it is given may go on the plan, and gives it its place there.
        apply: Makes the change it is given first to the row it is given second.

    Returns:
        The row that is on the plan.

    Raises:
        HTTPException: 409 when it is not waiting; and what `join` and `apply` refuse.
    """
    target = _changed_by(db, row)
    hold(db, ws, *{row, target})
    require_waiting(row)
    if target is row:
        join(row)
        settle(p, row, ItemState.CURRENT)
    else:
        apply(row, target)
        target.updated_at = utcnow()
        settle(p, row, ItemState.APPLIED)
    record(db, p, row, Act.APPROVED)
    return target


def _changed_by(db: Session, suggestion: RowT) -> RowT:
    """The row that approving a suggestion changes: the one a change names, or a new row itself."""
    if suggestion.changes_id is None:
        return suggestion
    target = db.get(type(suggestion), suggestion.changes_id)
    if target is None:
        raise not_found(f"The {suggestion.noun} was not found")
    return target


def decline(db: Session, p: Principal, ws: Workspace, row: SuggestedRow) -> None:
    """Decline a suggestion, a new row or a change; the plan stays as it is. 409 when it is not waiting."""
    hold(db, ws, row)
    require_waiting(row)
    settle(p, row, ItemState.DECLINED)
    record(db, p, row, Act.DECLINED)


def withdraw(db: Session, p: Principal, ws: Workspace, row: SuggestedRow) -> None:
    """Withdraw a suggestion the person made, a new row or a change; the plan stays as it is.

    Raises:
        HTTPException: 403 when someone else made it; 409 when it is not waiting.
    """
    require(row.created_by == p.id, "Only the person who suggested it withdraws it")
    hold(db, ws, row)
    require_waiting(row)
    settle(p, row, ItemState.WITHDRAWN)
    record(db, p, row, Act.WITHDRAWN)


def remove(db: Session, p: Principal, row: RowT, *, also: Sequence[SuggestedRow] = ()) -> None:
    """Take a row off the plan. A change waiting on it is declined, and so are the other suggestions (`also`) that mean
    nothing without it. Call it with the team's row and this one held."""
    declined: list[SuggestedRow] = [*waiting_changes(db, type(row), [row.id]).values(), *also]
    for suggestion in declined:
        settle(p, suggestion, ItemState.DECLINED)
    settle(p, row, ItemState.REMOVED)
    db.flush()  # what it declined wasn't held: it is written here, while the team's row is, and not at the commit
    record(db, p, row, Act.REMOVED, declined=[suggestion.id for suggestion in declined])
