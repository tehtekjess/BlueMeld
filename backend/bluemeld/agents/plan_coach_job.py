"""The job that asks a model about a team's plan (SPEC 5), for a run `plan_coach.py` queued: a review's observations
and its other reading of the facts, or the answer to a question.

As on a board: the mode's guard reads every text of the answer (each observation, what it read, and the reading), on
the answer normalized; an answer that breaks it is asked for once more with the broken rules named, and if that one
still breaks them, the lines that do are redacted (status `redacted`). The training guard's "team's words" are the
plan's texts and the question; in operational mode a finding cites an item of the plan by its id. Personal data is
redacted on the way to the model when the organization asks for it. A run dropped (the coach paused, or the team
gone) asks no model; a model that fails ends the run as an error, with the checks kept. Once a model has answered,
the run records it (`record_model`), so it stays counted toward the person's allowance whatever happens next."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Final

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..boards.models import Technique
from ..core.models import CoachMode, Organization, Workspace
from . import guard
from .adapter import Adapter, ChatMessage, ModelDisabled, ModelError, Result
from .coach_asking import EMPTY_ANSWER, broken_rules
from .coach_runs import count_only_if_answered, record_model
from .guard import PLAN_REF, REMOVED_LINE, WITHHELD, GuardHit, GuardResult
from .models import AgentMessage, AgentStatus, CoachTrigger
from .plan_coach import team_mode
from .plan_context import plan_context
from .plan_prompts import MAX_OBSERVATIONS, REVIEW_SCHEMA, plan_system_prompt
from .plan_records import ChecksAlone, CoachObservation, PlanReviewRecord
from .redaction import Redactor
from .routing import MODELS_SETTING

NO_MODEL: Final = "no model could be asked under the organization's model policy"


def run_plan_coach_job(db: Session, payload: Mapping[str, Any]) -> None:
    """Worker job: have a model review the team's plan, or answer the question asked about it, and log the run. A
    run that has already ended (an earlier attempt of the job finished it) is left alone, so a job run again never
    answers twice."""
    run = db.get(AgentMessage, payload.get("message_id"))
    if run is None or run.status != AgentStatus.QUEUED:
        return
    org = db.get(Organization, run.org_id)
    ws = db.get(Workspace, run.workspace_id or "")
    if org is None or ws is None or org.coach_paused:
        run.status = AgentStatus.DROPPED
        count_only_if_answered(run)
        db.commit()
        return
    _answer(db, run, org, ws)
    db.commit()


def _answer(db: Session, run: AgentMessage, org: Organization, ws: Workspace) -> None:
    """Ask the model, and record on the run what it answered, or why it didn't."""
    run.mode = mode = team_mode(db, ws)
    review = run.review
    asked = run.question or ""
    ctx = plan_context(db, ws, run.trigger, checks=review["checks"] if review else (), asked=asked)
    run.prompt_hash = hashlib.sha256(ctx["prompt"].encode()).hexdigest()
    catalog = (
        [(t.attack_id, t.name) for t in db.scalars(select(Technique)).all()] if mode == CoachMode.TRAINING else None
    )
    guarded = _Guarded(mode, ctx["player_text"], catalog)
    try:
        texts = _ask(db, run, org=org, guarded=guarded, prompt=ctx["prompt"])
    except ModelDisabled:
        run.status, run.error = AgentStatus.OFFLINE, NO_MODEL
        if review:
            run.review = {**review, "alone": ChecksAlone.NO_MODEL}
        count_only_if_answered(run)  # no model could be asked
        return
    except ModelError as e:
        # a second answer that failed: the log keeps what the guard caught of the first, as on a board
        run.guard_hits, run.regenerations = list(guarded.hits), guarded.regenerations
        run.status, run.error = AgentStatus.ERROR, str(e)
        return
    _record(run, texts, guarded)


@dataclass
class _Guarded:
    """The guard's view of one run, and what it caught: the mode, the team's words, and (in training mode) the
    technique catalog whose names count as leaks."""

    mode: str
    player_text: str
    catalog: list[tuple[str, str]] | None
    hits: list[GuardHit] = field(default_factory=list)
    regenerations: int = 0
    redacted: bool = False  # the second answer broke the guard too, so lines of it were removed

    def caught(self, texts: Sequence[str]) -> list[GuardResult] | None:
        """The mode's guard on the answer's texts, read as one answer (an item of the plan is cited by its id): what
        it caught in each, with its hits kept for the log (a hit two texts carry, such as the guided cap, once); None
        when every text keeps to it."""
        results = guard.check_answer(self.mode, texts, self.player_text, self.catalog, cites=PLAN_REF)
        hits: list[GuardHit] = []
        for hit in (hit for result in results for hit in result.hits):
            if hit not in hits:
                hits.append(hit)
        if not hits:
            return None
        self.hits += hits
        return results


@dataclass(frozen=True)
class _Kind:
    """How a run of one kind asks the model: its output schema (none for text), and how the answer's texts are
    taken out of what the model returned."""

    schema: dict[str, Any] | None
    texts: Callable[[str | dict[str, Any]], list[str]]


