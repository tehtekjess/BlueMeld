"""Every list the API returns is in one order, however many rows tie on the columns it sorts by: its
query's ORDER BY ends in a key that is unique among the rows listed (usually the id).

Wave 2 of the bug hunt found lists ordered by a time or a name alone; rows that tied came back in
whatever order the database chose (on PostgreSQL that order changes once a row is updated), and
where a list has a limit, the tie decided which rows it left out. The test reads the SQL each list
runs (`helpers.count_queries`), because SQLite happens to return ties in insertion order and a
check of the rows alone would pass without the key."""

from __future__ import annotations

from collections.abc import Sequence

import pytest

from helpers import count_queries, new_board

# (who reads it, the list's URL with {ws} for Blue team 1, the table it lists, the order's last key)
LISTS: list[tuple[str, str, str, str]] = [
    ("lee", "/v1/investigations/{inv}/action-requests", "action_requests", "action_requests.id"),
    ("ivy", "/v1/intel/action-requests?status=all", "action_requests", "action_requests.id"),
    ("mara", "/v1/management/action-requests?status=all", "action_requests", "action_requests.id"),
    ("gus", "/v1/gold/tasks?status=all", "action_requests", "action_requests.id"),
    ("lee", "/v1/investigations/{inv}/assistance-requests", "assistance_requests", "assistance_requests.id"),
    ("gus", "/v1/gold/assistance?status=all", "assistance_requests", "assistance_requests.id"),
    ("lee", "/v1/workspaces/{ws}/bulletins", "bulletins", "bulletins.id"),
    ("ivy", "/v1/intel/bulletins", "bulletins", "bulletins.id"),
    ("mara", "/v1/management/bulletins", "bulletins", "bulletins.id"),
    ("mara", "/v1/management/versions?state=all", "versions", "versions.id"),
    ("ivy", "/v1/versions", "versions", "versions.id"),
    ("ivy", "/v1/intel/queue", "ttp_reports", "ttp_reports.id"),
    ("ivy", "/v1/intel/ttp-reports", "ttp_reports", "ttp_reports.id"),
    ("ivy", "/v1/intel/investigations", "investigations", "investigations.id"),
    ("mara", "/v1/management/acknowledgements", "acknowledgements", "acknowledgements.id"),
    ("lee", "/v1/ttp-reports/{ttp}/gaps", "review_gaps", "review_gaps.id"),
    ("lee", "/v1/action-types", "action_types", "action_types.key"),
    ("admin", "/v1/admin/users", "users", "users.id"),
    ("admin", "/v1/admin/api-clients", "api_clients", "api_clients.id"),
    ("admin", "/v1/admin/webhooks", "webhooks", "webhooks.id"),
    ("admin", "/v1/admin/workspaces", "workspaces", "workspaces.slug"),
    ("admin", "/v1/admin/action-types", "action_types", "action_types.key"),
    ("ivy", "/v1/threat-actors", "threat_actors", "threat_actors.id"),
]


def _last_order_key(statements: Sequence[str], table: str) -> str:
    """The last key of the ORDER BY of the first statement that lists `table`."""
    stmt = next(s for s in statements if f"FROM {table}" in s and "ORDER BY" in s)
    order = stmt.rsplit("ORDER BY", 1)[1].split(" LIMIT ")[0]
    return order.split(",")[-1].split()[0].replace('"', "")  # SQLite quotes reserved words ("key")


@pytest.mark.parametrize(("who", "url", "table", "key"), LISTS, ids=[u.split("?")[0] for _, u, _, _ in LISTS])
def test_a_list_ends_its_order_with_a_unique_key(demo, client_for, who, url, table, key):
    """Regression: these lists sorted by a time or a name only, so tied rows came in no fixed order."""
    lee = client_for("lee")
    b = new_board(lee, demo["ws"]["blue-1"].id)
    lee.ok("post", f"/v1/ttp-reports/{b['ttp']['id']}/check")
    path = url.format(ws=demo["ws"]["blue-1"].id, inv=b["id"], ttp=b["ttp"]["id"])

    with count_queries() as q:
        client_for(who).ok("get", path)

    assert _last_order_key(q.statements, table) == key
