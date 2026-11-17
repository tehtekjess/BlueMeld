"""Run steps: stage by stage, up to `jobs` at a time within a stage, each with its own log.

Processes are started through a `CommandRunner`, so tests can run the pipeline without
starting real programs (see tests/test_runner.py).
"""

from __future__ import annotations

import os
import shlex
import signal
import subprocess
import sys
import threading
import time
from collections.abc import Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from itertools import groupby
from pathlib import Path
from typing import Protocol, TextIO

from .model import ConfigError, Status, Step, StepResult
from .tools import MissingToolError, expand, expand_env

IS_WINDOWS = sys.platform.startswith("win")


@dataclass(frozen=True)
class Invocation:
    """One command to run, and where its output goes."""

    argv: Sequence[str]
    cwd: Path
    env: Mapping[str, str]
    timeout: float
    log: TextIO
    echo: bool = False


class CommandRunner(Protocol):
    """Runs one command to completion."""

    def __call__(self, invocation: Invocation) -> int:
        """Return the exit code; raise TimeoutError if the command overran its timeout."""


class Listener(Protocol):
    """Hears about each step as it starts and ends (the console report is one)."""

    def started(self, step: Step) -> None:
        """`step` is about to run."""

    def finished(self, result: StepResult) -> None:
        """A step has ended (or was skipped)."""


@dataclass(frozen=True)
class RunOptions:  # pylint: disable=too-many-instance-attributes  # a parameter object
    """How to run the selected steps."""

    root: Path
    log_dir: Path
    tools: Mapping[str, str | None]
    jobs: int = 1
    fail_fast: bool = False
    fix: bool = False
    verbose: bool = False
    dry_run: bool = False
    default_timeout: float = 1800.0
    plain_output: bool = True
    env: Mapping[str, str] = field(default_factory=dict)


def run_pipeline(
    steps: Sequence[Step],
    options: RunOptions,
    *,
    listener: Listener,
    runner: CommandRunner | None = None,
) -> list[StepResult]:
    """Run `steps` (already in stage order) and return one result per step, in the same order."""
    run = runner or run_process
    done: dict[str, StepResult] = {}
    stopped = False
    for _, group in groupby(steps, key=lambda s: s.stage):
        stage = list(group)
        if stopped:
            for step in stage:
                done[step.name] = _report(listener, _skip(step, "skipped after an earlier failure"))
            continue
        for result in _run_stage(stage, options, done=done, listener=listener, run=run):
            done[result.step.name] = result
        stopped = options.fail_fast and any(done[s.name].status.is_failure for s in stage)
    return [done[s.name] for s in steps]


def _run_stage(
    stage: list[Step],
    options: RunOptions,
    *,
    done: Mapping[str, StepResult],
    listener: Listener,
    run: CommandRunner,
) -> list[StepResult]:
    if options.jobs <= 1:
        results: list[StepResult] = []
        for step in stage:
            if options.fail_fast and any(r.status.is_failure for r in results):
                results.append(_report(listener, _skip(step, "skipped after an earlier failure")))
            else:
                results.append(run_step(step, options, done=done, listener=listener, runner=run))
        return results
    with ThreadPoolExecutor(max_workers=options.jobs) as pool:
        futures = [pool.submit(run_step, step, options, done=done, listener=listener, runner=run) for step in stage]
        return [f.result() for f in futures]


def run_step(
    step: Step,
    options: RunOptions,
    *,
    done: Mapping[str, StepResult],
    listener: Listener,
    runner: CommandRunner,
) -> StepResult:
    """Run one step's commands in order, stopping at the first failure, then its cleanup."""
    blocked = [n for n in step.needs if n in done and not _passed(done[n], options)]
    if blocked:
        return _report(listener, _skip(step, f"needs {', '.join(blocked)}, which did not pass"))
    try:
        prepared = _prepare(step, options)
    except (MissingToolError, ConfigError) as exc:
        return _report(listener, StepResult(step, Status.ERROR, message=str(exc)))
    if options.dry_run:
        shown = "; ".join(shlex.join(argv) for argv in prepared.commands)
        return _report(listener, _skip(step, f"dry run: {shown}"))
    listener.started(step)
    return _report(listener, _execute(step, prepared, options, runner))


@dataclass(frozen=True)
class _Prepared:
    """A step's commands and environment with every placeholder filled."""

    commands: list[list[str]]
    cleanup: list[list[str]]
    env: dict[str, str]


def _prepare(step: Step, options: RunOptions) -> _Prepared:
    chosen = step.fix_commands if options.fix and step.fix_commands else step.commands
    return _Prepared(
        commands=[expand(c, options.tools, options.root) for c in chosen],
        cleanup=[expand(c, options.tools, options.root) for c in step.cleanup_commands],
        env=_environment(step, options),
    )


def _environment(step: Step, options: RunOptions) -> dict[str, str]:
    env = dict(os.environ)
    if options.plain_output:
        env.pop("FORCE_COLOR", None)
        env["NO_COLOR"] = "1"
    env.update(expand_env(options.env, options.tools, options.root))
    env.update(expand_env(step.env, options.tools, options.root))
    return env


