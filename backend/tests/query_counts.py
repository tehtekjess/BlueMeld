"""Counting the SQL statements a page's lists run as they grow (`test_query_counts_lists.py` and
`test_query_counts_portals.py`).

A list without N+1 queries runs as many statements for many rows as for a few. `assert_same_queries`
adds one row of every kind a page shows, reads the page's lists, adds `MORE` of each, and reads them
again: each list must run the same statements, and return more than it did (else the count proves
nothing). One row of each kind comes first because a list may run a query per kind of row it holds
(the people named, say), which is fine; it must not run one per row.
"""

from __future__ import annotations

import json
import re
from collections import Counter
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any, Final

import pytest

from conftest import UserClient, run_jobs
from helpers import count_queries

# How many more rows of each kind a test adds after the first.
MORE: Final = 6
# How much of a grown statement a failure shows.
STATEMENT_PREVIEW_CHARS: Final = 160
# An `IN (...)` list of bound parameters (`?` on SQLite, `%(name)s` on PostgreSQL): its length
# follows the rows, so two statements that differ only there are the same query.
IN_LIST: Final = re.compile(r"\((?:\?|%\(\w+\)s)(?:, (?:\?|%\(\w+\)s))*\)")

Read = Callable[[], Any]


def get(c: UserClient, url: str, **params: Any) -> Read:
    """A read of a list: GET `url` as `c`, with `params`, returning the JSON."""
    return lambda: c.ok("get", url, params=params or None)


@dataclass(frozen=True)
class Sample:
    """One read of a list: the statements it ran, and how much JSON it returned."""

    statements: list[str]
    size: int


def _sample(read: Read) -> Sample:
    read()  # once first, to fill the caches
    with count_queries() as q:
        body = read()
    return Sample(q.statements, len(json.dumps(body)))


def _shape(statement: str) -> str:
    return IN_LIST.sub("(…)", " ".join(statement.split()))


def _grown(before: Sample, after: Sample) -> str:
    """What a list ran more of with more rows: each grown statement, how many more times, and its start."""
    more = Counter(_shape(s) for s in after.statements) - Counter(_shape(s) for s in before.statements)
    shown = "; ".join(f"{n}× {s[:STATEMENT_PREVIEW_CHARS]}" for s, n in more.most_common())
    return f"{len(before.statements)} statements, then {len(after.statements)} with {MORE} more rows: {shown}"


def assert_same_queries(reads: Mapping[str, Read], add: Callable[[int], object]) -> None:
    """Fail, naming each list and the statements it ran more of, unless every list in `reads` runs
    as many statements after `add` adds MORE rows of each kind as after it added the first, and
    returns more. `add(n)` adds one row of every kind; it is called for n = 0, then 1 to MORE."""
    wrong = _per_row_queries(reads, add)
    if wrong:
        pytest.fail("\n".join(f"{name}: {why}" for name, why in wrong.items()), pytrace=False)


def _per_row_queries(reads: Mapping[str, Read], add: Callable[[int], object]) -> dict[str, str]:
    add(0)
    run_jobs()
    before = {name: _sample(read) for name, read in reads.items()}
    for n in range(1, MORE + 1):
        add(n)
    run_jobs()
    after = {name: _sample(read) for name, read in reads.items()}
    wrong: dict[str, str] = {}
    for name, was in before.items():
        now = after[name]
        if len(now.statements) != len(was.statements):
            wrong[name] = _grown(was, now)
        elif now.size <= was.size:
            wrong[name] = f"returned no more after {MORE} more rows ({was.size} then {now.size} bytes of JSON)"
    return wrong
