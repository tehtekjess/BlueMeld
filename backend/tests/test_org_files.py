"""A stored file's name in a copy of the organization's data (`incident/org_files.py`, `safe_part`): each
part stays inside its folder and unzips on ext4, APFS and NTFS, whatever the name it arrived with."""

from __future__ import annotations

import pytest

from bluemeld.incident.org_files import NAME_PART_MAX_BYTES, UNNAMED, safe_part

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    ("name", "part"),
    [
        ("proxy log 2026-09-20.csv", "proxy_log_2026-09-20.csv"),
        ("../../etc/passwd", "_.._etc_passwd"),
        ("..\\..\\boot.ini", "_.._boot.ini"),
        ("a\x00b.txt", "a_b.txt"),
        ("/absolute/path", "_absolute_path"),
        (".hidden", "hidden"),
        ("trailing dots...", "trailing_dots"),
        ("ends in a space ", "ends_in_a_space_"),
        ("Bericht über Ärger.pdf", "Bericht_über_Ärger.pdf"),
    ],
    ids=[
        "spaces",
        "traversal",
        "backslash-traversal",
        "nul",
        "absolute",
        "leading-dot",
        "trailing-dots",
        "trailing-space",
        "accents",
    ],
)
def test_a_name_part_keeps_letters_digits_and_safe_marks_only(name, part):
    assert safe_part(name) == part


@pytest.mark.parametrize(
    ("name", "part"),
    [(None, UNNAMED), ("", UNNAMED), ("...", UNNAMED), ("/", "_")],
    ids=["none", "empty", "only-dots", "only-a-slash"],
)
def test_a_name_with_nothing_left_is_named_file(name, part):
    assert safe_part(name) == part


@pytest.mark.parametrize(
    ("name", "part"),
    [
        ("con", "_con"),
        ("NUL.txt", "_NUL.txt"),
        ("com1", "_com1"),
        ("lpt9.log", "_lpt9.log"),
        ("console.txt", "console.txt"),
    ],
    ids=["con", "nul-with-an-extension", "com1", "lpt9", "a-longer-name"],
)
def test_a_windows_device_name_is_led_by_an_underscore(name, part):
    assert safe_part(name) == part


@pytest.mark.parametrize(
    ("name", "kept"),
    [
        ("a" * NAME_PART_MAX_BYTES, "a" * NAME_PART_MAX_BYTES),
        ("a" * (NAME_PART_MAX_BYTES + 1), "a" * NAME_PART_MAX_BYTES),
        ("報" * 50, "報" * 50),
        ("報" * 51, "報" * 50),
        ("a" + "報" * 50, "a" + "報" * 49),
    ],
    ids=["at-the-limit", "one-byte-over", "cjk-at-the-limit", "cjk-one-character-over", "cut-between-characters"],
)
def test_a_name_part_is_cut_to_its_bytes_between_characters(name, kept):
    part = safe_part(name)

    assert part == kept
    assert len(part.encode()) <= NAME_PART_MAX_BYTES
