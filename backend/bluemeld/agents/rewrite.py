"""The plain-language rewrite (SPEC 5): the team's text rewritten for management by a model, as a draft coach
card, with indicator values taken out. It needs a model: without one, the card says so."""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any, Final

from sqlalchemy.orm import Session

from ..boards.extractor import extract_observables
from ..boards.models import Event, Investigation
from ..observables.constants import BuiltinType
from ..ttp.models import TTPReport
from .adapter import Adapter, ModelDisabled, ModelError
from .coach_runs import (
    Answer,
    CoachJob,
    Exchange,
    count_only_if_answered,
    log_exchange,
    post_coach_card,
    record_model,
)
from .context import rewrite_context
from .guard import GuardHit
from .models import AgentStatus, CoachTrigger, RewriteTarget
from .prompts import REWRITE_SYSTEM
from .redaction import Redactor
from .routing import MODELS_SETTING

# Observable types whose values must not survive into management text.
INDICATOR_TYPES: Final = frozenset(
    {BuiltinType.IP, BuiltinType.HASH, BuiltinType.URL, BuiltinType.DOMAIN, BuiltinType.EMAIL}
)
DRAFT_LABEL: Final = re.compile(r"^\s*DRAFT[:\s-]*", re.I)
NOTHING_TO_REWRITE: Final = (
    "There is no text to rewrite yet. Write the summary or the event's analyst description first."
)
REWRITE_NEEDS_A_MODEL: Final = (
    "The plain-language rewrite needs a model, and none is available under this organization's model policy."
)


def run_rewrite(db: Session, job: CoachJob) -> None:
    """Rewrite the selected text (or the target's current text) for management, as a draft card."""
    target: str | None = job.payload.get("target")
    source = _rewrite_source(db, job.inv, job.payload)
    if source is None or not source.strip():
        _nothing_to_rewrite(db, job, posted=source is not None)
        return
    prompt = rewrite_context(db, job.inv, source)
    try:
        text, model = _rewrite_with_model(job, prompt)
    except (ModelDisabled, ModelError) as e:
        if isinstance(e, ModelDisabled):  # no model was asked, so the run counts only if an earlier attempt's was
            count_only_if_answered(job.queued)
        post_coach_card(db, job, REWRITE_NEEDS_A_MODEL, {"type": "rewrite", "target": target, "error": True})
        failed = Answer("", AgentStatus.ERROR, error=str(e))
        log_exchange(db, job.inv, Exchange(CoachTrigger.REWRITE, job.mode, prompt, failed, job.user_id), job.queued)
        return
    record_model(db, job.queued, model)  # it stays counted whatever happens before the draft is posted
    draft, leaked = _without_indicators(DRAFT_LABEL.sub("", text).strip())
    assert target is not None  # nosec B101  # the rewrite route always names a target
    _post_draft(db, job, target, draft=draft, made={"model": model, "indicators_removed": len(leaked)})
    hits: list[GuardHit] = [{"rule": "indicator_value", "match": v} for v in leaked]
    done = Answer(text, AgentStatus.OK, model, hits)
    log_exchange(db, job.inv, Exchange(CoachTrigger.REWRITE, job.mode, prompt, done, job.user_id), job.queued)


def _nothing_to_rewrite(db: Session, job: CoachJob, *, posted: bool) -> None:
    """No model is asked: the card says there is nothing to rewrite (`posted`), or the event is gone."""
    if posted:
        post_coach_card(db, job, NOTHING_TO_REWRITE, {"type": "rewrite", "target": job.payload.get("target")})
    if job.queued is not None:
        job.queued.status, job.queued.assisted = AgentStatus.DROPPED, False


def _post_draft(db: Session, job: CoachJob, target: str, *, draft: str, made: dict[str, Any]) -> None:
    """Post the draft for management as a coach card; `made` says by which model, and what was taken out."""
    meta = {
        "type": "rewrite",
        "target": target,
        "event_id": job.payload.get("event_id"),
        "ttp_report_id": job.payload.get("ttp_report_id"),
        "draft": draft,
        **made,
    }
    post_coach_card(db, job, f"DRAFT for management ({_target_label(target)}):\n\n{draft}", meta)


def _rewrite_source(db: Session, inv: Investigation, payload: Mapping[str, Any]) -> str | None:
    """The text to rewrite: what the person selected, else the target's current text. None when
    the event to rewrite isn't on this board."""
    source: str = payload.get("text") or ""
    target: str | None = payload.get("target")
    event_id: str | None = payload.get("event_id")
    if target == RewriteTarget.EVENT and event_id:
        return _event_text(db, inv, event_id, source)
    if source or target is None:
        return source
    return _target_text(db, inv, target, payload.get("ttp_report_id"))


def _target_text(db: Session, inv: Investigation, target: str, ttp_id: str | None) -> str:
    """The target's current text: a TTP report's behavior, or one of the board's own texts."""
    if target == RewriteTarget.TTP_MANAGEMENT_TEXT:
        t = db.get(TTPReport, ttp_id or "")
        return (t.behavior if t else "") or ""
    return _board_text(inv).get(target, "")


def _event_text(db: Session, inv: Investigation, event_id: str, selected: str) -> str | None:
    """The selected text, else the event's analyst description; None when the event isn't on the board."""
    ev = db.get(Event, event_id)
    if not ev or ev.investigation_id != inv.id:
        return None
    return selected or ev.description_analyst


def _board_text(inv: Investigation) -> dict[str, str]:
    """The board's own texts, by rewrite target."""
    return {
        RewriteTarget.MANAGEMENT_SUMMARY: (inv.summary or "") + "\n\n" + (inv.assessment or ""),
        RewriteTarget.SUMMARY: inv.summary or "",
        RewriteTarget.ASSESSMENT: inv.assessment or "",
    }


def _target_label(target: str) -> str:
    return "event" if target == RewriteTarget.EVENT else target.replace("_", " ")


def _rewrite_with_model(job: CoachJob, prompt: str) -> tuple[str, str]:
    """The model's rewrite (PII redacted on the way), and the model that wrote it."""
    adapter = Adapter(job.org.model_policy, job.org.setting(MODELS_SETTING))
    red = Redactor(job.org.pii_redaction)
    res = adapter.complete("rewrite", REWRITE_SYSTEM, [{"role": "user", "content": red.redact(prompt)}])
    return red.restore(str(res.output)).strip(), res.model


def _without_indicators(draft: str) -> tuple[str, list[str]]:
    """The draft with indicator values (addresses, hashes, URLs, domains, emails) replaced where
    they are written (in any case, defanged or not), and the values removed as written. This is
    the rewrite's guard: they must not reach management text."""
    spans = _indicator_spans(draft)
    leaked = [draft[start:end] for start, end in spans]
    for start, end in reversed(spans):  # from the end, so the earlier spans keep their offsets
        draft = draft[:start] + "[indicator]" + draft[end:]
    return draft, leaked


def _indicator_spans(draft: str) -> list[tuple[int, int]]:
    """Where indicator values are written in the draft, in order; a value inside another goes with it."""
    spans: list[tuple[int, int]] = []
    for f in sorted((f for f in extract_observables(draft) if f.type in INDICATOR_TYPES), key=lambda f: f.start):
        if spans and f.start < spans[-1][1]:
            spans[-1] = (spans[-1][0], max(spans[-1][1], f.end))
        else:
            spans.append((f.start, f.end))
    return spans
