"""The packages the tests run on are the ones `constraints.txt` pins, which the Docker image and CI
install. Without it the image got newer packages than any test had run on (SQLAlchemy 2.1, the Claude
SDK 2), so what passed here said nothing about what shipped."""

from __future__ import annotations

import re
from importlib.metadata import distributions
from pathlib import Path

import pytest
from packaging.markers import Marker

pytestmark = pytest.mark.unit

CONSTRAINTS = Path(__file__).parents[1] / "constraints.txt"
# Our own code, installed from the working tree, and the installer that installs the rest.
NOT_PINNED = frozenset({"bluemeld", "pip"})


def _name(name: str) -> str:
    """A package's name as pip compares them (PEP 503): any case, `-`, `_` and `.` alike."""
    return re.sub(r"[-_.]+", "-", name).lower()


def _pins(text: str) -> dict[str, str]:
    """The version each package is pinned to, for the packages whose marker holds here."""
    pins: dict[str, str] = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        requirement, _, marker = line.partition(";")
        name, version = requirement.strip().split("==")
        if not marker or Marker(marker.strip()).evaluate():
            pins[_name(name)] = version.strip()
    return pins


def _installed() -> dict[str, str]:
    return {
        _name(d.metadata["Name"]): d.version for d in distributions() if _name(d.metadata["Name"]) not in NOT_PINNED
    }


def test_reading_the_pins_honours_each_line_and_marker():
    text = "# a comment\n\nFoo_Bar.baz==1.2\nwin-only==3; sys_platform == 'nowhere'\nboth==4 ; python_version >= '3'\n"

    assert _pins(text) == {"foo-bar-baz": "1.2", "both": "4"}


def test_every_installed_package_is_pinned_at_its_version():
    pins, installed = _pins(CONSTRAINTS.read_text(encoding="utf-8")), _installed()

    unpinned = sorted(f"{name}=={version}" for name, version in installed.items() if name not in pins)
    moved = sorted(
        f"{name}: {pins[name]} pinned, {v} installed" for name, v in installed.items() if pins.get(name, v) != v
    )
    assert not unpinned, f"installed and not in constraints.txt: {unpinned}"
    assert not moved, f"installed at another version than constraints.txt pins: {moved}"


def test_every_package_pinned_for_this_platform_is_installed():
    pins, installed = _pins(CONSTRAINTS.read_text(encoding="utf-8")), _installed()

    assert sorted(set(pins) - set(installed)) == [], "pinned in constraints.txt and not installed"
