"""Choosing steps: profiles, stages, steps, skips, needs and changed files."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from pipeline.config import load_config
from pipeline.model import Config, SelectionError
from pipeline.selection import Selection, select_steps, touches

pytestmark = pytest.mark.unit

PIPELINE = """
[settings]
stages = ["format", "lint", "build", "e2e"]

[profiles]
full = ["*"]
static = ["format", "lint"]
outer = ["static", "build-app"]

[[step]]
name = "fmt"
stage = "format"
cmd = ["x"]
paths = ["web/*.ts"]

[[step]]
name = "lint-py"
stage = "lint"
cmd = ["x"]
paths = ["api/*.py"]

[[step]]
name = "lint-web"
stage = "lint"
cmd = ["x"]
paths = ["web/*.ts"]

[[step]]
name = "build-app"
stage = "build"
cmd = ["x"]

[[step]]
name = "browser"
stage = "e2e"
cmd = ["x"]
needs = ["build-app"]
paths = ["web/*.ts"]

[[step]]
name = "slow-extra"
stage = "e2e"
cmd = ["x"]
enabled = false
"""


@pytest.fixture
def pipeline(write_config: Callable[[str], Path]) -> Config:
    return load_config(write_config(PIPELINE))


def names(config: Config, profile: str = "full", **kwargs: Any) -> list[str]:
    return [s.name for s in select_steps(config, Selection(profile=profile, **kwargs))]


def test_the_wildcard_takes_every_enabled_step_in_stage_order(pipeline: Config) -> None:
    assert names(pipeline) == ["fmt", "lint-py", "lint-web", "build-app", "browser"]


def test_a_profile_can_include_another_profile(pipeline: Config) -> None:
    assert names(pipeline, profile="outer") == ["fmt", "lint-py", "lint-web", "build-app"]


def test_targets_override_the_profile(pipeline: Config) -> None:
    assert names(pipeline, targets=("lint",)) == ["lint-py", "lint-web"]


def test_only_overrides_targets(pipeline: Config) -> None:
    assert names(pipeline, targets=("lint",), only=("fmt",)) == ["fmt"]


def test_a_disabled_step_runs_only_when_named(pipeline: Config) -> None:
    assert "slow-extra" not in names(pipeline, targets=("e2e",))
    assert names(pipeline, only=("slow-extra",)) == ["slow-extra"]


def test_needs_are_added(pipeline: Config) -> None:
    assert names(pipeline, only=("browser",)) == ["build-app", "browser"]


def test_needs_can_be_left_out(pipeline: Config) -> None:
    assert names(pipeline, only=("browser",), with_needs=False) == ["browser"]


def test_skip_wins_over_needs(pipeline: Config) -> None:
    assert names(pipeline, only=("browser",), skip=("build",)) == ["browser"]


def test_changed_files_keep_steps_whose_paths_match(pipeline: Config) -> None:
    chosen = names(pipeline, changed=("web/app.ts",))
    assert chosen == ["fmt", "lint-web", "build-app", "browser"]


def test_no_changed_files_keeps_only_steps_without_paths(pipeline: Config) -> None:
    assert names(pipeline, changed=()) == ["build-app"]


def test_an_unknown_name_suggests_close_matches(pipeline: Config) -> None:
    with pytest.raises(SelectionError, match="did you mean lint-py"):
        names(pipeline, only=("lint-pyy",))


def test_touches_without_paths_is_always_true(pipeline: Config) -> None:
    build = pipeline.step_named("build-app")
    assert build is not None and touches(build, [])


MERGE = (
    PIPELINE.replace(
        'outer = ["static", "build-app"]\n',
        'outer = ["static", "build-app"]\n\n'
        '[profiles.merge]\nsteps = ["static"]\nwhen_changed = ["browser", "slow-lint"]\nchanged_since = "dev"\n',
    )
    + """
[[step]]
name = "slow-lint"
stage = "lint"
cmd = ["x"]
enabled = false
paths = ["api/*.py"]
"""
)


@pytest.fixture
def merge(write_config: Callable[[str], Path]) -> Config:
    return load_config(write_config(MERGE))


def test_a_when_changed_step_joins_when_the_branch_changed_its_files(merge: Config) -> None:
    chosen = names(merge, profile="merge", branch_changes=("web/app.ts",))
    assert chosen == ["fmt", "lint-py", "lint-web", "build-app", "browser"]


def test_a_disabled_when_changed_step_joins_too(merge: Config) -> None:
    assert names(merge, profile="merge", branch_changes=("api/views.py",)) == [
        "fmt",
        "lint-py",
        "lint-web",
        "slow-lint",
    ]


def test_no_branch_changes_leave_only_the_profiles_steps(merge: Config) -> None:
    assert names(merge, profile="merge", branch_changes=()) == ["fmt", "lint-py", "lint-web"]


def test_named_targets_leave_the_when_changed_steps_out(merge: Config) -> None:
    assert names(merge, profile="merge", targets=("lint",), branch_changes=("web/app.ts",)) == ["lint-py", "lint-web"]
