"""The documents that name the current release stay in step with the version: the tag the README and the
operator's guide check out, the image docker-compose.yml runs, the version SECURITY.md supports, and the
newest release in CHANGELOG.md (below any `## Unreleased`). A version bump that misses one of them fails
here, naming the file."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Final

import pytest

from bluemeld import __version__

pytestmark = pytest.mark.unit

ROOT: Final = Path(__file__).resolve().parents[2]
# `git checkout v0.3.0`, or `git clone --branch v0.3.0 …`
CHECKOUT: Final = re.compile(r"(?:git checkout|--branch) v(\d+\.\d+\.\d+)")
# `image: ghcr.io/tehtekjess/bluemeld:${BLUEMELD_VERSION:-0.3.0}`
COMPOSE_IMAGE: Final = re.compile(
    r"^\s*image: ghcr\.io/[^/\s]+/bluemeld:\$\{BLUEMELD_VERSION:-([^}]+)\}$", re.MULTILINE
)
SUPPORTED: Final = re.compile(r"newest release only, now \*\*(\d+\.\d+)\*\*")
# `## 0.3.0 — 2026-12-12`
CHANGELOG_ENTRY: Final = re.compile(r"^## (\S+) — \d{4}-\d{2}-\d{2}$", re.MULTILINE)


def _text(name: str) -> str:
    return (ROOT / name).read_text(encoding="utf-8")


@pytest.mark.parametrize("doc", ["README.md", "docs/user-guide.md"])
def test_the_guides_check_out_the_current_release(doc: str):
    tags = CHECKOUT.findall(_text(doc))
    assert tags, f"{doc} no longer says which release to check out"
    assert set(tags) == {__version__}, f"{doc} checks out {sorted(set(tags))}, not {__version__}"


def test_compose_runs_the_current_release():
    versions = COMPOSE_IMAGE.findall(_text("docker-compose.yml"))
    assert versions == [__version__], f"docker-compose.yml's app runs the image {versions}, not {__version__}"


def test_security_supports_the_current_minor_version():
    major, minor, _patch = __version__.split(".")
    supported = SUPPORTED.findall(_text("SECURITY.md"))
    assert supported == [f"{major}.{minor}"], f"SECURITY.md supports {supported}, not {major}.{minor}"


def test_the_changelog_starts_with_the_current_version():
    entries = CHANGELOG_ENTRY.findall(_text("CHANGELOG.md"))
    assert entries, "CHANGELOG.md has no entry headed `## <version> — <date>`"
    assert entries[0] == __version__, f"CHANGELOG.md's newest release is {entries[0]}, not {__version__}"
