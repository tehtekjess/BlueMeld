"""Investigation coach: triggers, and the job that runs it (the plain-language rewrite is `rewrite.py`). Coach output
lands on the board as a coach card, after the guard; without a model, or once the asker's model
allowance (`allowance.py`) is used up, the offline coach (`offline.py`) answers from the question bank.
A run is logged as queued when it is asked for, the board held meanwhile, so the rate limit and the
allowance count a burst of requests before any of it runs. Once it has run, it counts toward the
allowance only if a model was asked (`coach_runs.record_model`, `count_only_if_answered`)."""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import timedelta
from http import HTTPStatus
from typing import Any, Final

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..boards.models import READ_ONLY_STATUSES, AuthorRole, CardKind, Investigation, Technique
from ..boards.service import post_card
from ..core.locks import lock
from ..core.models import CoachMode, Organization, User, Workspace
from ..core.principal import Principal, system_principal
from ..db import utcnow
from ..integrations.outbox import enqueue
from ..ttp.models import TTPReport
from . import guard
from .adapter import Adapter, ChatMessage, ModelDisabled, ModelError, models_usable
from .allowance import limit, used_up, used_up_message
from .coach_runs import Answer, CoachJob, Exchange, count_only_if_answered, log_exchange, record_model
from .coach_status import BUSY, CoachSource, busy_run, source_of
from .context import coach_context
from .guard import GuardHit, GuardResult
from .models import AgentMessage, AgentName, AgentStatus, CoachTrigger
from .offline import OfflineAnswer, offline_questions
from .prompts import system_prompt
from .redaction import Redactor
from .rewrite import run_rewrite
from .routing import MODELS_SETTING
from .wrapping import question

RATE_LIMIT_PER_10_MIN: Final = 12
RATE_LIMIT_WINDOW: Final = timedelta(minutes=10)
TRIGGERS: Final = tuple(CoachTrigger)
# A person asked for these; when the coach can't run, they are told why. Other triggers are skipped quietly.
EXPLICIT_TRIGGERS: Final = frozenset({CoachTrigger.ON_DEMAND, CoachTrigger.REWRITE})
MAX_QUESTION_CHARS: Final = 4000
MAX_BROKEN_RULES_NAMED: Final = 6
EMPTY_ANSWER: Final = "the model's answer was empty"
GAVE_UP: Final = "The coach's job failed for good, so the coach never answered"
# The organization setting that shows the team why the question bank asked each question (SPEC 5).
SHOW_REASONS_SETTING: Final = "coach_show_reasons"


def _org(db: Session, inv: Investigation) -> Organization:
    org = db.get(Organization, inv.org_id)
    assert org is not None  # nosec B101  # a board's organization outlives the board
    return org


def team_coach_mode(org: Organization, ws: Workspace | None) -> str:
    """A team's coach mode: its workspace's, unless the organization locks its own (SPEC 3.4)."""
    if ws and ws.coach_mode and not org.coach_mode_locked:
        return ws.coach_mode
    return org.coach_mode


def coach_mode(db: Session, inv: Investigation) -> str:
    """The board's coach mode: its team's."""
    return team_coach_mode(_org(db, inv), db.get(Workspace, inv.workspace_id))


