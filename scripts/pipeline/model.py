"""The pipeline's data: steps, profiles, settings and results.

These are plain, immutable values. Loading them is config.py's job, choosing them is
selection.py's, and running them is runner.py's.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path

Command = tuple[str, ...]

EXIT_OK = 0
EXIT_FAILED = 1
EXIT_USAGE = 2
EXIT_INTERRUPTED = 130


class ConfigError(Exception):
    """The configuration file is missing, unreadable or invalid."""


class SelectionError(Exception):
    """A requested profile, stage or step does not exist, or the selection cannot be made."""


class Status(StrEnum):
    """How a step ended."""

    PASSED = "passed"
    FAILED = "failed"
    WARNED = "warned"  # failed, but the step is advisory
    SKIPPED = "skipped"
    TIMED_OUT = "timed out"
    ERROR = "error"  # could not run: a tool is missing or a command is malformed

    @property
    def is_failure(self) -> bool:
        """Whether this status fails the run (advisory failures are WARNED, not failures)."""
        return self in {Status.FAILED, Status.TIMED_OUT, Status.ERROR}


@dataclass(frozen=True)
class Step:  # pylint: disable=too-many-instance-attributes  # one field per check.toml key
    """One check: a named list of commands run in one folder."""

    name: str
    stage: str
    commands: tuple[Command, ...]
    fix_commands: tuple[Command, ...] = ()
    cleanup_commands: tuple[Command, ...] = ()
    description: str = ""
    cwd: str = "."
    paths: tuple[str, ...] = ()
    needs: tuple[str, ...] = ()
    env: Mapping[str, str] = field(default_factory=dict)
    timeout: float | None = None
    required: bool = True
    enabled: bool = True
    keep_going: bool = False  # run every command even after one fails
    ok_codes: frozenset[int] = frozenset({0})


@dataclass(frozen=True)
class Profile:
    """A named selection of steps, with optional overrides of how they run."""

    name: str
    items: tuple[str, ...]
    description: str = ""
    jobs: int | None = None
    fail_fast: bool | None = None
    advisory: tuple[str, ...] = ()
    # Steps that join this profile only when the branch changed files their `paths` cover, compared
    # with the merge base of `changed_since` (a git ref, such as "dev").
    when_changed: tuple[str, ...] = ()
    changed_since: str | None = None


@dataclass(frozen=True)
class Settings:  # pylint: disable=too-many-instance-attributes  # one field per setting
    """Run-wide settings; every value can be overridden on the command line."""

    stages: tuple[str, ...]
    default_profile: str = "full"
    log_dir: str = ".check/logs"
    report: str = ".check/report.json"
    jobs: int = 1
    fail_fast: bool = False
    tail_lines: int = 40
    default_timeout: float = 1800.0
    plain_output: bool = True  # ask tools for uncoloured output, so logs read cleanly
    env: Mapping[str, str] = field(default_factory=dict)  # for every step; a step's env wins
    tools: Mapping[str, tuple[str, ...]] = field(default_factory=dict)


@dataclass(frozen=True)
class Config:
    """Everything check.toml declares, with `root` the folder it lives in."""

    root: Path
    settings: Settings
    profiles: Mapping[str, Profile]
    steps: tuple[Step, ...]

    def step_named(self, name: str) -> Step | None:
        """The step called `name`, or None."""
        return next((s for s in self.steps if s.name == name), None)


@dataclass(frozen=True)
class StepResult:
    """How one step ended, and where its output is."""

    step: Step
    status: Status
    duration: float = 0.0
    exit_code: int | None = None
    log_path: Path | None = None
    message: str = ""
