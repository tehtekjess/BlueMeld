"""A board's observables name the other boards that confirm each value (SPEC 9, "Observables tab"):
the boards the caller may read, open ones first and then the most recently active, at most
`OTHER_BOARDS_LIMIT` of them. `other_investigations` counts the same boards, all of them."""

from __future__ import annotations

from typing import Any

import pytest

from bluemeld.observables.views import OTHER_BOARDS_LIMIT

from conftest import UserClient
from small_org import SmallOrg

VALUE = "203.0.113.9"


@pytest.fixture
def org(app, db) -> SmallOrg:
    """A small organization whose team lead opens the boards."""
    return SmallOrg(app, db)


def _board(org: SmallOrg, title: str) -> str:
    """A new board of the team with VALUE tagged on it; returns its id."""
    inv = org.lead.ok("post", f"/v1/workspaces/{org.ws_id}/investigations", json={"title": title})
    inv_id = str(inv["investigation"]["id"])
    org.lead.ok("post", f"/v1/investigations/{inv_id}/observables", json={"type": "ip", "value": VALUE})
    return inv_id


def _row(c: UserClient, inv_id: str) -> Any:
    """VALUE's row on board `inv_id`, as `c` reads it (JSON)."""
    return next(o for o in c.ok("get", f"/v1/investigations/{inv_id}/observables") if o["value"] == VALUE)


def _ids(row: Any) -> list[str]:
    return [b["id"] for b in row["other_boards"]]


def test_a_value_names_the_other_boards_it_counts(org):
    here = _board(org, "Odd outbound traffic")
    beacon = _board(org, "Beacon to 203.0.113.9")

    row = _row(org.lead, here)

    assert row["other_investigations"] == 1
    assert row["other_boards"] == [{"id": beacon, "number": 2, "title": "Beacon to 203.0.113.9", "status": "open"}]


def test_open_boards_come_first_then_the_most_recently_active(org):
    here, first, second, closed = (_board(org, t) for t in ("Here", "First", "Second", "Closed"))
    org.lead.ok("post", f"/v1/investigations/{first}/cards", json={"body": "Still beaconing", "kind": "note"})
    org.lead.ok("post", f"/v1/investigations/{closed}/cards", json={"body": "A test host", "kind": "note"})
    org.lead.ok("post", f"/v1/investigations/{closed}/close", json={"reason": "False positive"})

    row = _row(org.lead, here)

    assert _ids(row) == [first, second, closed]
    assert [b["status"] for b in row["other_boards"]] == ["open", "open", "closed"]


def test_a_board_the_caller_cannot_read_is_left_out_of_the_list_and_the_count(org):
    here, asked, _unasked = (_board(org, t) for t in ("Here", "Asked Gold", "Not asked"))
    for inv_id in (here, asked):  # Gold reads a board only while it has a question for them
        org.lead.ok("post", f"/v1/investigations/{inv_id}/assistance-requests", json={"question": "Which query?"})

    row = _row(org.mgmt, here)

    assert (_ids(row), row["other_investigations"]) == ([asked], 1)


@pytest.mark.parametrize(
    "count",
    [0, 1, OTHER_BOARDS_LIMIT, OTHER_BOARDS_LIMIT + 1],
    ids=["none", "one", "at-the-cap", "one-over-the-cap"],
)
def test_the_list_stops_at_the_cap_and_the_count_does_not(org, count):
    here = _board(org, "Here")
    others = [_board(org, f"Proxy hits {n}") for n in range(count)]

    row = _row(org.lead, here)

    assert row["other_investigations"] == count
    assert _ids(row) == others[::-1][:OTHER_BOARDS_LIMIT]  # the most recent ones