def request_coach(
    db: Session,
    p: Principal,
    inv: Investigation,
    trigger: str,
    *,
    message: str | None = None,
    extra: Mapping[str, str | None] | None = None,
) -> bool:
    """Queue a coach run, logged as queued; returns whether it was queued. An explicit request
    (@coach, a rewrite) that cannot run is refused with the reason; the automatic triggers are skipped
    quietly. A run may ask a model while the asker's allowance has room and they haven't chosen the
    question bank; otherwise the coach answers from the question bank (a rewrite, which needs a model,
    is refused when the allowance is used up).

    Raises:
        HTTPException: 409 when the board is closed, the coach is paused, or the asker's last question
            is still being answered; 429 when the board reached the rate limit (explicit requests only),
            or a rewrite's asker their allowance.
    """
    org = _org(db, inv)
    _hold(db, p, inv)
    refusal = _refusal(db, p, inv, org, trigger=trigger)
    if refusal is not None:
        if trigger in EXPLICIT_TRIGGERS:
            raise refusal
        return False
    window = used_up(db, org, p.id)
    if window is not None and trigger == CoachTrigger.REWRITE:
        raise HTTPException(HTTPStatus.TOO_MANY_REQUESTS, used_up_message(window, limit(org, window)))
    # the person chose the question bank: a rewrite still needs a model
    bank = trigger != CoachTrigger.REWRITE and source_of(db, p) == CoachSource.BANK
    queued = AgentMessage(
        org_id=inv.org_id,
        workspace_id=inv.workspace_id,
        investigation_id=inv.id,
        agent=AgentName.COACH,
        trigger=trigger,
        mode=coach_mode(db, inv),
        prompt_hash="",
        status=AgentStatus.QUEUED,
        user_id=p.id,
        assisted=window is None and not bank and models_usable(org.model_policy),
    )
    db.add(queued)
    db.flush()
    enqueue(
        db,
        "coach",
        {
            "investigation_id": inv.id,
            "trigger": trigger,
            "user_id": p.id,
            "message": message,
            "message_id": queued.id,
            "allowance": window,
            "source": CoachSource.BANK if bank else None,
            **(extra or {}),
        },
        org_id=inv.org_id,
    )
    return True


def _hold(db: Session, p: Principal, inv: Investigation) -> None:
    """Hold the board and the asker while the request is counted: one request at a time counts the board's
    runs, and the asker's (a person may ask on several boards)."""
    lock(db, inv)
    asker = db.get(User, p.id) if p.is_user else None
    if asker is not None:
        lock(db, asker)


def _refusal(db: Session, p: Principal, inv: Investigation, org: Organization, *, trigger: str) -> HTTPException | None:
    """Why the request can't run: the board's reasons, or, for a question the person asked, that the coach is
    still answering their last one."""
    refusal = coach_refusal(db, inv, org)
    if refusal is None and trigger in EXPLICIT_TRIGGERS and busy_run(db, p.id) is not None:
        return HTTPException(HTTPStatus.CONFLICT, BUSY)
    return refusal


def coach_refusal(db: Session, inv: Investigation, org: Organization) -> HTTPException | None:
    """Why the coach can't run on the board now, or None when it can. The rate limit counts every run
    asked for on the board in the window, queued ones too."""
    if inv.status in READ_ONLY_STATUSES:
        # the job never answers on a closed board, so don't accept the request
        return HTTPException(HTTPStatus.CONFLICT, "The board is closed; the coach answers only on an open board")
    if org.coach_paused:
        return HTTPException(HTTPStatus.CONFLICT, f"The coach is paused by the {org.labels()['intel_cell']}")
    recent = (
        db.scalar(
            select(func.count())
            .select_from(AgentMessage)
            .where(
                AgentMessage.investigation_id == inv.id,
                AgentMessage.agent == AgentName.COACH,
                AgentMessage.created_at >= utcnow() - RATE_LIMIT_WINDOW,
            )
        )
        or 0
    )
    if recent >= RATE_LIMIT_PER_10_MIN:
        return HTTPException(
            HTTPStatus.TOO_MANY_REQUESTS, "The coach is rate limited on this board; try again in a few minutes"
        )
    return None


def _queued_run(db: Session, payload: Mapping[str, Any]) -> AgentMessage | None:
    """The run the job was logged as when it was asked for; None for a job queued before runs were."""
    return db.get(AgentMessage, payload["message_id"]) if payload.get("message_id") else None


