"""Which investigations work a team's questions (SPEC 2.21): any number each way, and never required.

The team and the Intel cell link a question on the plan and an investigation of the team's, from either side. A closed
investigation can be linked; one that was merged into another, or that retention has emptied, can't. A merge takes a
duplicate's links to the investigation that survives it, and deleting an investigation takes its links with it. The
technical questions an investigation works go where its links do (`row_boards.py`).

Links are changed with the team's row held, then the rows of the investigations named, by id (the order in
`suggested.py`). A merge and the retention sweep hold an investigation's row too, so neither happens in the middle of a
change. Nothing here commits, and nothing writes an investigation's row: its viewers are told with `publish`. What they
are told says only that its links changed, since Gold, executors and service accounts follow it as well."""

from __future__ import annotations

from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass, field
from http import HTTPStatus
from typing import Final

from fastapi import HTTPException
from sqlalchemy import ColumnElement, and_, delete, not_, select
from sqlalchemy.orm import Session

from .. import retention
from ..boards.models import Investigation, InvestigationStatus
from ..core.audit import audit
from ..core.locks import lock
from ..core.models import Workspace
from ..core.principal import Principal
from ..core.scoping import not_found
from ..core.unique import insert_missing
from ..db import utcnow
from ..realtime import TopicPrefix, publish
from . import row_boards, service, suggested
from .access import links_investigations, require_linker
from .models import PlanQuestion, PlanQuestionInvestigation
from .row_boards import Pair
from .suggested import ItemState

# What an investigation's viewers are told when its links change, or the technical questions it works.
LINKS_CHANGED: Final = "plan"
# The unique key of a link.
LINK_KEY: Final = ("question_id", "investigation_id")


@dataclass(frozen=True)
class Change:
    """What a request links and unlinks, by id: an investigation's questions, or a question's investigations."""

    add: frozenset[str] = field(default_factory=frozenset)
    remove: frozenset[str] = field(default_factory=frozenset)

    @classmethod
    def of(cls, add: Iterable[str] = (), remove: Iterable[str] = ()) -> Change:
        """A change that links `add` and unlinks `remove`."""
        return cls(frozenset(add), frozenset(remove))

    @property
    def ids(self) -> frozenset[str]:
        """Everything it names."""
        return self.add | self.remove


# ---- what can be linked -----------------------------------------------------------------------------------


def linkable() -> ColumnElement[bool]:
    """WHERE clause: the investigations that can be linked to a question."""
    return and_(Investigation.status != InvestigationStatus.MERGED, not_(retention.emptied()))


def linkable_boards(db: Session, p: Principal, ws: Workspace) -> Sequence[Investigation]:
    """The team's investigations that can be linked to a question, the newest first.

    Raises:
        HTTPException: 403 for anyone but the team and the Intel cell.
    """
    require_linker(db, p, ws)
    of_team = select(Investigation).where(Investigation.workspace_id == ws.id, linkable())
    return db.scalars(of_team.order_by(Investigation.number.desc())).all()


def may_link(db: Session, p: Principal, ws: Workspace, inv: Investigation) -> bool:
    """Whether the person may link this investigation to a question."""
    can = select(Investigation.id).where(Investigation.id == inv.id, linkable())
    return links_investigations(p, ws) and db.scalar(can) is not None


def _require_linkable(db: Session, boards: Collection[Investigation]) -> None:
    """409 for an investigation that can't be linked to a question: one that was merged, or that retention emptied."""
    for inv in boards:
        if inv.status == InvestigationStatus.MERGED:
            raise HTTPException(
                HTTPStatus.CONFLICT, f"Investigation #{inv.number} was merged into another one, which has its links now"
            )
    gone = select(Investigation.number).where(Investigation.id.in_([i.id for i in boards]), retention.emptied())
    number = db.scalars(gone.order_by(Investigation.number)).first()
    if number is not None:
        raise HTTPException(
            HTTPStatus.CONFLICT,
            f"Investigation #{number} is past its retention and was emptied, so it can't be linked to a question",
        )


# ---- changing the links -----------------------------------------------------------------------------------


def change_for_board(db: Session, p: Principal, ws: Workspace, inv: Investigation, *, change: Change) -> None:
    """Link an investigation to these questions and unlink it from those. One that is already so is left as it is.

    Raises:
        HTTPException: 403 for anyone but the team and the Intel cell; 404 for a question that is not on the team's
            plan; 409 for an investigation that can't be linked; 422 for a question that is named both ways.
    """
    require_linker(db, p, ws)
    _require_one_way(change, "question")
    _hold(db, ws, boards=[inv.id], questions=change.ids)
    _set(db, p, ws, add=[(i, inv.id) for i in change.add], remove=[(i, inv.id) for i in change.remove])


def change_for_question(db: Session, p: Principal, ws: Workspace, q: PlanQuestion, *, change: Change) -> None:
    """Link a question to these investigations and unlink it from those. One that is already so is left as it is.

    Raises:
        HTTPException: 403 for anyone but the team and the Intel cell; 404 for a question that is not on the team's
            plan, and for an investigation that is not the team's; 409 for one that can't be linked; 422 for one that
            is named both ways.
    """
    require_linker(db, p, ws)
    _require_one_way(change, "investigation")
    _hold(db, ws, boards=change.ids, questions=[q.id])
    _set(db, p, ws, add=[(q.id, i) for i in change.add], remove=[(q.id, i) for i in change.remove])


