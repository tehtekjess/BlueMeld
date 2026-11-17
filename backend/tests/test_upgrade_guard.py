"""The upgrade path's guard against lost rows (upgrade.py, `lost_rows`): a table may gain rows while an
older release's database is migrated, never lose them, unless a migration knowingly empties it."""

from __future__ import annotations

import pytest

from upgrade import lost_rows

pytestmark = pytest.mark.unit


def test_a_table_that_lost_rows_is_named_with_both_counts():
    assert lost_rows({"reviews": 14, "cards": 3}, {"reviews": 0, "cards": 3}, knowingly_emptied={}) == {
        "reviews": (14, 0)
    }


def test_a_table_that_gained_rows_or_kept_them_is_fine():
    before, after = {"cards": 3, "events": 2}, {"cards": 5, "events": 2, "seeded_defaults": 9}

    assert lost_rows(before, after, knowingly_emptied={}) == {}


def test_a_dropped_table_lost_all_its_rows():
    assert lost_rows({"old_table": 2}, {}, knowingly_emptied={}) == {"old_table": (2, 0)}


def test_a_table_a_migration_knowingly_empties_is_allowed():
    emptied = {"scratch": "emptied by a migration"}

    assert lost_rows({"scratch": 4}, {"scratch": 0}, knowingly_emptied=emptied) == {}
