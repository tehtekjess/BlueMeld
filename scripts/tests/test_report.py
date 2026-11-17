"""Reports: the console, the summary, JSON, JUnit and the helpers behind them."""

from __future__ import annotations

import io
import json
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

from pipeline.model import EXIT_FAILED, EXIT_OK, Config, Status, StepResult
from pipeline.report import (
    ConsoleListener,
    describe,
    exit_code,
    format_duration,
    summary_text,
    tail,
    write_json,
    write_junit,
)

pytestmark = pytest.mark.unit


def results(config: Config, *statuses: Status) -> list[StepResult]:
    return [StepResult(step, status, 1.5) for step, status in zip(config.steps, statuses)]


@pytest.mark.parametrize(
    ("statuses", "expected"),
    [
        ((Status.PASSED, Status.PASSED), EXIT_OK),
        ((Status.PASSED, Status.WARNED), EXIT_OK),
        ((Status.SKIPPED, Status.SKIPPED), EXIT_OK),
        ((Status.PASSED, Status.FAILED), EXIT_FAILED),
        ((Status.TIMED_OUT, Status.PASSED), EXIT_FAILED),
        ((Status.ERROR, Status.PASSED), EXIT_FAILED),
    ],
)
def test_exit_code(config: Config, statuses: tuple[Status, ...], expected: int) -> None:
    assert exit_code(results(config, *statuses)) == expected


def test_summary_counts_and_verdict(config: Config) -> None:
    text = summary_text(results(config, Status.PASSED, Status.FAILED), 75)
    assert "PASS lint-a" in text
    assert "FAIL test-a" in text
    assert "FAILED: 1 passed, 1 failed in 1m 15s" in text


@pytest.mark.parametrize(("seconds", "shown"), [(0, "0.0s"), (59.94, "59.9s"), (60, "1m 00s"), (125.4, "2m 05s")])
def test_format_duration_boundaries(seconds: float, shown: str) -> None:
    assert format_duration(seconds) == shown


def test_tail_returns_the_last_lines(tmp_path: Path) -> None:
    log = tmp_path / "x.log"
    log.write_text("".join(f"line {i}\n" for i in range(10)), encoding="utf-8")
    assert tail(log, 2) == ["line 8", "line 9"]


@pytest.mark.parametrize("lines", [0, -1])
def test_tail_of_zero_lines_is_empty(tmp_path: Path, lines: int) -> None:
    log = tmp_path / "x.log"
    log.write_text("a\n", encoding="utf-8")
    assert not tail(log, lines)


def test_tail_of_a_missing_file_is_empty(tmp_path: Path) -> None:
    assert not tail(tmp_path / "absent.log", 5)


def test_console_shows_the_log_of_a_failed_step(config: Config, tmp_path: Path) -> None:
    log = tmp_path / "lint-a.log"
    log.write_text("error: bad thing\n", encoding="utf-8")
    out = io.StringIO()
    listener = ConsoleListener(out, tail_lines=5, root=tmp_path)
    listener.finished(StepResult(config.steps[0], Status.FAILED, 2.0, 1, log, "exit code 1"))
    assert "FAIL" in out.getvalue()
    assert "| error: bad thing" in out.getvalue()
    assert "full log: lint-a.log" in out.getvalue()


def test_json_report(config: Config, tmp_path: Path) -> None:
    path = tmp_path / "out" / "report.json"
    write_json(results(config, Status.PASSED, Status.WARNED), path, profile="full", root=tmp_path)
    report = json.loads(path.read_text(encoding="utf-8"))
    assert report["passed"] is True
    assert [s["status"] for s in report["steps"]] == ["passed", "warned"]


def test_junit_report_marks_failures_and_skips(config: Config, tmp_path: Path) -> None:
    path = tmp_path / "junit.xml"
    write_junit(results(config, Status.FAILED, Status.SKIPPED), path, tail_lines=5)
    root = ET.parse(path).getroot()
    assert root.find("./testsuite[@name='lint']/testcase/failure") is not None
    assert root.find("./testsuite[@name='test']/testcase/skipped") is not None


def test_describe_lists_profiles_stages_and_steps(config: Config) -> None:
    text = describe(config)
    assert "full (default)" in text
    assert "  lint\n    lint-a" in text
