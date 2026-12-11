"""A team's plan as two CSV files, for whoever works in a spreadsheet (SPEC 4.17): its questions, a row each, and the
queries and actions of their investigation plans, a row each.

Both are written as the close-out package writes its files (`incident/closeout_files.py`): UTF-8 with a byte-order
mark, a line feed after each row, and a cell a spreadsheet would run as a formula guarded. They hold what the plan's
pages show their reader: the investigations Management may not open, and the cards cited from them, are blank
(`access.readable_boards`, SPEC 3.12). Each file is read in as many queries however long the plan is."""

from __future__ import annotations

import io
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Technique
from ..core.audit import audit
from ..core.models import Workspace
from ..core.principal import Principal
from ..db import utcnow
from ..incident.closeout_files import CSV_ENCODING, Cell, GuardedCsv, TextOut
from ..requirements import service as requirements
from ..requirements.models import Requirement
from ..serialize import iso, names_for
from . import question_order, supports, tactics
from .card_views import cited
from .link_views import PlanInvestigationOut, PlanQuestionInvestigationOut, boards, worked_in
from .models import PlanHypothesis, PlanQuestion
from .row_models import PlanRow, PlanStep
from .rows import Parts, RowCounts, counts, parts_under
from .suggested import ItemState

CSV_MIME: Final = "text/csv"
# What separates the items of a list in one cell: "R2; R5".
ITEMS: Final = "; "
# How a cell names a requirement on the list, by its place there: "R2".
REQUIREMENT_PREFIX: Final = "R"
# How it names one that has closed since a question was asked under it, which has no place.
CLOSED_PREFIX: Final = "Closed: "

QUESTIONS_HEADER: Final = (
    "priority",
    "place",
    "question",
    "status",
    "under",
    "hypothesis",
    "tactic",
    "verdict",
    "requirements",
    "owner",
    "answer",
    "technical_questions",
    "technical_answered",
    "investigations",
    "added",
    "changed",
)
QUERIES_HEADER: Final = (
    "place",
    "question",
    "technical_question",
    "technical_question_text",
    "why",
    "ttps",
    "source",
    "source_gap",
    "query_or_action",
    "looking_for",
    "outcome",
    "note",
    "cited_cards",
    "worked_in",
    "technical_answer",
)
# How many cells of a queries row are the source's, and how many the query's or action's (`QUERIES_HEADER`).
SOURCE_CELLS: Final = 2
STEP_CELLS: Final = 5


class PlanFile(StrEnum):
    """The files a plan downloads as, by what their rows are."""

    QUESTIONS = "questions"
    QUERIES = "queries"


class Under(StrEnum):
    """What a question sits under, as the questions file says it."""

    HYPOTHESIS = "hypothesis"
    REQUIREMENT = "requirement"


@dataclass(frozen=True)
class PlanCsv:
    """A file of the plan, ready to download: the name it is saved under, and its bytes."""

    name: str
    content: bytes


def download(db: Session, p: Principal, ws: Workspace, file: PlanFile) -> PlanCsv:
    """One of the team's plan files, as this reader may read it, audited (`plan.exported`, with the file). Nothing
    changes, so nothing is announced. The caller commits."""
    out = io.StringIO()
    if file == PlanFile.QUESTIONS:
        write_questions(db, p, ws, out)
    else:
        write_queries(db, p, ws, out)
    audit(db, p, "plan.exported", target_type="workspace", target_id=ws.id, file=f"{file}.csv")
    return PlanCsv(name=file_name(ws, file), content=out.getvalue().encode(CSV_ENCODING))


def file_name(ws: Workspace, file: PlanFile) -> str:
    """The name a plan file is saved under: `plan-<team slug>-questions-<YYYY-MM-DD>.csv`."""
    return f"plan-{ws.slug}-{file}-{utcnow().date().isoformat()}.csv"


def on_plan(db: Session, ws: Workspace) -> list[PlanQuestion]:
    """The questions on the team's plan, in the order they are worked."""
    current = select(PlanQuestion).where(PlanQuestion.workspace_id == ws.id, PlanQuestion.state == ItemState.CURRENT)
    return question_order.listed(db.scalars(current).all())


def _investigations(found: Sequence[PlanInvestigationOut]) -> str:
    """Investigations as a cell names them: "#3 Beacon from WKS-OPS-11; #7 Mail rules"."""
    return ITEMS.join(f"#{inv['number']} {inv['title']}" for inv in found)


