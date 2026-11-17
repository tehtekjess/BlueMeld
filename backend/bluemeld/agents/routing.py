"""Routing: which model each agent task asks, and with what limits (SPEC 3.3, 5).

`DEFAULT_ROUTING` is the built-in table; `BLUEMELD_ROUTING_FILE` (JSON or YAML) lays its tasks over it,
and an admin may choose the Claude model of a task (`MODEL_CHOICES`, the organization's `models`
setting), which takes the place of the task's primary route. `adapter.py` tries the routes in order.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Final, Literal

import yaml  # type: ignore[import-untyped]  # PyYAML ships no types; types-PyYAML is not installed
from typing_extensions import TypedDict

from ..config import get_settings

Effort = Literal["low", "medium", "high", "xhigh", "max"]
ANTHROPIC_PROVIDER: Final = "anthropic"
LOCAL_PROVIDER: Final = "local"


class Route(TypedDict, total=False):
    """How one task is routed: `provider/model` names, and the call's limits."""

    primary: str
    fallback: str
    max_tokens: int
    effort: Effort


# The default picks: Haiku-tier for the training and guided coach, Sonnet-tier for the operational
# coach, rewrites, the map agent, and campaign theory drafts. Override with BLUEMELD_ROUTING_FILE, or
# an admin's choice of model (`MODEL_CHOICES`). The newer models think before they answer, and the
# thinking counts toward `max_tokens`, so the coach's limits leave room for it.
DEFAULT_ROUTING: dict[str, Route] = {
    "coach_training": {
        "primary": "anthropic/claude-haiku-5-5",
        "fallback": "local/default",
        "max_tokens": 4000,
        "effort": "low",
    },
    "coach_guided": {
        "primary": "anthropic/claude-haiku-5-5",
        "fallback": "local/default",
        "max_tokens": 4000,
        "effort": "low",
    },
    "coach_operational": {
        "primary": "anthropic/claude-sonnet-5-5",
        "fallback": "local/default",
        "max_tokens": 8000,
        "effort": "low",
    },
    "rewrite": {
        "primary": "anthropic/claude-sonnet-5-5",
        "fallback": "local/default",
        "max_tokens": 6000,
        "effort": "low",
    },
    "map_agent": {
        "primary": "anthropic/claude-sonnet-5",
        "fallback": "local/default",
        "max_tokens": 16000,
        "effort": "high",
    },
    "campaign_draft": {
        "primary": "anthropic/claude-sonnet-5",
        "fallback": "local/default",
        "max_tokens": 1500,
        "effort": "medium",
    },
}


# The Claude models an admin may choose for a task, by API id, with the name the admin sees.
MODEL_CHOICES: Final[dict[str, str]] = {
    "claude-haiku-5-5": "Claude Haiku 5.5",
    "claude-sonnet-5-5": "Claude Sonnet 5.5",
    "claude-opus-5-5": "Claude Opus 5.5",
    "claude-haiku-4-5": "Claude Haiku 4.5",
    "claude-sonnet-5": "Claude Sonnet 5",
}
# The organization setting that holds an admin's choices: task -> a key of `MODEL_CHOICES`.
MODELS_SETTING: Final = "models"
# The tasks an admin may choose a model for, with the name the admin sees.
MODEL_TASKS: Final[dict[str, str]] = {
    "coach_training": "Coach, training mode",
    "coach_guided": "Coach, guided mode",
    "coach_operational": "Coach, operational mode",
    "rewrite": "Plain-language rewrite",
    "map_agent": "Network diagram reading",
    "campaign_draft": "Campaign theory draft",
}


def chosen_models(value: object) -> dict[str, str]:
    """An organization's `models` setting as the adapter reads it: each task an admin chose a listed
    model for. Anything else in the setting (untyped JSON) is left out."""
    if not isinstance(value, dict):
        return {}
    return {
        task: model
        for task, model in value.items()
        if isinstance(task, str) and task in MODEL_TASKS and isinstance(model, str) and model in MODEL_CHOICES
    }


def default_model(task: str) -> str:
    """The model a task asks first when no admin chose one: its route's primary, without the provider
    ("claude-haiku-5-5", or "local/default" when the routing file starts it on the local route)."""
    primary = routing().get(task, {}).get("primary", "")
    provider, _, model = primary.partition("/")
    return model if provider == ANTHROPIC_PROVIDER else primary


def routing() -> dict[str, Route]:
    """The routing table: the defaults, with the routing file's tasks laid over them.

    Raises:
        TypeError: The routing file does not map tasks to routes.
    """
    path = get_settings().routing_file
    if not path or not Path(path).exists():
        return DEFAULT_ROUTING
    text = Path(path).read_text(encoding="utf-8")
    data: Any  # the routing file is untyped JSON or YAML
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        data = yaml.safe_load(text)
    routes = data.get("routing", data) if isinstance(data, dict) else data
    if not isinstance(routes, dict):
        raise TypeError(f"{path}: the routing table must map each task to its route")
    return {**DEFAULT_ROUTING, **routes}