def _execute(step: Step, prepared: _Prepared, options: RunOptions, runner: CommandRunner) -> StepResult:
    options.log_dir.mkdir(parents=True, exist_ok=True)
    log_path = options.log_dir / f"{step.name}.log"
    started = time.monotonic()
    with log_path.open("w", encoding="utf-8") as log:
        context = _Context(
            step=step,
            cwd=options.root / step.cwd,
            env=prepared.env,
            deadline=started + (step.timeout or options.default_timeout),
            log=log,
            echo=options.verbose,
            runner=runner,
        )
        outcome = context.run_all(prepared.commands)
        context.run_cleanup(prepared.cleanup)
    advisory_failure = outcome.status is Status.FAILED and not step.required
    status = Status.WARNED if advisory_failure else outcome.status
    elapsed = time.monotonic() - started
    return StepResult(step, status, elapsed, outcome.code, log_path, outcome.message)


@dataclass(frozen=True)
class _Outcome:
    status: Status
    code: int | None = None
    message: str = ""


@dataclass(frozen=True)
class _Context:
    """Everything one step's commands share."""

    step: Step
    cwd: Path
    env: Mapping[str, str]
    deadline: float
    log: TextIO
    echo: bool
    runner: CommandRunner

    def run_all(self, commands: list[list[str]]) -> _Outcome:
        """Run the commands in order and report the first failure. Stop there, unless the
        step keeps going (then every command runs, so its log shows every problem)."""
        first_failure: _Outcome | None = None
        for argv in commands:
            outcome = self._run_one(argv)
            if outcome.status is not Status.PASSED and first_failure is None:
                first_failure = outcome
                if not self.step.keep_going:
                    break
        return first_failure or _Outcome(Status.PASSED, 0)

    def run_cleanup(self, commands: list[list[str]]) -> None:
        """Run every cleanup command whatever happened; their failures are only logged."""
        for argv in commands:
            self._run_one(argv, timeout=CLEANUP_TIMEOUT)

    def _run_one(self, argv: list[str], timeout: float | None = None) -> _Outcome:
        self.log.write(f"$ {shlex.join(argv)}\n")
        self.log.flush()
        remaining = timeout or max(self.deadline - time.monotonic(), 0.0)
        invocation = Invocation(argv, self.cwd, self.env, remaining, self.log, self.echo)
        try:
            code = self.runner(invocation)
        except TimeoutError:
            self.log.write("\n[check] timed out\n")
            return _Outcome(Status.TIMED_OUT, None, "timed out")
        except OSError as exc:
            self.log.write(f"\n[check] could not start: {exc}\n")
            return _Outcome(Status.ERROR, None, f"could not start {argv[0]}: {exc.strerror or exc}")
        self.log.write(f"\n[check] exit code {code}\n")
        if code in self.step.ok_codes:
            return _Outcome(Status.PASSED, code)
        return _Outcome(Status.FAILED, code, f"exit code {code} from {Path(argv[0]).name}")


def _passed(result: StepResult, options: RunOptions) -> bool:
    """Whether a needed step lets its dependents run (in a dry run, nothing ran or failed)."""
    return result.status is Status.PASSED or (options.dry_run and result.status is Status.SKIPPED)


def _skip(step: Step, message: str) -> StepResult:
    return StepResult(step, Status.SKIPPED, message=message)


def _report(listener: Listener, result: StepResult) -> StepResult:
    listener.finished(result)
    return result


# ---- the default CommandRunner: real processes ----------------------------------------------

CLEANUP_TIMEOUT = 300.0
_live: set[subprocess.Popen[bytes]] = set()
_live_lock = threading.Lock()


def run_process(invocation: Invocation) -> int:
    """Run a real process, copying its output to the log (and the console when echoing).

    Raises:
        TimeoutError: the process overran its timeout; it and its children were killed.
    """
    process = subprocess.Popen(  # pylint: disable=consider-using-with  # closed by _wait
        list(invocation.argv),
        cwd=invocation.cwd,
        env=dict(invocation.env),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        start_new_session=not IS_WINDOWS,
    )
    with _live_lock:
        _live.add(process)
    try:
        return _wait(process, invocation)
    finally:
        with _live_lock:
            _live.discard(process)


def _wait(process: subprocess.Popen[bytes], invocation: Invocation) -> int:
    expired = threading.Event()

    def on_timeout() -> None:
        expired.set()
        kill_tree(process)

    timer = threading.Timer(invocation.timeout, on_timeout)
    timer.start()
    try:
        with process:
            for raw in process.stdout or ():
                line = _decode_line(raw)
                invocation.log.write(line)
                if invocation.echo:
                    sys.stdout.write(line)
            code = process.wait()
    finally:
        timer.cancel()
    if expired.is_set():
        raise TimeoutError(f"{invocation.argv[0]} ran longer than {invocation.timeout:.0f} s")
    return code


def _decode_line(raw: bytes) -> str:
    """One line of output as text with a single newline. Windows programs often end lines with
    CR CR LF, which a text-mode pipe would split into a line and an empty line."""
    return raw.decode("utf-8", errors="replace").rstrip("\r\n") + "\n"


def kill_tree(process: subprocess.Popen[bytes]) -> None:
    """Stop a process and everything it started (npm, for example, starts node)."""
    if process.poll() is not None:
        return
    if IS_WINDOWS:
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(process.pid)], capture_output=True, check=False)
    else:
        os.kill(-process.pid, signal.SIGTERM)  # the whole group: run_process starts a session


def terminate_all() -> None:
    """Kill every process still running (used when the user presses Ctrl+C)."""
    with _live_lock:
        running = list(_live)
    for process in running:
        kill_tree(process)
