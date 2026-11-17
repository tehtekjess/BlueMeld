"""The repository's own configuration: check.toml loads, and settings repeated in two places
agree with each other."""

from __future__ import annotations

import tomllib
from pathlib import Path

import pytest

from pipeline.config import load_config
from pipeline.selection import Selection, select_steps

pytestmark = pytest.mark.unit

ROOT = Path(__file__).resolve().parents[2]


def _toml(path: Path) -> dict[str, object]:
    with path.open("rb") as handle:
        return tomllib.load(handle)


def _shared_settings(table: dict[str, object]) -> dict[str, object]:
    """The settings both formatter configs must agree on (not, say, known_first_party)."""
    return {k: v for k, v in table.items() if k in {"line-length", "line_length", "target-version", "profile"}}


def test_the_repository_check_toml_is_valid() -> None:
    config = load_config(ROOT / "check.toml")
    for profile in config.profiles:
        assert select_steps(config, Selection(profile=profile)), f"profile {profile} selects nothing"


@pytest.mark.parametrize("section", ["black", "isort"])
def test_formatter_settings_match_the_backend(section: str) -> None:
    backend = _toml(ROOT / "backend" / "pyproject.toml")["tool"]
    scripts = _toml(ROOT / "scripts" / "pyproject.toml")["tool"]
    assert isinstance(backend, dict) and isinstance(scripts, dict)
    assert _shared_settings(scripts[section]) == _shared_settings(backend[section])


def test_python_and_pylint_agree_on_line_length() -> None:
    tool = _toml(ROOT / "backend" / "pyproject.toml")["tool"]
    assert isinstance(tool, dict)
    assert tool["black"]["line-length"] == tool["pylint"]["format"]["max-line-length"]
