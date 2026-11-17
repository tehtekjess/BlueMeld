"""Shared helpers for the check pipeline's tests: configs written to a temporary folder, a fake
process runner, and a listener that records what it hears."""

from __future__ import annotations

import textwrap
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path

import pytest

from pipeline.config import load_config
from pipeline.model import Config, Step, StepResult
from pipeline.runner import Invocation, RunOptions

MINIMAL = """
[settings]
stages = ["lint", "test"]

[profiles]
full = ["*"]

[[step]]
name = "lint-a"
stage = "lint"
cmd = ["{tool}", "lint"]

[[step]]
name = "test-a"
stage = "test"
cmd = ["{tool}", "test"]
"""


@pytest.fixture
def write_config(tmp_path: Path) -> Callable[[str], Path]:
    """Write a check.toml into a fresh folder and return its path."""

    def write(text: str) -> Path:
        path = tmp_path / "check.toml"
        path.write_text(textwrap.dedent(text), encoding="utf-8")
        return path

    return write


@pytest.fixture
def config(write_config: Callable[[str], Path]) -> Config:
    """The minimal valid configuration: two stages, one step each."""
    return load_config(write_config(MINIMAL))


@dataclass
class FakeRunner:
    """Stands in for real processes: returns a scripted exit code for each command's first
    argument after the tool, and records every invocation."""

    codes: Mapping[str, int] = field(default_factory=dict)
    timeouts: frozenset[str] = frozenset()
    missing: frozenset[str] = frozenset()
    calls: list[Invocation] = field(default_factory=list)

    def __call__(self, invocation: Invocation) -> int:
        self.calls.append(invocation)
        word = invocation.argv[1] if len(invocation.argv) > 1 else invocation.argv[0]
        invocation.log.write(f"ran {word}\n")
        if word in self.timeouts:
            raise TimeoutError(word)
        if word in self.missing:
            raise FileNotFoundError(2, "No such file", word)
        return self.codes.get(word, 0)

    def words(self) -> list[str]:
        """The second argument of every command run, in order."""
        return [call.argv[1] for call in self.calls]


@dataclass
class RecordingListener:
    """Records which steps started and how each ended."""

    started_steps: list[str] = field(default_factory=list)
    results: list[StepResult] = field(default_factory=list)

    def started(self, step: Step) -> None:
        self.started_steps.append(step.name)

    def finished(self, result: StepResult) -> None:
        self.results.append(result)


@pytest.fixture
def options(tmp_path: Path) -> RunOptions:
    """Run options with a fake {tool} and logs in the temporary folder."""
    return RunOptions(root=tmp_path, log_dir=tmp_path / "logs", tools={"tool": "tool"})
