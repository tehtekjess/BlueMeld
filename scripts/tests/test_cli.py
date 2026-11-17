"""The command line end to end, running real (tiny) Python processes."""

from __future__ import annotations

import json
import sys
from collections.abc import Callable
from pathlib import Path
from typing import NamedTuple

import pytest

from pipeline.cli import main
from pipeline.model import EXIT_FAILED, EXIT_OK, EXIT_USAGE

pytestmark = pytest.mark.functional

PIPELINE = """
[settings]
stages = ["check", "test"]
report = "out/report.json"
log_dir = "out/logs"

[settings.tools]
python = [{python}]

[profiles]
full = ["*"]
quick = ["check"]

[[step]]
name = "passes"
stage = "check"
cmd = ["{{python}}", "-c", "print('all good')"]

[[step]]
name = "fails"
stage = "test"
cmd = ["{{python}}", "-c", "import sys; print('broken'); sys.exit(3)"]
fix = ["{{python}}", "-c", "print('fixed')"]
"""


@pytest.fixture
def pipeline(write_config: Callable[[str], Path]) -> Path:
    return write_config(PIPELINE.format(python=json.dumps(sys.executable)))


def test_a_failing_step_fails_the_run_and_writes_the_reports(
    pipeline: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    code = main(["--config", str(pipeline), "--junit", str(pipeline.parent / "junit.xml")])

    out = capsys.readouterr().out
    assert code == EXIT_FAILED
    assert "PASS check" in out and "FAIL test" in out
    assert "| broken" in out
    report = json.loads((pipeline.parent / "out" / "report.json").read_text(encoding="utf-8"))
    assert [s["status"] for s in report["steps"]] == ["passed", "failed"]
    assert (pipeline.parent / "junit.xml").is_file()


def test_a_profile_target_runs_only_its_steps(pipeline: Path) -> None:
    assert main(["--config", str(pipeline), "quick"]) == EXIT_OK


def test_advisory_turns_a_failure_into_a_warning(pipeline: Path) -> None:
    assert main(["--config", str(pipeline), "--advisory", "fails"]) == EXIT_OK


def test_fix_runs_the_fix_command(pipeline: Path) -> None:
    assert main(["--config", str(pipeline), "--fix"]) == EXIT_OK


def test_skip_leaves_a_step_out(pipeline: Path) -> None:
    assert main(["--config", str(pipeline), "--skip", "fails"]) == EXIT_OK


def test_list_prints_and_runs_nothing(pipeline: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["--config", str(pipeline), "--list"]) == EXIT_OK
    assert "Stages and steps:" in capsys.readouterr().out
    assert not (pipeline.parent / "out").exists()


def test_an_unknown_step_is_a_usage_error(pipeline: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["--config", str(pipeline), "--only", "passs"]) == EXIT_USAGE
    assert "did you mean passes" in capsys.readouterr().err


def test_a_broken_config_is_a_usage_error(tmp_path: Path) -> None:
    assert main(["--config", str(tmp_path / "missing.toml")]) == EXIT_USAGE


def test_an_empty_selection_runs_nothing_and_passes(pipeline: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["--config", str(pipeline), "--skip", "check,test"]) == EXIT_OK
    assert "nothing to run" in capsys.readouterr().out


MERGE = PIPELINE + """
[profiles.merge]
steps = ["check"]
when_changed = ["web-only"]
changed_since = "dev"

[[step]]
name = "web-only"
stage = "test"
cmd = ["{{python}}", "-c", "print('web checked')"]
enabled = false
paths = ["web/*"]
"""


class BranchCase(NamedTuple):
    """What the branch changed, the line the run prints, and whether `web-only` ran."""

    changed: tuple[str, ...]
    line: str
    ran: bool


@pytest.mark.parametrize("named", [("-p", "merge"), ("merge",)], ids=["with -p", "as the only target"])
@pytest.mark.parametrize(
    "case",
    [
        BranchCase(("web/app.ts",), "runs for these changes: web-only", True),
        BranchCase(("api/views.py",), "not needed: web-only", False),
    ],
    ids=["web changed", "web unchanged"],
)
def test_a_profile_runs_its_when_changed_steps_only_for_the_branchs_changes(
    write_config: Callable[[str], Path],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    named: tuple[str, ...],
    case: BranchCase,
) -> None:
    """Regression: `check.py merge`, as DEV.md writes it, ran the profile's steps as targets and
    left out the `when_changed` steps the branch needed."""
    config = write_config(MERGE.format(python=json.dumps(sys.executable)))
    monkeypatch.setattr("pipeline.cli.changed_files", lambda _root, _base: case.changed)

    assert main(["--config", str(config), *named]) == EXIT_OK

    assert case.line in capsys.readouterr().out
    assert (config.parent / "out" / "logs" / "web-only.log").exists() == case.ran
