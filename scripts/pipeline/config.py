"""Load check.toml and turn it into the model (model.py), rejecting anything malformed.

Every key is checked: an unknown key is an error, so a typo never silently disables a check.
"""

from __future__ import annotations

import tomllib
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from .model import Command, Config, ConfigError, Profile, Settings, Step

Table = Mapping[str, Any]

WILDCARD = "*"
DEFAULTS = Settings(stages=())
SETTINGS_KEYS = frozenset(
    {"stages", "default_profile", "log_dir", "report", "jobs", "fail_fast", "tail_lines"}
    | {"default_timeout", "plain_output", "env", "tools"}
)
STEP_KEYS = frozenset(
    {"name", "stage", "cmd", "fix", "cleanup", "description", "cwd", "paths", "needs", "env"}
    | {"timeout", "required", "enabled", "keep_going", "ok_codes"}
)
PROFILE_KEYS = frozenset({"steps", "description", "jobs", "fail_fast", "advisory", "when_changed", "changed_since"})


def load_config(path: Path) -> Config:
    """Read the configuration at `path`.

    Raises:
        ConfigError: the file is missing, is not valid TOML, or describes an invalid pipeline.
    """
    raw = _read(path)
    _check_keys(raw, {"settings", "profiles", "step"}, "the file")
    settings = _settings(_table(raw, "settings", "the file"))
    steps = tuple(_step(entry, f"step #{i + 1}") for i, entry in enumerate(_tables(raw, "step")))
    profiles = {name: _profile(name, value) for name, value in _table(raw, "profiles", "the file").items()}
    config = Config(root=path.resolve().parent, settings=settings, profiles=profiles, steps=steps)
    validate(config)
    return config


def validate(config: Config) -> None:
    """Check that names are unique and every reference points at something that exists.

    Raises:
        ConfigError: the first problem found.
    """
    _check_unique_names(config)
    stages = set(config.settings.stages)
    names = {s.name for s in config.steps}
    for step in config.steps:
        if step.stage not in stages:
            raise ConfigError(f"step '{step.name}': unknown stage '{step.stage}'")
        for need in step.needs:
            if need not in names:
                raise ConfigError(f"step '{step.name}': needs unknown step '{need}'")
    _check_profiles(config, stages | names)
    _check_no_cycles(config)


# ---- sections ---------------------------------------------------------------------------------


def _settings(table: Table) -> Settings:
    where = "settings"
    _check_keys(table, SETTINGS_KEYS, where)
    stages = _strings(table, "stages", where, required=True)
    if not stages:
        raise ConfigError("settings.stages: list at least one stage")
    tools = {
        name: _as_strings(value, f"settings.tools.{name}") for name, value in _table(table, "tools", where).items()
    }
    return Settings(
        stages=stages,
        default_profile=_string(table, "default_profile", where, DEFAULTS.default_profile),
        log_dir=_string(table, "log_dir", where, DEFAULTS.log_dir),
        report=_string(table, "report", where, DEFAULTS.report),
        jobs=_positive_int(table, "jobs", where, DEFAULTS.jobs),
        fail_fast=_boolean(table, "fail_fast", where, DEFAULTS.fail_fast),
        tail_lines=_count(table, "tail_lines", where, DEFAULTS.tail_lines),
        default_timeout=_seconds(table, "default_timeout", where) or DEFAULTS.default_timeout,
        plain_output=_boolean(table, "plain_output", where, DEFAULTS.plain_output),
        env=_string_map(table, "env", where),
        tools=tools,
    )


