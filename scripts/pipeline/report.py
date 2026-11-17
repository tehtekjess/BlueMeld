"""Tell people what happened: live progress, a summary table, and JSON and JUnit reports."""

from __future__ import annotations

import json
import threading
import xml.etree.ElementTree as ET
from collections import Counter, deque
from collections.abc import Sequence
from datetime import datetime, timezone
from pathlib import Path
from typing import TextIO

from .model import EXIT_FAILED, EXIT_OK, Config, Status, Step, StepResult

LABELS = {
    Status.PASSED: "PASS",
    Status.FAILED: "FAIL",
    Status.WARNED: "WARN",
    Status.SKIPPED: "SKIP",
    Status.TIMED_OUT: "TIME",
    Status.ERROR: "ERR ",
}
SECONDS_PER_MINUTE = 60
NAME_WIDTH = 22
STAGE_WIDTH = 11


class ConsoleListener:
    """Prints one line per finished step, and the end of the log of any step that failed."""

    def __init__(self, out: TextIO, *, tail_lines: int, root: Path) -> None:
        self._out = out
        self._tail_lines = tail_lines
        self._root = root
        self._lock = threading.Lock()

    def started(self, step: Step) -> None:
        """Say which step is starting."""
        self._write(f"  ...  {step.stage:<{STAGE_WIDTH}} {step.name}\n")

    def finished(self, result: StepResult) -> None:
        """Say how the step ended; for a failure, show the end of its log."""
        line = (
            f"  {LABELS[result.status]} {result.step.stage:<{STAGE_WIDTH}} "
            f"{result.step.name:<{NAME_WIDTH}} {format_duration(result.duration):>8}"
        )
        if result.message:
            line += f"  {result.message}"
        text = line + "\n"
        if result.status in (Status.FAILED, Status.WARNED, Status.TIMED_OUT) and result.log_path:
            text += self._failure_details(result.log_path)
        self._write(text)

    def _failure_details(self, log_path: Path) -> str:
        shown = tail(log_path, self._tail_lines)
        body = "".join(f"       | {line}\n" for line in shown)
        return f"{body}       full log: {_relative(log_path, self._root)}\n"

    def _write(self, text: str) -> None:
        with self._lock:
            self._out.write(text)
            self._out.flush()


def summary_text(results: Sequence[StepResult], elapsed: float) -> str:
    """A table of every step and one line of totals."""
    lines = ["", "Summary"]
    lines += [
        f"  {LABELS[r.status]} {r.step.name:<{NAME_WIDTH}} {format_duration(r.duration):>8}"
        f"{'' if r.step.required else '  (advisory)'}"
        for r in results
    ]
    counts = Counter(r.status for r in results)
    totals = ", ".join(f"{counts[s]} {s.value}" for s in Status if counts[s])
    verdict = "FAILED" if exit_code(results) else "PASSED"
    lines += ["", f"{verdict}: {totals} in {format_duration(elapsed)}"]
    return "\n".join(lines) + "\n"


def exit_code(results: Sequence[StepResult]) -> int:
    """EXIT_FAILED if any step failed (advisory steps only warn), else EXIT_OK."""
    return EXIT_FAILED if any(r.status.is_failure for r in results) else EXIT_OK


def describe(config: Config) -> str:
    """What `--list` prints: the profiles, then every stage with its steps."""
    default = config.settings.default_profile
    lines = ["Profiles:"]
    for profile in config.profiles.values():
        mark = " (default)" if profile.name == default else ""
        detail = profile.description or ", ".join(profile.items)
        lines.append(f"  {profile.name + mark:<20} {detail}")
    lines.append("")
    lines.append("Stages and steps:")
    for stage in config.settings.stages:
        lines.append(f"  {stage}")
        lines += [f"    {_step_line(s)}" for s in config.steps if s.stage == stage]
    return "\n".join(lines) + "\n"


def _step_line(step: Step) -> str:
    flags = [
        flag
        for flag, on in (
            ("fix", bool(step.fix_commands)),
            ("advisory", not step.required),
            ("off", not step.enabled),
        )
        if on
    ]
    if step.needs:
        flags.append("needs " + ", ".join(step.needs))
    suffix = f"  [{'; '.join(flags)}]" if flags else ""
    return f"{step.name:<{NAME_WIDTH}} {step.description}{suffix}"


def write_json(results: Sequence[StepResult], path: Path, *, profile: str, root: Path) -> None:
    """Write a machine-readable report of the run."""
    path.parent.mkdir(parents=True, exist_ok=True)
    report = {
        "finished_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "profile": profile,
        "passed": exit_code(results) == EXIT_OK,
        "steps": [
            {
                "name": r.step.name,
                "stage": r.step.stage,
                "status": r.status.value,
                "required": r.step.required,
                "seconds": round(r.duration, 2),
                "exit_code": r.exit_code,
                "message": r.message,
                "log": _relative(r.log_path, root) if r.log_path else None,
            }
            for r in results
        ],
    }
    path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


def write_junit(results: Sequence[StepResult], path: Path, *, tail_lines: int) -> None:
    """Write a JUnit XML report (one test case per step) for CI dashboards."""
    path.parent.mkdir(parents=True, exist_ok=True)
    suites = ET.Element("testsuites", name="check")
    for stage in dict.fromkeys(r.step.stage for r in results):
        cases = [r for r in results if r.step.stage == stage]
        suite = ET.SubElement(suites, "testsuite", name=stage, tests=str(len(cases)))
        for result in cases:
            _junit_case(suite, result, tail_lines)
    ET.ElementTree(suites).write(path, encoding="utf-8", xml_declaration=True)


def _junit_case(suite: ET.Element, result: StepResult, tail_lines: int) -> None:
    attributes = {
        "name": result.step.name,
        "classname": result.step.stage,
        "time": f"{result.duration:.2f}",
    }
    case = ET.SubElement(suite, "testcase", attributes)
    if result.status is Status.SKIPPED:
        ET.SubElement(case, "skipped", message=result.message)
    elif result.status.is_failure or result.status is Status.WARNED:
        kind = "error" if result.status is Status.ERROR else "failure"
        element = ET.SubElement(case, kind, message=result.message or result.status.value)
        if result.log_path:
            element.text = "\n".join(tail(result.log_path, tail_lines))


def tail(path: Path, lines: int) -> list[str]:
    """The last `lines` lines of a text file, without their line endings (none if the file is
    missing or `lines` is 0)."""
    if lines <= 0 or not path.is_file():
        return []
    with path.open(encoding="utf-8", errors="replace") as handle:
        return [line.rstrip("\r\n") for line in deque(handle, maxlen=lines)]


def format_duration(seconds: float) -> str:
    """12.3s, or 4m 05s from a minute up."""
    if seconds < SECONDS_PER_MINUTE:
        return f"{seconds:.1f}s"
    minutes, rest = divmod(int(round(seconds)), SECONDS_PER_MINUTE)
    return f"{minutes}m {rest:02d}s"


def _relative(path: Path, root: Path) -> str:
    try:
        return path.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        return str(path)
