"""Finding tools and filling placeholders."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

from pipeline.model import ConfigError
from pipeline.tools import MissingToolError, expand, expand_env, resolve_tools

pytestmark = pytest.mark.unit


def test_a_file_relative_to_the_root_wins_over_path(tmp_path: Path) -> None:
    (tmp_path / "venv").mkdir()
    (tmp_path / "venv" / "python").write_text("", encoding="utf-8")

    tools = resolve_tools({"python": ["venv/python", "python"]}, tmp_path)

    assert tools["python"] == str(tmp_path / "venv" / "python")


def test_falls_back_to_a_program_on_path(tmp_path: Path) -> None:
    program = Path(sys.executable).name
    tools = resolve_tools({"python": ["missing/python", program]}, Path(sys.executable).parent)
    assert tools["python"] is not None


def test_a_tool_found_nowhere_is_none(tmp_path: Path) -> None:
    assert resolve_tools({"ghost": ["no-such-program-xyz"]}, tmp_path) == {"ghost": None}


def test_expand_fills_tools_and_root(tmp_path: Path) -> None:
    argv = expand(("{tool}", "--out={root}/x", "plain"), {"tool": "/bin/tool"}, tmp_path)
    assert argv == ["/bin/tool", f"--out={tmp_path}/x", "plain"]


def test_expand_env_fills_placeholders(tmp_path: Path) -> None:
    assert expand_env({"BIN": "{tool}"}, {"tool": "/bin/tool"}, tmp_path) == {"BIN": "/bin/tool"}


def test_an_unknown_placeholder_is_a_config_error(tmp_path: Path) -> None:
    with pytest.raises(ConfigError, match="unknown placeholder"):
        expand(("{nope}",), {}, tmp_path)


def test_a_missing_tool_is_reported_by_name(tmp_path: Path) -> None:
    with pytest.raises(MissingToolError, match="'npx' was not found"):
        expand(("{npx}", "eslint"), {"npx": None}, tmp_path)


def test_braces_that_are_not_placeholders_are_left_alone(tmp_path: Path) -> None:
    assert expand(("{UPPER}", "a{b"), {}, tmp_path) == ["{UPPER}", "a{b"]
