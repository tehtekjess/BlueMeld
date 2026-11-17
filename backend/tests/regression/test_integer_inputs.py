"""Whole numbers sent to the API, and the organization's typed settings: values outside what they
may be are refused with 422, never a server error. The API fuzz run (test_api_fuzz.py) led here;
PostgreSQL's integer columns hold up to 2**31 - 1, SQLite's up to 2**63 - 1."""

from __future__ import annotations

import pytest

from tenancy_walk import blue1_ids

# Above what the database's integer columns hold, on PostgreSQL and then on SQLite too.
TOO_LARGE = [2**31, 2**63]


@pytest.mark.parametrize("value", TOO_LARGE)
@pytest.mark.parametrize(
    ("method", "url", "where"),
    [
        ("DELETE", "/v1/links/{value}", "path"),
        ("DELETE", "/v1/observable-relations/{value}", "path"),
        ("GET", "/v1/events?since={value}", "query"),
        ("GET", "/v1/admin/audit?before={value}", "query"),
    ],
    ids=["link", "observable relation", "events since", "audit before"],
)
def test_a_row_number_beyond_any_row_is_refused(demo, client_for, method, url, where, value):
    """Regression: a row number larger than an integer column holds answered 500 (2**63 on SQLite,
    2**31 on PostgreSQL) instead of 422."""
    r = client_for("admin").request(method, url.format(value=value))

    assert r.status_code == 422 and r.json()["detail"][0]["loc"][0] == where


@pytest.mark.parametrize("value", TOO_LARGE)
def test_a_link_to_a_board_number_beyond_any_board_is_refused(demo, db, client_for, value):
    """Regression: `to_number` larger than an integer column holds answered 500."""
    ids = blue1_ids(demo, db, client_for)

    r = client_for("lee").post(
        f"/v1/investigations/{ids['inv_id']}/links", json={"to_number": value, "relation": "related"}
    )

    assert r.status_code == 422


@pytest.mark.parametrize(
    "url",
    ["/v1/admin/audit", "/v1/admin/audit/mine", "/v1/events", "/v1/admin/agent-log"],
    ids=["audit", "own audit", "events", "agent log"],
)
def test_a_page_size_below_one_is_refused(demo, client_for, url):
    """Regression: a negative `limit` answered 500 on PostgreSQL ("LIMIT must not be negative")."""
    r = client_for("admin").get(url, params={"limit": -1})

    assert r.status_code == 422 and r.json()["detail"][0]["loc"] == ["query", "limit"]


@pytest.mark.parametrize("days", [1, 1_000_000])
def test_a_retention_within_its_range_is_saved(demo, client_for, days):
    r = client_for("admin").put("/v1/admin/organization", json={"retention_days": days})

    assert r.status_code == 200 and r.json()["retention_days"] == days


@pytest.mark.parametrize("days", [0, -5, 1_000_001, 2**31, 2**63])
def test_a_retention_outside_its_range_is_refused_and_nothing_changes(demo, client_for, days):
    """Regression: a retention of 2**31 days or more answered 500 (the column overflowed), and 0 or
    less was quietly saved as 1."""
    admin = client_for("admin")
    before = admin.ok("get", "/v1/admin/organization")["retention_days"]

    r = admin.put("/v1/admin/organization", json={"retention_days": days, "name": "Renamed"})

    assert r.status_code == 422 and r.json()["detail"][0]["loc"] == ["body", "retention_days"]
    assert admin.ok("get", "/v1/admin/organization")["retention_days"] == before


@pytest.mark.parametrize("window", [0, 300, 86_400, None])
def test_a_replay_step_window_of_whole_seconds_is_saved(demo, client_for, window):
    r = client_for("admin").put("/v1/admin/organization", json={"settings": {"replay_cluster_window_s": window}})

    assert r.status_code == 200 and r.json()["settings"]["replay_cluster_window_s"] == window


@pytest.mark.parametrize("window", ["300", 2.5, True, [300], -1, 86_401, 2**63])
def test_a_replay_step_window_that_is_not_whole_seconds_in_range_is_refused(demo, client_for, window):
    """Regression: the organization setting `replay_cluster_window_s` was stored whatever it was
    (text, a fraction, a number too large for a time span), and replays had to cope with it."""
    admin = client_for("admin")

    r = admin.put("/v1/admin/organization", json={"settings": {"replay_cluster_window_s": window}})

    assert r.status_code == 422
    assert r.json()["detail"] == "The replay step window must be a whole number of seconds from 0 to 86400"
    assert "replay_cluster_window_s" not in admin.ok("get", "/v1/admin/organization")["settings"]
