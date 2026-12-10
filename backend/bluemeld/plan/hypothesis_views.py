"""A team's hypotheses as the API shows them, each with the change waiting for approval on it (SPEC 2.21)."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import TypedDict

from ..serialize import iso, names_for
from . import suggested, supports
from .hypotheses import HypothesisField
from .models import PlanHypothesis
from .views import PlanItemOut, PlanPerson, person, ser_item


class PlanHypothesisChangeOut(TypedDict):
    """A change suggested to a hypothesis, waiting for approval: what it would set, null for what it leaves alone."""

    id: str
    tactic: str | None
    text: str | None
    why: str | None
    requirement_ids: list[str] | None
    by: PlanPerson
    at: str | None


class PlanHypothesisOut(PlanItemOut):
    """A hypothesis on a team's plan, or suggested and waiting for approval."""

    tactic: str
    text: str
    why: str
    verdict: str
    # the requirements on the list that it would help answer, in the list's order
    requirement_ids: list[str]
    change: PlanHypothesisChangeOut | None


@dataclass(frozen=True)
class _Beside:
    """What is read for several hypotheses at once: who they name, and the requirements on the list that each of them,
    and each change to one, supports."""

    names: Mapping[str, str]
    supports: Mapping[str, list[str]]


def _ser_change(change: PlanHypothesis, beside: _Beside) -> PlanHypothesisChangeOut:
    sets = change.change_fields
    return {
        "id": change.id,
        "tactic": change.tactic if HypothesisField.TACTIC in sets else None,
        "text": change.text if HypothesisField.TEXT in sets else None,
        "why": change.why if HypothesisField.WHY in sets else None,
        "requirement_ids": beside.supports.get(change.id, []) if HypothesisField.REQUIREMENTS in sets else None,
        "by": person(beside.names, change.created_by),
        "at": iso(change.created_at),
    }


def _ser_hypothesis(h: PlanHypothesis, change: PlanHypothesis | None, beside: _Beside) -> PlanHypothesisOut:
    return {
        **ser_item(beside.names, h),
        "tactic": h.tactic,
        "text": h.text,
        "why": h.why,
        "verdict": h.verdict,
        "requirement_ids": beside.supports.get(h.id, []),
        "change": _ser_change(change, beside) if change else None,
    }


def ser_hypotheses(db: Session, rows: Sequence[PlanHypothesis]) -> list[PlanHypothesisOut]:
    """Hypotheses (not the changes suggested to them), each with the change waiting on it."""
    changes = suggested.waiting_changes(db, PlanHypothesis, [h.id for h in rows])
    both = [*rows, *changes.values()]
    beside = _Beside(
        names=names_for(db, [h.created_by for h in both] + [h.decided_by for h in both]),
        supports=supports.on_list(db, [h.id for h in both]),
    )
    return [_ser_hypothesis(h, changes.get(h.id), beside) for h in rows]
