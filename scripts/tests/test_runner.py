"""Running steps, with a fake process runner: outcomes, ordering, fail-fast, needs and logs."""

from __future__ import annotations

from dataclasses import replace

import pytest
from conftest import FakeRunner, RecordingListener

from pipeline.model import Config, Status, Step
from pipeline.runner import RunOptions, run_pipeline

pytestmark = pytest.mark.unit


def run(steps: list[Step], options: RunOptions, runner: FakeRunner) -> dict[str, Status]:
    listener = RecordingListener()
    results = run_pipeline(steps, options, listener=listener, runner=runner)
    assert [r.step.name for r in results] == [s.name for s in steps]
    return {r.step.name: r.status for r in results}


def test_every_step_passes(config: Config, options: RunOptions) -> None:
    runner = FakeRunner()
    assert run(list(config.steps), options, runner) == {
        "lint-a": Status.PASSED,
        "test-a": Status.PASSED,
    }
    assert runner.words() == ["lint", "test"]


def test_a_failing_step_does_not_stop_later_stages_by_default(config: Config, options: RunOptions) -> None:
    statuses = run(list(config.steps), options, FakeRunner(codes={"lint": 1}))
    assert statuses == {"lint-a": Status.FAILED, "test-a": Status.PASSED}


def test_fail_fast_skips_later_stages(config: Config, options: RunOptions) -> None:
    runner = FakeRunner(codes={"lint": 1})
    statuses = run(list(config.steps), replace(options, fail_fast=True), runner)
    assert statuses == {"lint-a": Status.FAILED, "test-a": Status.SKIPPED}
    assert runner.words() == ["lint"]


def test_an_advisory_failure_is_a_warning(config: Config, options: RunOptions) -> None:
    lint = replace(config.steps[0], required=False)
    assert run([lint], options, FakeRunner(codes={"lint": 1})) == {"lint-a": Status.WARNED}


@pytest.mark.parametrize(("code", "expected"), [(0, Status.PASSED), (5, Status.PASSED), (6, Status.FAILED)])
def test_ok_codes_bound_what_passes(config: Config, options: RunOptions, code: int, expected: Status) -> None:
    lint = replace(config.steps[0], ok_codes=frozenset({0, 5}))
    assert run([lint], options, FakeRunner(codes={"lint": code})) == {"lint-a": expected}


def test_a_timeout_is_reported(config: Config, options: RunOptions) -> None:
    statuses = run([config.steps[0]], options, FakeRunner(timeouts=frozenset({"lint"})))
    assert statuses == {"lint-a": Status.TIMED_OUT}


def test_a_program_that_cannot_start_is_an_error(config: Config, options: RunOptions) -> None:
    statuses = run([config.steps[0]], options, FakeRunner(missing=frozenset({"lint"})))
    assert statuses == {"lint-a": Status.ERROR}


def test_a_missing_tool_is_an_error_without_running_anything(config: Config, options: RunOptions) -> None:
    runner = FakeRunner()
    statuses = run([config.steps[0]], replace(options, tools={"tool": None}), runner)
    assert statuses == {"lint-a": Status.ERROR}
    assert not runner.calls


def test_commands_stop_at_the_first_failure_and_cleanup_always_runs(config: Config, options: RunOptions) -> None:
    step = replace(
        config.steps[0],
        commands=(("{tool}", "first"), ("{tool}", "second")),
        cleanup_commands=(("{tool}", "tidy"),),
    )
    runner = FakeRunner(codes={"first": 1})
    assert run([step], options, runner) == {"lint-a": Status.FAILED}
    assert runner.words() == ["first", "tidy"]


def test_fix_runs_the_fix_commands_instead(config: Config, options: RunOptions) -> None:
    step = replace(config.steps[0], fix_commands=(("{tool}", "autofix"),))
    runner = FakeRunner()
    run([step], replace(options, fix=True), runner)
    assert runner.words() == ["autofix"]


def test_a_step_is_skipped_when_a_step_it_needs_failed(config: Config, options: RunOptions) -> None:
    test = replace(config.steps[1], needs=("lint-a",))
    statuses = run([config.steps[0], test], options, FakeRunner(codes={"lint": 1}))
    assert statuses == {"lint-a": Status.FAILED, "test-a": Status.SKIPPED}


def test_dry_run_runs_nothing(config: Config, options: RunOptions) -> None:
    runner = FakeRunner()
    statuses = run(list(config.steps), replace(options, dry_run=True), runner)
    assert set(statuses.values()) == {Status.SKIPPED}
    assert not runner.calls


def test_parallel_jobs_keep_the_result_order(config: Config, options: RunOptions) -> None:
    lint_b = replace(config.steps[0], name="lint-b", commands=(("{tool}", "other"),))
    statuses = run([config.steps[0], lint_b], replace(options, jobs=4), FakeRunner())
    assert list(statuses) == ["lint-a", "lint-b"]


def test_each_step_writes_its_log(config: Config, options: RunOptions) -> None:
    run([config.steps[0]], options, FakeRunner(codes={"lint": 3}))
    log = (options.log_dir / "lint-a.log").read_text(encoding="utf-8")
    assert "$ tool lint" in log
    assert "ran lint" in log
    assert "exit code 3" in log


def test_step_environment_reaches_the_command(config: Config, options: RunOptions) -> None:
    step = replace(config.steps[0], env={"MODE": "strict-{tool}"})
    runner = FakeRunner()
    run([step], options, runner)
    assert runner.calls[0].env["MODE"] == "strict-tool"


def test_global_environment_reaches_every_step_and_a_step_value_wins(config: Config, options: RunOptions) -> None:
    step = replace(config.steps[0], env={"SHARED": "step"})
    runner = FakeRunner()
    run([step], replace(options, env={"SHARED": "global", "ONLY_GLOBAL": "yes"}), runner)
    assert runner.calls[0].env["SHARED"] == "step"
    assert runner.calls[0].env["ONLY_GLOBAL"] == "yes"


@pytest.mark.parametrize(("plain", "expected"), [(True, "1"), (False, None)])
def test_plain_output_asks_tools_not_to_colour(
    config: Config,
    options: RunOptions,
    plain: bool,
    expected: str | None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("NO_COLOR", raising=False)  # the pipeline running these tests sets it
    runner = FakeRunner()
    run([config.steps[0]], replace(options, plain_output=plain), runner)
    assert runner.calls[0].env.get("NO_COLOR") == expected


def test_keep_going_runs_every_command_and_reports_the_first_failure(config: Config, options: RunOptions) -> None:
    step = replace(
        config.steps[0],
        commands=(("{tool}", "first"), ("{tool}", "second"), ("{tool}", "third")),
        keep_going=True,
    )
    runner = FakeRunner(codes={"first": 2, "second": 3})
    listener = RecordingListener()
    [result] = run_pipeline([step], options, listener=listener, runner=runner)
    assert runner.words() == ["first", "second", "third"]
    assert result.status is Status.FAILED
    assert result.exit_code == 2


def test_dry_run_shows_the_commands_of_steps_with_needs(config: Config, options: RunOptions) -> None:
    test = replace(config.steps[1], needs=("lint-a",))
    listener = RecordingListener()
    run_pipeline(
        [config.steps[0], test],
        replace(options, dry_run=True),
        listener=listener,
        runner=FakeRunner(),
    )
    assert listener.results[1].message.startswith("dry run: tool test")
