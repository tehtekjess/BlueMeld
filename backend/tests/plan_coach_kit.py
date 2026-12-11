"""What the tests of the coach on a team's plan share (test_plan_coach*.py, test_races_plan_coach.py): asking it for a
review or a question, letting a (faked) model answer, and reading the runs it logged. On a small organization."""

from __future__ import annotations

from typing import Any, Final

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.agents.models import AgentMessage
from bluemeld.realtime import bus

from agents_testkit import use_models
from conftest import UserClient
from plan_kit import plan_url
from small_org import SmallOrg

QUESTION: Final = "Which question should we work first?"
PAUSED: Final = "The coach is paused by the Intel cell"
RATE_LIMITED: Final = "The coach is rate limited on this plan; try again in a few minutes"
NEEDS_MODEL: Final = "Asking the coach needs a model, and none is available under this organization's model policy"
CHOSE_BANK: Final = "You chose the question bank for your coach, and asking about the plan needs a model"


def coach_url(org: SmallOrg, path: str = "") -> str:
    """The address of the coach on the team's plan, or of one of its requests."""
    return plan_url(org, f"/coach{path}")


def review(c: UserClient, org: SmallOrg) -> Any:
    """`c`'s request for a review of the team's plan: its response."""
    return c.post(coach_url(org, "/review"))


def reviewed(c: UserClient, org: SmallOrg) -> dict[str, Any]:
    """The run of a review `c` asked for, as the API returned it."""
    r = review(c, org)
    assert r.status_code == 201, r.text
    return dict(r.json())


def ask(c: UserClient, org: SmallOrg, question: str = QUESTION) -> Any:
    """`c`'s question to the coach about the team's plan: its response."""
    return c.post(coach_url(org, "/ask"), json={"question": question})


def coach_state(c: UserClient, org: SmallOrg) -> dict[str, Any]:
    """The coach on the team's plan, as `c` reads it."""
    return dict(c.ok("get", coach_url(org)))


def allow_models(
    org: SmallOrg, monkeypatch: pytest.MonkeyPatch, *, per_hour: int = 0, per_day: int = 0, **more: Any
) -> None:
    """Let the (faked) cloud models answer, with this allowance per person (0: no limit)."""
    use_models(monkeypatch)
    settings = {"coach_model_per_hour": per_hour, "coach_model_per_day": per_day}
    org.admin.ok("put", "/v1/admin/organization", json={"model_policy": "cloud", "settings": settings, **more})


def set_org(org: SmallOrg, **changes: Any) -> None:
    """Change organization settings as its admin (`coach_mode`, `coach_mode_locked`, `pii_redaction`, ...)."""
    org.admin.ok("put", "/v1/admin/organization", json=changes)


def pause(org: SmallOrg, paused: bool = True) -> None:
    """The Intel cell pauses the coach, or lets it go on."""
    org.intel_lead.ok("post", "/v1/intel/coach-controls/pause", json={"paused": paused})


def logged(db: Session, ws_id: str) -> list[AgentMessage]:
    """The coach's runs logged on the team's plan, oldest first."""
    db.expire_all()
    rows = select(AgentMessage).where(AgentMessage.workspace_id == ws_id, AgentMessage.investigation_id.is_(None))
    return list(db.scalars(rows.order_by(AgentMessage.id)).all())


def broadcasts(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, Any]]:
    """Every live update sent from now on, on any topic: its topic and message."""
    sent: list[tuple[str, Any]] = []
    monkeypatch.setattr(bus, "broadcast", lambda topic, payload: sent.append((topic, payload)))
    return sent