def run_coach_job(db: Session, payload: Mapping[str, Any]) -> None:
    """Worker job: answer on the board as the coach (or rewrite text for management), then log
    the run. Does nothing once the board is closed, or the coach paused: the run is dropped. A run
    that has already ended (an earlier attempt of the job finished it) is left alone, so a job run
    again never answers twice."""
    queued = _queued_run(db, payload)
    if queued is not None and queued.status != AgentStatus.QUEUED:
        return
    inv = db.get(Investigation, payload["investigation_id"])
    if not inv or inv.status in READ_ONLY_STATUSES or _org(db, inv).coach_paused:
        _drop(db, queued)
        return
    job = CoachJob(
        inv=inv,
        org=_org(db, inv),
        actor=system_principal(inv.org_id),
        trigger=payload.get("trigger", CoachTrigger.ON_DEMAND),
        mode=coach_mode(db, inv),
        payload=payload,
        queued=queued,
    )
    if job.trigger == CoachTrigger.REWRITE:
        run_rewrite(db, job)
    else:
        _run_coach(db, job)
    db.commit()


def _drop(db: Session, queued: AgentMessage | None) -> None:
    """The run is dropped without running: it asked no model (an earlier attempt may have)."""
    if queued is not None:
        queued.status = AgentStatus.DROPPED
        count_only_if_answered(queued)
        db.commit()


def give_up_coach_job(db: Session, payload: Mapping[str, Any]) -> None:
    """The worker's give-up once a coach job has failed for good (the worker commits): its run, if still
    queued, ends as an error, so it no longer holds its asker, and it counts toward their model allowance
    only if a model answered one of the job's attempts."""
    run = _queued_run(db, payload)
    if run is None or run.status != AgentStatus.QUEUED:
        return
    run.status, run.error = AgentStatus.ERROR, GAVE_UP
    count_only_if_answered(run)


def _run_coach(db: Session, job: CoachJob) -> None:
    ttp_id = job.payload.get("ttp_report_id")
    ttp = db.get(TTPReport, ttp_id) if ttp_id else None
    ctx = coach_context(db, job.inv, job.trigger, job.mode, ttp=ttp)
    prompt = ctx["prompt"]
    message = (job.payload.get("message") or "")[:MAX_QUESTION_CHARS]
    if message:
        prompt += "\n\nTHE INVESTIGATOR ASKS (@coach):\n" + question(message)
    catalog = (
        [(t.attack_id, t.name) for t in db.scalars(select(Technique)).all()] if job.mode == CoachMode.TRAINING else None
    )
    # the team's question is their own words too: a technique it names is theirs to discuss
    answer = _answer(db, job, _CoachRun(job.mode, f"{ctx['player_text']}\n{message}", catalog), prompt)
    if not answer.text.strip():
        empty = replace(answer, text="", status=AgentStatus.ERROR, error=answer.error or "empty")
        log_exchange(db, job.inv, Exchange(job.trigger, job.mode, prompt, empty, job.user_id), job.queued)
        return
    post_card(
        db,
        job.actor,
        job.inv,
        body=answer.text.strip(),
        kind=CardKind.COACH,
        role=AuthorRole.COACH,
        reply_to_id=job.payload.get("reply_to_id"),
        meta=_card_meta(job, answer),
    )
    log_exchange(db, job.inv, Exchange(job.trigger, job.mode, prompt, answer, job.user_id), job.queued)


def _card_meta(job: CoachJob, answer: Answer) -> dict[str, Any]:
    """What a coach card says of its answer: how it was made, and for the question bank, why."""
    show_reasons = bool(answer.reasons) and job.org.setting(SHOW_REASONS_SETTING) is True
    return {
        "trigger": job.trigger,
        "mode": job.mode,
        "offline": answer.status in (AgentStatus.OFFLINE, AgentStatus.LIMITED),
        "guarded": answer.status == AgentStatus.REDACTED,
        "model": answer.model,
        # the asker's allowance that was used up, so the question bank answered
        "allowance": job.allowance if answer.status == AgentStatus.LIMITED else None,
        # the asker chose the question bank
        "source": job.payload.get("source"),
        # why the question bank asked each question, when the organization shows the team
        "reasons": list(answer.reasons) if show_reasons else None,
    }


