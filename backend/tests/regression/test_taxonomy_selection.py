"""Reading a selection the way the tag menu does: defects in `clean_selection` that stay fixed.

The same cases run in vitest against `cleanSelection` in frontend/src/shared/observables/classify.ts."""

from __future__ import annotations

import pytest

from bluemeld.observables import taxonomy as tx


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ('"evil[.]com",', "evil.com"),
        ("'WKS-FIN-07';", "WKS-FIN-07"),
        ('"evil.com" ,', "evil.com"),
        ('"evil.com,"', "evil.com"),
        ("`whoami`;,", "whoami"),
    ],
)
def test_clean_selection_strips_a_field_with_its_separator(text: str, expected: str) -> None:
    """Regression for KD-48: a field selected with its comma (`"evil.com",`) kept its closing quote."""
    assert tx.clean_selection(text) == expected