def _step(table: Any, where: str) -> Step:
    if not isinstance(table, Mapping):
        raise ConfigError(f"{where}: must be a table")
    _check_keys(table, STEP_KEYS, where)
    name = _string(table, "name", where)
    where = f"step '{name}'"
    return Step(
        name=name,
        stage=_string(table, "stage", where),
        commands=_commands(table, "cmd", where, required=True),
        fix_commands=_commands(table, "fix", where),
        cleanup_commands=_commands(table, "cleanup", where),
        description=_string(table, "description", where, ""),
        cwd=_string(table, "cwd", where, "."),
        paths=_strings(table, "paths", where),
        needs=_strings(table, "needs", where),
        env=_string_map(table, "env", where),
        timeout=_seconds(table, "timeout", where),
        required=_boolean(table, "required", where, True),
        enabled=_boolean(table, "enabled", where, True),
        keep_going=_boolean(table, "keep_going", where, False),
        ok_codes=frozenset(_integers(table, "ok_codes", where) or (0,)),
    )


def _profile(name: str, value: Any) -> Profile:
    where = f"profile '{name}'"
    if isinstance(value, list):
        return Profile(name=name, items=_as_strings(value, where))
    if not isinstance(value, Mapping):
        raise ConfigError(f"{where}: must be a list of steps or a table")
    _check_keys(value, PROFILE_KEYS, where)
    return Profile(
        name=name,
        items=_strings(value, "steps", where, required=True),
        description=_string(value, "description", where, ""),
        jobs=_positive_int(value, "jobs", where, 1) if _has(value, "jobs") else None,
        fail_fast=_boolean(value, "fail_fast", where, False) if _has(value, "fail_fast") else None,
        advisory=_strings(value, "advisory", where),
        when_changed=_strings(value, "when_changed", where),
        changed_since=_string(value, "changed_since", where, "") or None,
    )


def _has(table: Table, key: str) -> bool:
    return table.get(key) is not None


# ---- cross-checks ---------------------------------------------------------------------------


def _check_unique_names(config: Config) -> None:
    seen: set[str] = set()
    for step in config.steps:
        if step.name in seen:
            raise ConfigError(f"step '{step.name}' is defined twice")
        seen.add(step.name)
    for kind, names in (("stage", config.settings.stages), ("profile", config.profiles)):
        clash = seen.intersection(names)
        if clash:
            raise ConfigError(f"'{sorted(clash)[0]}' is both a step and a {kind}")
        seen.update(names)


def _check_when_changed(config: Config, profile: Profile) -> None:
    """A profile's `when_changed` steps need a branch to compare with, and each must say which files
    it covers: a step without `paths` would always run, so it belongs in `steps`."""
    if not profile.when_changed:
        return
    if not profile.changed_since:
        raise ConfigError(f"profile '{profile.name}': when_changed needs changed_since, the branch to compare with")
    for name in profile.when_changed:
        step = config.step_named(name)
        if step is not None and not step.paths:
            raise ConfigError(
                f"profile '{profile.name}': when_changed step '{name}' has no paths, so it would always run"
            )


def _check_profiles(config: Config, known: set[str]) -> None:
    known = known | set(config.profiles) | {WILDCARD}
    for profile in config.profiles.values():
        for item in (*profile.items, *profile.advisory, *profile.when_changed):
            if item not in known:
                raise ConfigError(f"profile '{profile.name}': unknown step or stage '{item}'")
        _check_when_changed(config, profile)
    if config.settings.default_profile not in config.profiles:
        raise ConfigError(f"settings.default_profile: no profile '{config.settings.default_profile}'")


def _check_no_cycles(config: Config) -> None:
    needs = {s.name: s.needs for s in config.steps}

    def visit(name: str, path: tuple[str, ...]) -> None:
        if name in path:
            raise ConfigError("steps need each other in a loop: " + " -> ".join((*path, name)))
        for need in needs[name]:
            visit(need, (*path, name))

    for name in needs:
        visit(name, ())


# ---- typed readers ---------------------------------------------------------------------------


def _read(path: Path) -> dict[str, Any]:
    try:
        with path.open("rb") as handle:
            return tomllib.load(handle)
    except FileNotFoundError as exc:
        raise ConfigError(f"no configuration file at {path}") from exc
    except tomllib.TOMLDecodeError as exc:
        raise ConfigError(f"{path} is not valid TOML: {exc}") from exc


