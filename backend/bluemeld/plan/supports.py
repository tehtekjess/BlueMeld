"""Which requirements a hypothesis on a team's plan supports: the ones it would help answer (SPEC 2.21).

A requirement is tied to a hypothesis while it is on the incident's list. One closed later stays tied and is not shown,
so it counts again if it is opened again."""

from __future__ import annotations

from collections.abc import Iterable, Sequence, Set

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..requirements import service as requirements
from ..requirements.models import LIVE_STATUSES, Requirement
from .models import PlanHypothesis, PlanHypothesisRequirement


def tied(db: Session, hyp_id: str) -> set[str]:
    """The requirements tied to a hypothesis, the closed ones too; a suggested change's, those it would be left
    with."""
    ties = select(PlanHypothesisRequirement.requirement_id).where(PlanHypothesisRequirement.hypothesis_id == hyp_id)
    return set(db.scalars(ties).all())


def on_list(db: Session, hyp_ids: Sequence[str]) -> dict[str, list[str]]:
    """The requirements on the list that each of these hypotheses (or suggested changes) supports, in the list's
    order; one that supports none is left out."""
    rows = db.execute(
        select(PlanHypothesisRequirement.hypothesis_id, Requirement.id)
        .join(Requirement, Requirement.id == PlanHypothesisRequirement.requirement_id)
        .where(PlanHypothesisRequirement.hypothesis_id.in_(hyp_ids), Requirement.status.in_(LIVE_STATUSES))
        .order_by(Requirement.position, Requirement.created_at)
    ).tuples()
    out: dict[str, list[str]] = {}
    for hyp_id, req_id in rows.all():
        out.setdefault(hyp_id, []).append(req_id)
    return out


def with_off_list(db: Session, h: PlanHypothesis, req_ids: Iterable[str]) -> set[str]:
    """What a hypothesis supports once `req_ids` are the ones shown: those, and the ones tied to it that are no longer
    on the list, which nobody who chose could see."""
    live = {r.id for r in requirements.on_list(db, h.org_id)}
    return set(req_ids) | (tied(db, h.id) - live)


def check_on_list(db: Session, org_id: str, req_ids: Iterable[str]) -> None:
    """422 unless each of these requirements is the organization's and on the list."""
    live = {r.id for r in requirements.on_list(db, org_id)}
    for req_id in sorted(set(req_ids) - live):
        requirements.fileable(db, org_id, req_id)  # says why not


def set_tied(db: Session, h: PlanHypothesis, req_ids: Set[str]) -> None:
    """Tie exactly these requirements to a hypothesis that is stored."""
    have = tied(db, h.id)
    for req_id in sorted(req_ids - have):
        db.add(PlanHypothesisRequirement(hypothesis_id=h.id, requirement_id=req_id, org_id=h.org_id))
    gone = have - req_ids
    if gone:
        db.execute(
            delete(PlanHypothesisRequirement).where(
                PlanHypothesisRequirement.hypothesis_id == h.id,
                PlanHypothesisRequirement.requirement_id.in_(gone),
            )
        )


def set_supporting(
    db: Session, req_id: str, hypotheses: Sequence[PlanHypothesis], wanted: Set[str]
) -> list[PlanHypothesis]:
    """Tie a requirement to those of these hypotheses whose ids are in `wanted`, and to none of the others; returns
    the ones that changed."""
    by_id = {h.id: h for h in hypotheses}
    this = PlanHypothesisRequirement.requirement_id == req_id
    have = set(
        db.scalars(
            select(PlanHypothesisRequirement.hypothesis_id).where(
                this, PlanHypothesisRequirement.hypothesis_id.in_(by_id)
            )
        ).all()
    )
    for hyp_id in sorted(wanted - have):
        db.add(PlanHypothesisRequirement(hypothesis_id=hyp_id, requirement_id=req_id, org_id=by_id[hyp_id].org_id))
    db.execute(
        delete(PlanHypothesisRequirement).where(this, PlanHypothesisRequirement.hypothesis_id.in_(have - wanted))
    )
    return [by_id[hyp_id] for hyp_id in sorted(have ^ wanted)]
