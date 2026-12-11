"""The coach's model allowance (SPEC 5): how many coach runs each person may have answered by a model in
any hour and in any 24 hours. The organization sets both (`0` is no limit); once either is used up, the
coach answers that person from the question bank instead, and a plain-language rewrite (which needs a
model) is refused.

A run counts from the moment it is asked for: `request_coach` logs it as queued, `assisted` when it may
ask a model, so a burst of requests can't all pass before the first of them has run."""

from __future__ import annotations

from datetime import timedelta
from enum import StrEnum
from typing import Final

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.models import Organization
from ..db import utcnow
from .models import AgentMessage, AgentName

# The organization settings (free-form JSON), and what each holds when an admin hasn't set it.
PER_HOUR_SETTING: Final = "coach_model_per_hour"
PER_DAY_SETTING: Final = "coach_model_per_day"
DEFAULT_PER_HOUR: Final = 10
DEFAULT_PER_DAY: Final = 50
# A limit of this means none.
UNLIMITED: Final = 0
# The most either may be set to: a limit, not a count of every run there will ever be.
MAX_PER_HOUR: Final = 1_000
MAX_PER_DAY: Final = 10_000
# The limits' ranges, by setting: what `admin/settings.py` checks an admin's value against.
LIMIT_SETTINGS: Final = {PER_HOUR_SETTING: (UNLIMITED, MAX_PER_HOUR), PER_DAY_SETTING: (UNLIMITED, MAX_PER_DAY)}


class Window(StrEnum):
    """The allowance that is used up: the hour's, or the day's."""

    HOUR = "hour"
    DAY = "day"


WINDOWS: Final = {
    Window.HOUR: (PER_HOUR_SETTING, DEFAULT_PER_HOUR, timedelta(hours=1)),
    Window.DAY: (PER_DAY_SETTING, DEFAULT_PER_DAY, timedelta(hours=24)),
}


def limit(org: Organization, window: Window) -> int:
    """The organization's limit for `window`: its setting when it holds a whole number in range, else
    the default. `UNLIMITED` (0) is no limit."""
    key, default, _ = WINDOWS[window]
    value = org.setting(key)
    low, high = LIMIT_SETTINGS[key]
    if isinstance(value, int) and not isinstance(value, bool) and low <= value <= high:
        return value
    return default


def used(db: Session, user_id: str, since_ago: timedelta) -> int:
    """How many coach runs `user_id` asked for in the last `since_ago` that could ask a model."""
    return (
        db.scalar(
            select(func.count())
            .select_from(AgentMessage)
            .where(
                AgentMessage.user_id == user_id,
                AgentMessage.agent == AgentName.COACH,
                AgentMessage.assisted.is_(True),
                AgentMessage.created_at >= utcnow() - since_ago,
            )
        )
        or 0
    )


def used_up(db: Session, org: Organization, user_id: str) -> Window | None:
    """The allowance `user_id` has used up (the hour's before the day's), or None while both have room."""
    for window, (_, _, span) in WINDOWS.items():
        cap = limit(org, window)
        if cap != UNLIMITED and used(db, user_id, span) >= cap:
            return window
    return None


# What a refusal says needs a model, by default: the plain-language rewrite.
REWRITE_NEEDS: Final = "the plain-language rewrite"


def used_up_message(window: Window, cap: int, needs: str = REWRITE_NEEDS) -> str:
    """Why a request that needs a model (a rewrite, or a question about a team's plan) was refused: the person's
    allowance for the hour or the day is used up."""
    span = "this hour" if window == Window.HOUR else "the last 24 hours"
    return (
        f"You have used your model allowance ({cap} coach answers in {span}); {needs} needs a model, so try again later"
    )