def _check_keys(table: Table, allowed: set[str] | frozenset[str], where: str) -> None:
    unknown = sorted(set(table) - set(allowed))
    if unknown:
        raise ConfigError(f"{where}: unknown key '{unknown[0]}' (known: {', '.join(sorted(allowed))})")


def _table(table: Table, key: str, where: str) -> Table:
    value = table.get(key, {})
    if not isinstance(value, Mapping):
        raise ConfigError(f"{where}: '{key}' must be a table")
    return value


def _tables(table: Table, key: str) -> list[Any]:
    value = table.get(key, [])
    if not isinstance(value, list):
        raise ConfigError(f"'{key}' must be an array of tables ([[{key}]])")
    return value


def _string(table: Table, key: str, where: str, default: str | None = None) -> str:
    value = table.get(key, default)
    if value is None:
        raise ConfigError(f"{where}: '{key}' is required")
    if not isinstance(value, str) or (default is None and not value):
        raise ConfigError(f"{where}: '{key}' must be a non-empty string")
    return value


def _boolean(table: Table, key: str, where: str, default: bool) -> bool:
    value = table.get(key, default)
    if not isinstance(value, bool):
        raise ConfigError(f"{where}: '{key}' must be true or false")
    return value


def _positive_int(table: Table, key: str, where: str, default: int) -> int:
    value = _integer(table, key, where, default)
    if value < 1 and key in table:
        raise ConfigError(f"{where}: '{key}' must be at least 1")
    return value


def _count(table: Table, key: str, where: str, default: int) -> int:
    value = _integer(table, key, where, default)
    if value < 0:
        raise ConfigError(f"{where}: '{key}' cannot be negative")
    return value


def _integer(table: Table, key: str, where: str, default: int) -> int:
    value = table.get(key, default)
    if isinstance(value, bool) or not isinstance(value, int):
        raise ConfigError(f"{where}: '{key}' must be a whole number")
    return value


def _seconds(table: Table, key: str, where: str) -> float | None:
    value = table.get(key)
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value <= 0:
        raise ConfigError(f"{where}: '{key}' must be a number of seconds above 0")
    return float(value)


def _strings(table: Table, key: str, where: str, *, required: bool = False) -> tuple[str, ...]:
    if key not in table:
        if required:
            raise ConfigError(f"{where}: '{key}' is required")
        return ()
    return _as_strings(table[key], f"{where}: '{key}'")


def _as_strings(value: Any, where: str) -> tuple[str, ...]:
    if not isinstance(value, list) or not all(isinstance(v, str) and v for v in value):
        raise ConfigError(f"{where} must be a list of non-empty strings")
    return tuple(value)


def _integers(table: Table, key: str, where: str) -> tuple[int, ...]:
    value = table.get(key, [])
    if not isinstance(value, list) or any(isinstance(v, bool) or not isinstance(v, int) for v in value):
        raise ConfigError(f"{where}: '{key}' must be a list of whole numbers")
    return tuple(value)


def _string_map(table: Table, key: str, where: str) -> dict[str, str]:
    value = _table(table, key, where)
    if not all(isinstance(v, str) for v in value.values()):
        raise ConfigError(f"{where}: every value in '{key}' must be a string")
    return dict(value)


def _commands(table: Table, key: str, where: str, *, required: bool = False) -> tuple[Command, ...]:
    """A command is a list of strings; a key may hold one command or a list of them."""
    value = table.get(key)
    if value is None:
        if required:
            raise ConfigError(f"{where}: '{key}' is required")
        return ()
    if isinstance(value, list) and value and all(isinstance(v, str) for v in value):
        value = [value]
    if not isinstance(value, list) or not value:
        raise ConfigError(f"{where}: '{key}' must be a command or a list of commands")
    return tuple(_as_strings(cmd, f"{where}: '{key}'") for cmd in value)
