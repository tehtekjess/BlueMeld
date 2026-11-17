"""Find the programs steps run, and fill placeholders such as {python} into commands."""

from __future__ import annotations

import re
import shutil
from collections.abc import Mapping, Sequence
from pathlib import Path

from .model import Command, ConfigError

PLACEHOLDER = re.compile(r"\{([a-z_]+)\}")
ROOT_PLACEHOLDER = "root"


class MissingToolError(Exception):
    """A step needs a program that is not installed."""


def resolve_tools(candidates: Mapping[str, Sequence[str]], root: Path) -> dict[str, str | None]:
    """Find each tool: the first candidate that is an existing file (relative to `root`) or a
    program on PATH. A tool that is not found maps to None, so only steps that use it fail."""
    return {name: _first_found(options, root) for name, options in candidates.items()}


def _first_found(options: Sequence[str], root: Path) -> str | None:
    for option in options:
        path = root / option
        if path.is_file():
            return str(path)
        found = shutil.which(option)
        if found:
            return found
    return None


def expand(command: Command, tools: Mapping[str, str | None], root: Path) -> list[str]:
    """`command` with every {tool} replaced by its path and {root} by the repository root.

    Raises:
        ConfigError: a placeholder names no tool in check.toml.
        MissingToolError: the tool is in check.toml but was not found on this machine.
    """
    return [_expand_arg(arg, tools, root) for arg in command]


def expand_env(env: Mapping[str, str], tools: Mapping[str, str | None], root: Path) -> dict[str, str]:
    """`env` with placeholders filled, as `expand` does for commands."""
    return {key: _expand_arg(value, tools, root) for key, value in env.items()}


def _expand_arg(arg: str, tools: Mapping[str, str | None], root: Path) -> str:
    def fill(match: re.Match[str]) -> str:
        name = match.group(1)
        if name == ROOT_PLACEHOLDER:
            return str(root)
        if name not in tools:
            raise ConfigError(f"unknown placeholder {{{name}}} (add it to settings.tools)")
        found = tools[name]
        if found is None:
            raise MissingToolError(f"'{name}' was not found on this machine")
        return found

    return PLACEHOLDER.sub(fill, arg)