@dataclass(frozen=True)
class _Asker:
    """How one run asks the model: the organization's adapter and redactor, the task and system prompt of its mode,
    and its kind."""

    adapter: Adapter
    red: Redactor
    task: str
    system: str
    kind: _Kind

    def answer(self, msgs: Sequence[ChatMessage]) -> tuple[list[str], str]:
        """The model's answer as texts, personal data put back and normalized as the guard reads them; and the model
        that gave it."""
        if self.kind.schema is None:
            result: Result[str] | Result[dict[str, Any]] = self.adapter.complete(self.task, self.system, msgs)
        else:
            result = self.adapter.complete(self.task, self.system, msgs, schema=self.kind.schema)
        return [guard.normalize(self.red.restore(t)) for t in self.kind.texts(result.output)], result.model


def _asker(org: Organization, mode: str, trigger: str) -> _Asker:
    """How a run of this organization's, in this mode, asks the model."""
    return _Asker(
        adapter=Adapter(org.model_policy, org.setting(MODELS_SETTING)),
        red=Redactor(org.pii_redaction),
        task=f"coach_{mode}",
        system=plan_system_prompt(mode),
        kind=_REVIEW if trigger == CoachTrigger.PLAN_REVIEW else _QUESTION,
    )


def _ask(db: Session, run: AgentMessage, *, org: Organization, guarded: _Guarded, prompt: str) -> list[str]:
    """The answer's texts, as they may be shown: asked once, and once more with the broken rules named if the guard
    caught any; redacted if the second answer breaks them too."""
    asker = _asker(org, guarded.mode, run.trigger)
    msgs: list[ChatMessage] = [{"role": "user", "content": asker.red.redact(prompt)}]
    texts, model = asker.answer(msgs)
    record_model(db, run, model)
    if guarded.caught(texts) is None:
        return texts
    guarded.regenerations = 1
    retry: list[ChatMessage] = [
        *msgs,
        {"role": "assistant", "content": asker.red.redact(_as_text(asker.kind, texts))},
        {"role": "user", "content": broken_rules(guarded.hits, asker.red)},
    ]
    texts, run.model = asker.answer(retry)  # the answer kept is this one's
    results = guarded.caught(texts)
    if results is None:
        return texts
    guarded.redacted = True
    return [guard.redact(guarded.mode, text, result) for text, result in zip(texts, results)]


def _as_text(kind: _Kind, texts: Sequence[str]) -> str:
    """The first answer as the model is shown it again: its text, or a review's JSON."""
    if kind.schema is None:
        return texts[0] if texts else ""
    *pairs, reading = texts
    observations = [{"text": pairs[i], "read": pairs[i + 1]} for i in range(0, len(pairs) - 1, 2)]
    return json.dumps({"observations": observations, "reading": reading})


# ---- the two kinds of run ---------------------------------------------------------------------------------


def _question_texts(output: str | dict[str, Any]) -> list[str]:
    """A question's answer: its Markdown, one text."""
    return [output if isinstance(output, str) else ""]


def _review_texts(output: str | dict[str, Any]) -> list[str]:
    """A review's texts, in pairs and then one: each observation (at most `MAX_OBSERVATIONS`) and what it read, then
    the other reading. The schema was checked (`adapter._validate`): anything else is left out."""
    data = output if isinstance(output, dict) else {}
    observations = _objects(data.get("observations"))[:MAX_OBSERVATIONS]
    return [_text(o, key) for o in observations for key in ("text", "read")] + [_text(data, "reading")]


def _objects(found: object) -> list[dict[str, Any]]:
    """The objects in what the model gave as a list; none when it gave something else."""
    return [o for o in found if isinstance(o, dict)] if isinstance(found, list) else []


def _text(data: Mapping[str, Any], key: str) -> str:
    return str(data.get(key) or "")


_QUESTION: Final = _Kind(schema=None, texts=_question_texts)
_REVIEW: Final = _Kind(schema=REVIEW_SCHEMA, texts=_review_texts)


def _record(run: AgentMessage, texts: Sequence[str], guarded: _Guarded) -> None:
    """Record what the model answered (the caller commits). An answer with nothing in it is an error, as no answer
    was given; a review keeps its checks."""
    run.guard_hits, run.regenerations = list(guarded.hits), guarded.regenerations
    run.status = AgentStatus.REDACTED if guarded.redacted else AgentStatus.OK
    if run.trigger == CoachTrigger.PLAN_REVIEW:
        run.review = _reviewed(run.review, texts)
        shown = _review_lines(run.review)
    else:
        shown = texts[0].strip()
    run.response = shown
    if not shown:
        run.status, run.error = AgentStatus.ERROR, EMPTY_ANSWER


def _reviewed(review: PlanReviewRecord | None, texts: Sequence[str]) -> PlanReviewRecord:
    """The review with what the model added: its observations (those with words) and its other reading."""
    *pairs, reading = [_part(text) for text in texts]
    observations: list[CoachObservation] = [
        {"text": pairs[i], "read": pairs[i + 1]} for i in range(0, len(pairs) - 1, 2) if pairs[i]
    ]
    checks = review["checks"] if review else []
    return {"checks": checks, "observations": observations, "reading": reading or None, "alone": None}


def _part(text: str) -> str:
    """A text of a review, trimmed; one the guard left nothing of says that something was removed, as a line of an
    answer does (`guard.REMOVED_LINE`), not that the whole answer was withheld."""
    kept = text.strip()
    return REMOVED_LINE if kept == WITHHELD else kept


def _review_lines(review: PlanReviewRecord) -> str:
    """The review as the exchange log shows it: each observation, then the other reading."""
    lines = [f"- {o['text']} (It read: {o['read']})" for o in review["observations"]]
    if review["reading"]:
        lines.append(f"Another reading: {review['reading']}")
    return "\n".join(lines)
