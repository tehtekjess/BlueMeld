"""The organization's settings as an admin changes them (SPEC 3): what each may hold, and applying a
change. `routes/organization.py` saves an admin's edit with it, and a firm kit's import
(`incident/kit_import.py`) applies the kit's settings the same way, so both refuse the same values."""

from __future__ import annotations

from typing import Any, Final

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..agents.allowance import LIMIT_SETTINGS
from ..agents.routing import MODEL_CHOICES, MODEL_TASKS, MODELS_SETTING
from ..cop.models import NETWORK_MODELS
from ..core.locks import lock_and_reload
from ..core.models import COACH_MODES, MANAGEMENT_VIEW_SETTING, MANAGEMENT_VIEWS, MODEL_POLICIES, Organization
from ..core.router_auth import oidc_configured
from ..observables.internal_names import SETTING as INTERNAL_DOMAINS
from ..observables.internal_names import clean_internal_domains
from ..observables.models import IOC_MODES

# On/off settings an admin sets as they are.
TOGGLES: Final = (
    "pii_redaction",
    "legal_hold",
    "allow_restricted_html_export",
    "local_accounts",
    "next_steps_strip",
    "intel_lead_approves_urgent",
    "allow_self_approval",
)
# Organization settings (free-form JSON) whose values must come from a closed set.
SETTING_CHOICES: Final = {
    "ioc_mode": IOC_MODES,
    "network_model": NETWORK_MODELS,
    MANAGEMENT_VIEW_SETTING: MANAGEMENT_VIEWS,
}
# How a refusal names each setting.
SETTING_LABELS: Final = {
    "ioc_mode": "IOC mode",
    "network_model": "network model",
    MANAGEMENT_VIEW_SETTING: "Management view",
}
MIN_RETENTION_DAYS: Final = 1
# About 2,700 years: longer than any board is kept, and well within what the column holds.
MAX_RETENTION_DAYS: Final = 1_000_000
# Organization settings (free-form JSON) that are a whole number of seconds, and their range; a
# null clears one. Replays read the step window (SPEC 3.8).
SETTING_SECONDS: Final = {"replay_cluster_window_s": (0, 86_400)}
SECONDS_LABELS: Final = {"replay_cluster_window_s": "replay step window"}
# Organization settings (free-form JSON) that are a whole number in a range; a null clears one. The
# coach's model allowance per person (SPEC 5), where 0 is no limit.
SETTING_COUNTS: Final = LIMIT_SETTINGS
COUNT_LABELS: Final = {
    "coach_model_per_hour": "coach's model answers per person per hour",
    "coach_model_per_day": "coach's model answers per person per day",
}
# Organization settings (free-form JSON) that are on or off; a null clears one. Whether the team sees why the
# question bank asked each question (SPEC 5).
SETTING_FLAGS: Final = {"coach_show_reasons": "setting that shows why the coach asked"}


class OrgIn(BaseModel):
    """Settings to change; a missing field is left as it is."""

    name: str | None = None
    labels: dict[str, str] | None = None
    coach_mode: str | None = None
    coach_mode_locked: bool | None = None
    model_policy: str | None = None
    pii_redaction: bool | None = None
    retention_days: int | None = Field(None, ge=MIN_RETENTION_DAYS, le=MAX_RETENTION_DAYS)
    clear_retention: bool = False
    legal_hold: bool | None = None
    attack_version: str | None = None
    allow_restricted_html_export: bool | None = None
    local_accounts: bool | None = None
    next_steps_strip: bool | None = None
    intel_lead_approves_urgent: bool | None = None
    allow_self_approval: bool | None = None
    settings: dict[str, Any] | None = None  # organization settings: free-form JSON


def apply_changes(db: Session, o: Organization, body: OrgIn) -> None:
    """Change the organization's settings to `body`'s; the caller audits and commits.

    Raises:
        HTTPException: 422 for the first value refused (an unknown coach mode, a setting outside its
            choices, local accounts off with no SSO), before anything is changed.
    """
    _check_local_accounts(o, body)
    settings = _checked_settings(body.settings) if body.settings is not None else None
    _check_coach(body)
    if body.name:
        o.name = body.name
    if body.labels is not None:
        # a label of spaces only is empty: dropped, so the default shows (SPEC 3.5)
        o.labels_json = {k: v.strip() for k, v in body.labels.items() if v.strip()}
    _apply_coach(o, body)
    for k in TOGGLES:
        if getattr(body, k) is not None:
            setattr(o, k, getattr(body, k))
    _apply_retention(o, body)
    if body.attack_version:
        o.attack_version = body.attack_version
    if settings is not None:
        _apply_settings(db, o, settings)


def _apply_settings(db: Session, o: Organization, settings: dict[str, Any]) -> None:
    # The settings are one JSON column, read here and written back whole: another admin's change
    # saved at the same instant is read first (the organization is held until this one commits).
    lock_and_reload(db, o)
    o.settings_json = {**(o.settings_json or {}), **settings}


