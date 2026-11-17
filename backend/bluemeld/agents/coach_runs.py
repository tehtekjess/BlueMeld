"""A coach run as the job holds it (`CoachJob`), what the coach answered (`Answer`), and the exchange log
(`log_exchange`): shared by the coach's questions (`coach.py`) and the plain-language rewrite (`rewrite.py`)."""

from __future__ import annotations

import hashlib
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy.orm import Session

from ..boards.models import AuthorRole, CardKind, Investigation
from ..boards.service import post_card
from ..core.models import Organization
from ..core.principal import Principal
from .allowance import Window
from .guard import GuardHit
from .models import AgentMessage, AgentName, AgentStatus


@dataclass(frozen=True)
class Answer:
    """What the coach said, and how: the model that answered, what the guard caught, and the
    number of regenerations; for the offline coach, why it asked each question."""

    text: str
    status: str = AgentStatus.OK
    model: str | None = None
    hits: Sequence[GuardHit] = ()
    regenerations: int = 0
    error: str | None = None
    reasons: Sequence[str] = ()


@dataclass(frozen=True)
class Exchange:
    """One coach run for the exchange log: what asked for it, the prompt, and the answer."""

    trigger: str
    mode: str
    prompt: str  # logged as a hash only
    answer: Answer
    user_id: str | None = None


def record_model(db: Session, queued: AgentMessage | None, model: str) -> None:
    """Record on the queued run that `model` answered it, and commit, before anything is posted: should the
    job then fail and run again, or fail for good, the run keeps counting toward its asker's model allowance
    (`assisted`), as a model was asked. The job has written nothing else yet."""
    if queued is None:
        return
    queued.model, queued.assisted = model, True
    db.commit()


def count_only_if_answered(run: AgentMessage | None) -> None:
    """The run asked no model this time (it was dropped, no model could be asked, or its job failed for good):
    it counts toward its asker's model allowance (`assisted`) only if a model answered an earlier attempt
    (`record_model`)."""
    if run is not None:
        run.assisted = run.model is not None


def log_exchange(db: Session, inv: Investigation, exchange: Exchange, queued: AgentMessage | None = None) -> None:
    """Log how the coach run went (the caller commits): on the row it was `queued` as, or on a new one
    for a run queued before runs were logged when asked for. Logged runs count toward the board's rate
    limit. A model recorded on the row by an earlier attempt (`record_model`) stays when no model answered
    this one."""
    answer = exchange.answer
    row = queued or AgentMessage(
        org_id=inv.org_id,
        workspace_id=inv.workspace_id,
        investigation_id=inv.id,
        agent=AgentName.COACH,
        user_id=exchange.user_id,
    )
    row.trigger = exchange.trigger
    row.mode = exchange.mode
    row.model = answer.model or row.model
    row.prompt_hash = hashlib.sha256(exchange.prompt.encode()).hexdigest()
    row.response = answer.text
    row.guard_hits = list(answer.hits)
    row.regenerations = answer.regenerations
    row.status = answer.status
    row.error = answer.error
    row.reasons = list(answer.reasons)
    if queued is None:
        db.add(row)


@dataclass(frozen=True)
class CoachJob:
    """A queued coach run, with its board and organization loaded."""

    inv: Investigation
    org: Organization
    actor: Principal
    trigger: str
    mode: str
    payload: Mapping[str, Any]
    queued: AgentMessage | None = None

    @property
    def user_id(self) -> str | None:
        """Who asked, if a person did."""
        user_id: str | None = self.payload.get("user_id")
        return user_id

    @property
    def allowance(self) -> Window | None:
        """The asker's model allowance that was used up when they asked, so the question bank answers."""
        window = self.payload.get("allowance")
        return Window(window) if window in tuple(Window) else None


def post_coach_card(db: Session, job: CoachJob, body: str, meta: dict[str, Any]) -> None:
    """Post a coach card on the job's board."""
    post_card(db, job.actor, job.inv, kind=CardKind.COACH, role=AuthorRole.COACH, body=body, meta=meta)