# ---- questions.csv --------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class _Questions:
    """What the questions file reads beside the questions: the hypotheses they sit under, and the tactics' names; the
    places of the requirements on the list, and the requirements questions sit straight under; the ones each
    hypothesis supports; who owns them; how far their technical questions have come; and the investigations that work
    each, of those the reader may open."""

    hypotheses: Mapping[str, PlanHypothesis]
    tactics: Mapping[str, str]
    places: Mapping[str, int]
    under: Mapping[str, Requirement]
    supports: Mapping[str, list[str]]
    names: Mapping[str, str]
    rows: Mapping[str, RowCounts]
    investigations: Mapping[str, list[PlanQuestionInvestigationOut]]


def _hypotheses_under(db: Session, questions: Sequence[PlanQuestion]) -> dict[str, PlanHypothesis]:
    """The hypotheses these questions sit under, by id."""
    ids = {q.hypothesis_id for q in questions if q.hypothesis_id}
    return {h.id: h for h in db.scalars(select(PlanHypothesis).where(PlanHypothesis.id.in_(ids))).all()}


def _requirements_under(db: Session, questions: Sequence[PlanQuestion]) -> dict[str, Requirement]:
    """The requirements these questions sit straight under, by id, closed ones too."""
    ids = {q.requirement_id for q in questions if q.requirement_id}
    return {r.id: r for r in db.scalars(select(Requirement).where(Requirement.id.in_(ids))).all()}


def _questions_beside(db: Session, p: Principal, ws: Workspace, questions: Sequence[PlanQuestion]) -> _Questions:
    ids = [q.id for q in questions]
    hypotheses = _hypotheses_under(db, questions)
    return _Questions(
        hypotheses=hypotheses,
        tactics=tactics.catalog_names(db),
        places={r.id: n for n, r in enumerate(requirements.on_list(db, ws.org_id), start=1)},
        under=_requirements_under(db, questions),
        supports=supports.on_list(db, list(hypotheses)),
        names=names_for(db, [q.owner_id for q in questions]),
        rows=counts(db, ids),
        investigations=worked_in(db, p, ws, ids),
    )


def write_questions(db: Session, p: Principal, ws: Workspace, out: TextOut) -> int:
    """The questions on the team's plan, a row each, in the order they are worked; returns how many there are."""
    questions = on_plan(db, ws)
    beside = _questions_beside(db, p, ws, questions)
    file = GuardedCsv(out, QUESTIONS_HEADER)
    for place, q in enumerate(questions, start=1):
        file.row(_question_row(q, place, beside))
    return len(questions)


def _question_row(q: PlanQuestion, place: int, beside: _Questions) -> list[Cell]:
    rows = beside.rows.get(q.id, RowCounts())
    return [
        q.level,
        place,
        q.text,
        q.status,
        Under.HYPOTHESIS if q.hypothesis_id else Under.REQUIREMENT,
        *_hypothesis_cells(q, beside),
        ITEMS.join(_requirement(req_id, beside) for req_id in _requirements_of(q, beside)),
        beside.names.get(q.owner_id or ""),
        q.answer,
        rows.rows,
        rows.answered,
        _investigations(beside.investigations.get(q.id, [])),
        iso(q.created_at),
        iso(q.updated_at),
    ]


def _hypothesis_cells(q: PlanQuestion, beside: _Questions) -> list[Cell]:
    """The hypothesis a question sits under: its words, its tactic by name, and its verdict; blank for a question under
    a requirement."""
    h = beside.hypotheses.get(q.hypothesis_id or "")
    if h is None:
        return [None, None, None]
    return [h.text, tactics.name_in(beside.tactics, h.tactic), h.verdict]


def _requirements_of(q: PlanQuestion, beside: _Questions) -> list[str]:
    """The requirement a question sits under, or the ones on the list its hypothesis supports, in the list's order."""
    if q.hypothesis_id:
        return beside.supports.get(q.hypothesis_id, [])
    return [q.requirement_id] if q.requirement_id else []


def _requirement(req_id: str, beside: _Questions) -> str:
    """A requirement as a cell names it: "R2" by its place on the list, or "Closed: …" with its words."""
    place = beside.places.get(req_id)
    if place is not None:
        return f"{REQUIREMENT_PREFIX}{place}"
    closed = beside.under.get(req_id)
    return f"{CLOSED_PREFIX}{closed.text}" if closed else ""