def _check_local_accounts(o: Organization, body: OrgIn) -> None:
    """With no SSO to fall back on, turning local accounts off would lock everyone out, this admin too."""
    if body.local_accounts is False and o.local_accounts and not oidc_configured():
        raise HTTPException(
            422,
            "Local accounts can't be turned off: SSO (OIDC) is not configured on this server, "
            "so nobody could sign in, including you",
        )


def _check_coach(body: OrgIn) -> None:
    if body.coach_mode is not None and body.coach_mode not in COACH_MODES:
        raise HTTPException(422, f"The coach mode must be one of {', '.join(COACH_MODES)}")
    if body.model_policy is not None and body.model_policy not in MODEL_POLICIES:
        raise HTTPException(422, f"The model policy must be one of {', '.join(MODEL_POLICIES)}")


def _apply_coach(o: Organization, body: OrgIn) -> None:
    if body.coach_mode is not None:
        o.coach_mode = body.coach_mode
    if body.coach_mode_locked is not None:
        o.coach_mode_locked = body.coach_mode_locked
    if body.model_policy is not None:
        o.model_policy = body.model_policy


def _apply_retention(o: Organization, body: OrgIn) -> None:
    if body.retention_days is not None:
        o.retention_days = body.retention_days
    if body.clear_retention:
        o.retention_days = None


def _whole_in(value: object, low: int, high: int) -> bool:
    """Whether `value` is a whole number (not a flag) from `low` to `high`."""
    return isinstance(value, int) and not isinstance(value, bool) and low <= value <= high


def _internal_domains(settings: dict[str, Any]) -> dict[str, Any]:
    """The settings with their internal DNS suffixes as kept (SPEC 3.11): trimmed, lower-cased, once
    each; null clears them.

    Raises:
        InternalDomainsError: an input error (422) for anything but a list of at most
            `MAX_INTERNAL_DOMAINS` DNS suffixes.
    """
    if INTERNAL_DOMAINS not in settings:
        return settings
    return {**settings, INTERNAL_DOMAINS: clean_internal_domains(settings[INTERNAL_DOMAINS] or [])}


def _checked_settings(settings: dict[str, Any]) -> dict[str, Any]:
    """The organization settings to merge, once each is within what it may hold."""
    settings = _internal_domains(settings)
    for key, choices in SETTING_CHOICES.items():
        if key in settings and settings[key] not in choices:
            raise HTTPException(422, f"The {SETTING_LABELS[key]} setting must be one of {', '.join(choices)}")
    _check_whole_numbers(settings)
    if MODELS_SETTING in settings:
        settings = {**settings, MODELS_SETTING: _checked_models(settings[MODELS_SETTING])}
    return settings


def _check_whole_numbers(settings: dict[str, Any]) -> None:
    """Refuse (422) a number of seconds or a count outside its range, or a flag that isn't one; a null
    one clears it."""
    for key, (low, high) in SETTING_SECONDS.items():
        if not _whole_or_null(settings, key, low, high):
            raise HTTPException(
                422, f"The {SECONDS_LABELS[key]} must be a whole number of seconds from {low} to {high}"
            )
    for key, (low, high) in SETTING_COUNTS.items():
        if not _whole_or_null(settings, key, low, high):
            raise HTTPException(422, f"The {COUNT_LABELS[key]} must be a whole number from {low} (no limit) to {high}")
    for key, label in SETTING_FLAGS.items():
        if settings.get(key) is not None and not isinstance(settings[key], bool):
            raise HTTPException(422, f"The {label} must be true or false")


def _whole_or_null(settings: dict[str, Any], key: str, low: int, high: int) -> bool:
    """Whether the setting, when given, is a whole number from `low` to `high` or null."""
    return settings.get(key) is None or _whole_in(settings[key], low, high)


def _checked_models(models: object) -> dict[str, str]:
    """The models an admin chose, task by task, without the tasks left to their default (an empty or
    null choice); null clears every choice.

    Raises:
        HTTPException: 422 for anything but a map from a task to one of the listed models.
    """
    if models is None:
        return {}
    if not isinstance(models, dict):
        raise HTTPException(422, "The models setting must map each task to a model")
    unknown = sorted(str(task) for task in models if task not in MODEL_TASKS)
    if unknown:
        raise HTTPException(422, f"Models are chosen only for {', '.join(MODEL_TASKS)}, not {', '.join(unknown)}")
    for task, model in models.items():
        if model not in (None, "", *MODEL_CHOICES):
            choices = ", ".join(MODEL_CHOICES)
            raise HTTPException(
                422, f"The model for {MODEL_TASKS[task]} must be one of {choices}, or empty for the default"
            )
    return {task: model for task, model in models.items() if model}
