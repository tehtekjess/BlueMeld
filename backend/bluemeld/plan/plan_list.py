"""What a team's plan lists under its top, in one response (`GET /workspaces/{ws_id}/plan/list`, SPEC 2.21): its
hypotheses, the ATT&CK tactics they sit under, and its questions. It runs as many queries however long the plan is."""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Mapping

from sqlalchemy import select
from sqlalchemy.orm import Session

# pydantic accepts only typing_extensions.TypedDict on Python < 3.12 (see `bluemeld.serialize`).
from typing_extensions import TypedDict

from ..boards.models import Tactic, Technique
from ..core.models import Workspace
from ..core.principal import Principal
from ..ttp.models import TTPReport, TTPStatus
from . import question_order, service, suggested
from .hypothesis_views import PlanHypothesisOut, ser_hypotheses
from .models import PlanHypothesis, PlanQuestion
from .question_views import PlanQuestionOut, ser_questions
from .suggested import ItemState


class PlanTacticOut(TypedDict):
    """An ATT&CK tactic on a team's plan, with how many of the team's TTP reports fall under it."""

    id: str  # its shortname: initial-access
    name: str
    ttp_reports: int


class PlanListOut(TypedDict):
    """What a team's plan lists under its top."""

    hypotheses: list[PlanHypothesisOut]  # the ones on the plan, then those suggested, each oldest first
    # the ones on the plan in the order they are worked, then those suggested, oldest first
    questions: list[PlanQuestionOut]
    tactics: list[PlanTacticOut]  # every tactic, in the matrix's order
    decides: bool  # whether the reader changes the plan directly, and approves what others suggest
    orders: bool  # whether the reader sets a question's priority and its owner


def ttp_report_counts(db: Session, ws_id: str) -> Counter[str]:
    """How many of the team's TTP reports, the withdrawn ones left out, fall under each tactic: the one the report
    carries, or, when it carries none, its technique's, when that has exactly one."""
    rows = db.execute(
        select(TTPReport.tactic, Technique.tactics)
        .outerjoin(Technique, Technique.attack_id == TTPReport.attack_id)
        .where(TTPReport.workspace_id == ws_id, TTPReport.status != TTPStatus.WITHDRAWN)
    ).tuples()
    counts: Counter[str] = Counter()
    for own, of_technique in rows.all():
        if own:
            counts[own] += 1
        elif len(of_technique or ()) == 1:  # none when the report names no technique, or one the catalog lacks
            counts[of_technique[0]] += 1
    return counts


def _ser_tactics(db: Session, used: Iterable[str], counts: Mapping[str, int]) -> list[PlanTacticOut]:
    """Every tactic of the server's ATT&CK catalog in the matrix's order, then any of those `used` that has left it,
    under its short name."""
    catalog = {t.shortname: t.name for t in db.scalars(select(Tactic).order_by(Tactic.order, Tactic.id)).all()}
    gone = {t: t.replace("-", " ").capitalize() for t in sorted(set(used) - set(catalog))}
    return [
        {"id": tactic, "name": name, "ttp_reports": counts.get(tactic, 0)} for tactic, name in (catalog | gone).items()
    ]


def ser_plan_list(db: Session, p: Principal, ws: Workspace) -> PlanListOut:
    """What the team's plan lists under its top."""
    rows = suggested.shown(db, PlanHypothesis, ws.id)
    hypotheses = [h for h in rows if h.state == ItemState.CURRENT] + [h for h in rows if suggested.is_waiting_new(h)]
    questions = question_order.listed(suggested.shown(db, PlanQuestion, ws.id))
    return {
        "hypotheses": ser_hypotheses(db, hypotheses),
        "questions": ser_questions(db, questions),
        # a change names a tactic only when it sets one
        "tactics": _ser_tactics(db, {h.tactic for h in rows if h.tactic}, ttp_report_counts(db, ws.id)),
        "decides": service.decides(p),
        "orders": service.orders(p, ws),
    }