# ---- queries.csv ----------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class _Rows:
    """What the queries file reads of the technical questions: each question's, in order; what is under them; what
    their techniques are called; and, of those the reader may see, the investigations that work them and the labels of
    the cards their results cite, by the query's id."""

    of_question: Mapping[str, Sequence[PlanRow]]
    parts: Parts
    techniques: Mapping[str, str]
    investigations: Mapping[str, PlanQuestionInvestigationOut]
    cards: Mapping[str, list[str]]


def _rows_beside(db: Session, p: Principal, ws: Workspace, questions: Sequence[PlanQuestion]) -> _Rows:
    ids = [q.id for q in questions]
    found = db.scalars(select(PlanRow).where(PlanRow.question_id.in_(ids)).order_by(PlanRow.position, PlanRow.id)).all()
    of_question: dict[str, list[PlanRow]] = {}
    for row in found:
        of_question.setdefault(row.question_id, []).append(row)
    return _Rows(
        of_question=of_question,
        parts=parts_under(db, ids),
        techniques=_technique_names(db, found),
        investigations=boards(db, p, ws, {row.investigation_id for row in found if row.investigation_id}),
        cards=_cited_labels(db, p, ws, found),
    )


def _technique_names(db: Session, rows: Sequence[PlanRow]) -> dict[str, str]:
    """The names of the techniques these technical questions name, by their ids, as the catalog holds them."""
    named = select(Technique.attack_id, Technique.name).where(
        Technique.attack_id.in_({t for r in rows for t in r.ttps})
    )
    return dict(db.execute(named).tuples().all())


def _cited_labels(db: Session, p: Principal, ws: Workspace, rows: Sequence[PlanRow]) -> dict[str, list[str]]:
    """The labels of the cards the results on these technical questions cite, of those the reader may see, by the
    query's id."""
    return {step: [card["label"] for card in each] for step, each in cited(db, p, ws, [r.id for r in rows]).items()}


def write_queries(db: Session, p: Principal, ws: Workspace, out: TextOut) -> int:
    """The queries and actions of the investigation plans of the questions on the team's plan, a row each, in order:
    the questions in the order they are worked, then each one's technical questions, their sources and the queries on
    them in theirs. A technical question with no source, and a source with no query or action, have a row of their own,
    blank where those would be. Returns how many rows there are."""
    questions = on_plan(db, ws)
    beside = _rows_beside(db, p, ws, questions)
    file, written = GuardedCsv(out, QUERIES_HEADER), 0
    for place, q in enumerate(questions, start=1):
        for number, row in enumerate(beside.of_question.get(q.id, ()), start=1):
            for line in _row_lines(q, (place, number), row, beside):
                file.row(line)
                written += 1
    return written


def _row_lines(q: PlanQuestion, at: tuple[int, int], row: PlanRow, beside: _Rows) -> Iterator[list[Cell]]:
    """The lines of a technical question `at` its question's place on the plan and its own number there: one for each
    query or action, and one for a source with none, or for the technical question when it has no source."""
    ttps = ITEMS.join(_ttp(attack_id, beside.techniques) for attack_id in row.ttps)
    place, number = at
    first: list[Cell] = [place, q.text, number, row.text, row.why, ttps]
    worked = beside.investigations.get(row.investigation_id or "")
    last: list[Cell] = [_investigations([worked] if worked else []), row.answer]
    for cells in _source_lines(row, beside):
        yield [*first, *cells, *last]


def _ttp(attack_id: str, techniques: Mapping[str, str]) -> str:
    """A technique as a cell names it: "T1059.001 PowerShell", or its id alone when the catalog doesn't hold it."""
    name = techniques.get(attack_id)
    return f"{attack_id} {name}" if name else attack_id


def _source_lines(row: PlanRow, beside: _Rows) -> Iterator[list[Cell]]:
    """The cells of each of a technical question's sources and of each query or action on it, a line each."""
    sources = beside.parts.sources.get(row.id, ())
    if not sources:
        yield [None] * (SOURCE_CELLS + STEP_CELLS)
    for source in sources:
        steps = beside.parts.steps.get(source.id, ())
        if not steps:
            yield [source.name, source.gap, *[None] * STEP_CELLS]
        for step in steps:
            yield [source.name, source.gap, *_step_cells(step, beside)]


def _step_cells(step: PlanStep, beside: _Rows) -> list[Cell]:
    return [step.what, step.looking_for, step.outcome, step.note, ITEMS.join(beside.cards.get(step.id, []))]
