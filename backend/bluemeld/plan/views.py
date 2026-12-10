"""A team's plan as the API shows it: the working theory, the change waiting for approval, and what the team
knows (SPEC 2.21)."""

from __future__ import annotations

from collections.abc import Mapping, Sequence

from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import TypedDict

from ..core.models import Workspace
from ..core.principal import Principal
from ..serialize import iso, names_for
from . import service
from .models import KnownKind, PlanKnown, PlanTheory
from .suggested import SuggestedRow


class PlanPerson(TypedDict):
    id: str | None
    name: str | None


class PlansWaitingOut(TypedDict):
    """What waits for Management or the Intel cell on the teams' plans: for each kind, the teams by id."""

    theory: list[str]  # the teams whose working theory has a change waiting for approval
    hypotheses: list[str]  # the teams with a hypothesis, or a change to one, waiting for approval
    questions: list[str]  # the teams with a question, or a change to one, waiting for approval


class TheoryOut(TypedDict):
    """A version of the working theory, or a change suggested to it."""

    id: str
    text: str
    state: str
    by: PlanPerson
    at: str | None
    decided_by: PlanPerson | None
    decided_at: str | None


class RuledOutOut(TypedDict):
    by: PlanPerson
    at: str | None


class KnownOut(TypedDict):
    """A fact or an assumption on the plan."""

    id: str
    kind: str
    text: str
    source: str
    by: PlanPerson
    at: str | None
    updated_at: str | None
    ruled_out: RuledOutOut | None


class PlanTopOut(TypedDict):
    """The top of a team's plan: its working theory, the change waiting, how many earlier versions it has, and
    its facts and assumptions, newest first. `decides` says whether the reader writes the theory directly."""

    workspace_id: str
    theory: TheoryOut | None
    suggestion: TheoryOut | None
    earlier: int
    facts: list[KnownOut]
    assumptions: list[KnownOut]
    decides: bool


class PlanItemOut(TypedDict):
    """What every row a plan lists shows: where it stands, who added or suggested it, and who decided on it."""

    id: str
    state: str
    by: PlanPerson
    at: str | None
    updated_at: str | None
    decided_by: PlanPerson | None
    decided_at: str | None


def person(names: Mapping[str, str], user_id: str | None) -> PlanPerson:
    """Someone the plan names: their id, and their name among `names`."""
    return {"id": user_id, "name": names.get(user_id or "")}


def ser_item(names: Mapping[str, str], row: SuggestedRow) -> PlanItemOut:
    """What every row a plan lists shows."""
    return {
        "id": row.id,
        "state": row.state,
        "by": person(names, row.created_by),
        "at": iso(row.created_at),
        "updated_at": iso(row.updated_at),
        "decided_by": person(names, row.decided_by) if row.decided_by else None,
        "decided_at": iso(row.decided_at),
    }


def ser_theory(names: dict[str, str], v: PlanTheory) -> TheoryOut:
    return {
        "id": v.id,
        "text": v.text,
        "state": v.state,
        "by": person(names, v.written_by),
        "at": iso(v.written_at),
        "decided_by": person(names, v.decided_by) if v.decided_by else None,
        "decided_at": iso(v.decided_at),
    }


def ser_known(names: dict[str, str], k: PlanKnown) -> KnownOut:
    ruled_out: RuledOutOut | None = (
        {"by": person(names, k.ruled_out_by), "at": iso(k.ruled_out_at)} if k.ruled_out_at else None
    )
    return {
        "id": k.id,
        "kind": k.kind,
        "text": k.text,
        "source": k.source,
        "by": person(names, k.added_by),
        "at": iso(k.added_at),
        "updated_at": iso(k.updated_at),
        "ruled_out": ruled_out,
    }


def names_of(db: Session, theories: Sequence[PlanTheory | None], items: Sequence[PlanKnown]) -> dict[str, str]:
    """The names of everyone the versions and items mention, in one query."""
    ids: list[str | None] = []
    for v in theories:
        if v is not None:
            ids += [v.written_by, v.decided_by]
    for k in items:
        ids += [k.added_by, k.ruled_out_by]
    return names_for(db, ids)


def ser_top(db: Session, p: Principal, ws: Workspace) -> PlanTopOut:
    """The top of the team's plan, as `GET /workspaces/{ws_id}/plan` returns it."""
    theory = service.current_theory(db, ws.id)
    suggestion = service.waiting_suggestion(db, ws.id)
    items = service.known(db, ws.id)
    names = names_of(db, [theory, suggestion], items)
    return {
        "workspace_id": ws.id,
        "theory": ser_theory(names, theory) if theory else None,
        "suggestion": ser_theory(names, suggestion) if suggestion else None,
        "earlier": service.earlier_count(db, ws.id),
        "facts": [ser_known(names, k) for k in items if k.kind == KnownKind.FACT],
        "assumptions": [ser_known(names, k) for k in items if k.kind == KnownKind.ASSUMPTION],
        "decides": service.decides(p),
    }
