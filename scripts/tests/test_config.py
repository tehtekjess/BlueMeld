"""Loading check.toml: valid files load, and every kind of mistake is reported clearly."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

import pytest
from conftest import MINIMAL

from pipeline.config import load_config
from pipeline.model import ConfigError, Status

pytestmark = pytest.mark.unit

Write = Callable[[str], Path]


def test_minimal_file_loads_with_defaults(write_config: Write) -> None:
    config = load_config(write_config(MINIMAL))

    assert config.settings.stages == ("lint", "test")
    assert config.settings.jobs == 1
    assert config.settings.default_profile == "full"
    assert [s.name for s in config.steps] == ["lint-a", "test-a"]
    step = config.steps[0]
    assert step.commands == (("{tool}", "lint"),)
    assert step.ok_codes == frozenset({0})
    assert step.required and step.enabled
    assert config.root == write_config(MINIMAL).parent.resolve()


def test_a_step_may_list_several_commands_and_options(write_config: Write) -> None:
    text = MINIMAL.replace(
        'cmd = ["{tool}", "lint"]',
        'cmd = [["{tool}", "a"], ["{tool}", "b"]]\nfix = ["{tool}", "fix"]\nok_codes = [0, 5]\n'
        'required = false\ntimeout = 2.5\nenv = { X = "1" }\npaths = ["src/**"]',
    )
    step = load_config(write_config(text)).steps[0]

    assert step.commands == (("{tool}", "a"), ("{tool}", "b"))
    assert step.fix_commands == (("{tool}", "fix"),)
    assert step.ok_codes == frozenset({0, 5})
    assert not step.required
    assert step.timeout == 2.5
    assert step.env == {"X": "1"}
    assert step.paths == ("src/**",)


def test_profile_tables_carry_overrides(write_config: Write) -> None:
    fast = '{ steps = ["lint"], jobs = 3, fail_fast = true, advisory = ["lint-a"] }'
    text = MINIMAL.replace('full = ["*"]', f'full = ["*"]\nfast = {fast}')
    profile = load_config(write_config(text)).profiles["fast"]

    assert profile.items == ("lint",)
    assert profile.jobs == 3
    assert profile.fail_fast is True
    assert profile.advisory == ("lint-a",)


def test_missing_file_is_a_config_error(tmp_path: Path) -> None:
    with pytest.raises(ConfigError, match="no configuration file"):
        load_config(tmp_path / "absent.toml")


def test_invalid_toml_is_a_config_error(write_config: Write) -> None:
    with pytest.raises(ConfigError, match="not valid TOML"):
        load_config(write_config("[settings\nstages = "))


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (('stage = "lint"', 'stage = "deploy"'), "unknown stage 'deploy'"),
        (('name = "test-a"', 'name = "lint-a"'), "defined twice"),
        (('full = ["*"]', 'full = ["nothing"]'), "unknown step or stage 'nothing'"),
        (('stages = ["lint", "test"]', "stages = []"), "at least one stage"),
        (('cmd = ["{tool}", "lint"]', "cmd = []"), "command or a list of commands"),
        (('cmd = ["{tool}", "lint"]', 'cmd = ["{tool}", 3]'), "list of non-empty strings"),
        (
            ('cmd = ["{tool}", "lint"]', 'cmd = ["{tool}", "lint"]\nrequired = "yes"'),
            "true or false",
        ),
        (('cmd = ["{tool}", "lint"]', 'cmd = ["{tool}", "lint"]\ntimeout = 0'), "above 0"),
        (
            ('cmd = ["{tool}", "lint"]', 'cmd = ["{tool}", "lint"]\ncomand = "x"'),
            "unknown key 'comand'",
        ),
        (
            ('cmd = ["{tool}", "lint"]', 'cmd = ["{tool}", "lint"]\nneeds = ["ghost"]'),
            "needs unknown step",
        ),
        (("[settings]", "[settings]\njobs = 0"), "at least 1"),
        (("[settings]", "[settings]\ntail_lines = -1"), "cannot be negative"),
        (("[settings]", '[settings]\ndefault_profile = "nope"'), "no profile 'nope'"),
        (('name = "lint-a"', 'name = "lint"'), "both a step and a stage"),
    ],
)
def test_mistakes_are_reported(write_config: Write, change: tuple[str, str], message: str) -> None:
    with pytest.raises(ConfigError, match=message):
        load_config(write_config(MINIMAL.replace(*change, 1)))


def test_steps_needing_each_other_in_a_loop_are_rejected(write_config: Write) -> None:
    text = MINIMAL.replace('cmd = ["{tool}", "lint"]', 'cmd = ["{tool}", "lint"]\nneeds = ["test-a"]')
    text = text.replace('cmd = ["{tool}", "test"]', 'cmd = ["{tool}", "test"]\nneeds = ["lint-a"]')
    with pytest.raises(ConfigError, match="loop"):
        load_config(write_config(text))


@pytest.mark.parametrize("jobs", [1, 64])
def test_jobs_boundaries_are_accepted(write_config: Write, jobs: int) -> None:
    config = load_config(write_config(MINIMAL.replace("[settings]", f"[settings]\njobs = {jobs}")))
    assert config.settings.jobs == jobs


def test_a_boolean_is_not_accepted_as_a_number(write_config: Write) -> None:
    with pytest.raises(ConfigError, match="whole number"):
        load_config(write_config(MINIMAL.replace("[settings]", "[settings]\njobs = true")))


def test_status_failure_set() -> None:
    assert {s for s in Status if s.is_failure} == {Status.FAILED, Status.TIMED_OUT, Status.ERROR}


WHEN_CHANGED = MINIMAL + """
[profiles.merge]
steps = ["lint"]
when_changed = ["test-b"]
changed_since = "dev"

[[step]]
name = "test-b"
stage = "test"
cmd = ["{tool}", "test"]
enabled = false
paths = ["api/**"]
"""


def test_a_profile_can_add_steps_when_the_branch_changed_their_files(write_config: Write) -> None:
    profile = load_config(write_config(WHEN_CHANGED)).profiles["merge"]
    assert (profile.when_changed, profile.changed_since) == (("test-b",), "dev")


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (('when_changed = ["test-b"]', 'when_changed = ["ghost"]'), "unknown step or stage 'ghost'"),
        (('changed_since = "dev"\n', ""), "when_changed needs changed_since"),
        (('paths = ["api/**"]\n', ""), "has no paths, so it would always run"),
    ],
)
def test_when_changed_mistakes_are_reported(write_config: Write, change: tuple[str, str], message: str) -> None:
    with pytest.raises(ConfigError, match=message):
        load_config(write_config(WHEN_CHANGED.replace(*change, 1)))