@dataclass
class _CoachRun:
    """The guard's view of one coach run, and what the run learned so far. The log keeps the
    model and the guard's hits even when the model fails partway and the offline coach answers."""

    mode: str
    player_text: str
    catalog: list[tuple[str, str]] | None
    model: str | None = None
    hits: list[GuardHit] = field(default_factory=list)
    regenerations: int = 0

    def check(self, text: str) -> GuardResult:
        """Run the mode's output guard."""
        return guard.check(self.mode, text, self.player_text, self.catalog)

    def answer(self, text: str, status: str, error: str | None = None) -> Answer:
        """The answer, with what the run learned."""
        return Answer(text, status, self.model, tuple(self.hits), self.regenerations, error)

    def offline(self, answer: OfflineAnswer, status: str, error: str | None = None) -> Answer:
        """The question bank's answer, with why it asked each question."""
        return replace(self.answer(answer.text, status, error), reasons=tuple(answer.reasons))


def _answer(db: Session, job: CoachJob, run: _CoachRun, prompt: str) -> Answer:
    """The model's answer, or the offline coach's when no model can answer (or the model's answer
    is empty), the asker chose the question bank, or their model allowance was used up when they asked."""
    if job.payload.get("source") == CoachSource.BANK:
        return run.offline(_offline(db, job), AgentStatus.OFFLINE)
    if job.allowance is not None:
        return run.offline(_offline(db, job), AgentStatus.LIMITED)
    try:
        answer = _ask_model(db, job, run, prompt)
    except ModelDisabled:
        count_only_if_answered(job.queued)  # no model could be asked
        return run.offline(_offline(db, job), AgentStatus.OFFLINE)
    except ModelError as e:
        return run.offline(_offline(db, job), AgentStatus.OFFLINE, error=str(e))
    if not answer.text.strip():
        return run.offline(_offline(db, job), AgentStatus.OFFLINE, error=EMPTY_ANSWER)
    return answer


def _offline(db: Session, job: CoachJob) -> OfflineAnswer:
    message = (job.payload.get("message") or "")[:MAX_QUESTION_CHARS]
    return offline_questions(db, job.inv, job.trigger, job.payload.get("ttp_report_id"), message=message)


def _ask_model(db: Session, job: CoachJob, run: _CoachRun, prompt: str) -> Answer:
    """Ask the model; an answer that breaks the guard is regenerated once with the broken rules
    named, then redacted if it still breaks them. Once a model has answered, the run records it
    (`record_model`), so it stays counted whatever happens next."""
    adapter = Adapter(job.org.model_policy, job.org.setting(MODELS_SETTING))
    red = Redactor(job.org.pii_redaction)
    task, system = f"coach_{job.mode}", system_prompt(job.mode)
    msgs: list[ChatMessage] = [{"role": "user", "content": red.redact(prompt)}]
    res = adapter.complete(task, system, msgs)
    run.model = res.model
    record_model(db, job.queued, res.model)
    text = guard.normalize(red.restore(str(res.output)))
    first = run.check(text)
    if first.ok:
        return run.answer(text, AgentStatus.OK)
    run.hits, run.regenerations = list(first.hits), 1
    retry: list[ChatMessage] = [
        *msgs,
        {"role": "assistant", "content": red.redact(text)},
        {"role": "user", "content": _broken_rules(first.hits)},
    ]
    res = adapter.complete(task, system, retry)
    run.model = res.model  # the answer posted is this one's
    text = guard.normalize(red.restore(str(res.output)))
    second = run.check(text)
    if second.ok:
        return run.answer(text, AgentStatus.OK)
    run.hits += second.hits
    return run.answer(guard.redact(job.mode, text, second), AgentStatus.REDACTED)


def _broken_rules(hits: Sequence[GuardHit]) -> str:
    return (
        "Your previous answer broke these rules: "
        + "; ".join(f"{h['rule']} ({h['match']})" for h in hits[:MAX_BROKEN_RULES_NAMED])
        + ". Answer again without breaking them."
    )


def detect_mention(body: str) -> bool:
    """Whether a card's text asks the coach (`@coach`)."""
    return bool(re.search(r"(^|\s)@coach\b", body or "", re.I))