def _require_one_way(change: Change, what: str) -> None:
    """422 for a request that would both link and unlink the same thing."""
    if change.add & change.remove:
        raise HTTPException(
            HTTPStatus.UNPROCESSABLE_ENTITY, f"Choose whether to link or to unlink each {what}, and not both"
        )


def _hold(db: Session, ws: Workspace, *, boards: Collection[str], questions: Collection[str]) -> None:
    """Take the team's row, then these investigations', by id, and check all of them as they are now: what the request
    read before it held them doesn't count.

    Raises:
        HTTPException: 404 for an investigation that is not the team's, or a question that is not on its plan; 409 for
            an investigation that can't be linked.
    """
    suggested.hold(db, ws)
    db.flush()  # what this request changed already is kept, and not read over
    of_team = select(Investigation).where(Investigation.id.in_(boards), Investigation.workspace_id == ws.id)
    for inv in db.scalars(of_team.order_by(Investigation.id)).all():
        lock(db, inv)
    held = db.scalars(of_team.execution_options(populate_existing=True)).all()
    if len(held) != len(set(boards)):
        raise not_found("The investigation was not found")
    _require_linkable(db, held)
    on_plan = select(PlanQuestion.id).where(
        PlanQuestion.id.in_(questions), PlanQuestion.workspace_id == ws.id, PlanQuestion.state == ItemState.CURRENT
    )
    if len(db.scalars(on_plan).all()) != len(set(questions)):
        raise not_found("The question was not found")


def _set(db: Session, p: Principal, ws: Workspace, *, add: Sequence[Pair], remove: Sequence[Pair]) -> None:
    """Link these pairs and unlink those, which takes the investigations off the technical questions they work there.
    Call it with their rows held (`_hold`)."""
    row_boards.take_off(db, p, ws, remove)
    added = [pair for pair in sorted(add) if _link(db, p, pair)]
    removed = [pair for pair in sorted(remove) if _unlink(db, pair)]
    for pair in added:
        audit(db, p, "plan.investigation_linked", **_audited(ws, pair))
    for pair in removed:
        audit(db, p, "plan.investigation_unlinked", **_audited(ws, pair))
    _announce(db, ws.id, {inv_id for _, inv_id in added + removed})


def _audited(ws: Workspace, pair: Pair) -> dict[str, str]:
    """What the audit entry about a link names."""
    question_id, inv_id = pair
    return {
        "target_type": "plan_question",
        "target_id": question_id,
        "workspace_id": ws.id,
        "investigation": inv_id,
    }


def _link(db: Session, p: Principal, pair: Pair) -> bool:
    """Link a question and an investigation; whether they weren't linked already."""
    values = {**dict(zip(LINK_KEY, pair)), "org_id": p.org_id, "linked_by": p.id, "linked_at": utcnow()}
    return insert_missing(db, PlanQuestionInvestigation, values, key=LINK_KEY)


def _unlink(db: Session, pair: Pair) -> bool:
    """Unlink a question and an investigation; whether they were linked."""
    link = db.get(PlanQuestionInvestigation, pair)
    if link is None:
        return False
    db.delete(link)
    db.flush()  # written while its rows are held, and not at the commit (`suggested.hold`)
    return True


def _announce(db: Session, ws_id: str, inv_ids: Collection[str]) -> None:
    """Tell everyone who reads the plan, and the viewers of these investigations, that their links changed."""
    if not inv_ids:
        return
    service.announce(db, ws_id)
    tell_boards(db, inv_ids)


def tell_boards(db: Session, inv_ids: Collection[str]) -> None:
    """Tell the viewers of these investigations that what they have to do with the plan changed."""
    for inv_id in sorted(inv_ids):
        publish(db, f"{TopicPrefix.INVESTIGATION}:{inv_id}", LINKS_CHANGED, investigation_id=inv_id)


# ---- a merge ----------------------------------------------------------------------------------------------


def move(db: Session, dup: Investigation, survivor: Investigation) -> None:
    """Take a duplicate's links to the investigation that survives its merge, without doubling one, and the technical
    questions it works with them. Call it with both rows held."""
    row_boards.move(db, dup, survivor)
    of_dup = PlanQuestionInvestigation.investigation_id == dup.id
    links = db.scalars(select(PlanQuestionInvestigation).where(of_dup)).all()
    for link in sorted(links, key=lambda each: each.question_id):
        values = {
            "question_id": link.question_id,
            "investigation_id": survivor.id,
            "org_id": link.org_id,
            "linked_by": link.linked_by,
            "linked_at": link.linked_at,
        }
        insert_missing(db, PlanQuestionInvestigation, values, key=LINK_KEY)
    db.execute(delete(PlanQuestionInvestigation).where(of_dup))
    if links:
        _announce(db, survivor.workspace_id, {survivor.id})
