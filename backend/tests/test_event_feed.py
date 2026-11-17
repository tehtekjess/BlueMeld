"""The `/events` feed (SPEC 4.19): the organization's outbox, oldest first, paged by cursor, for
admins and for service accounts with `feed:read` or `reports:read`."""

from __future__ import annotations

import pytest
from sqlalchemy.orm import Session

from bluemeld.integrations.outbox import emit

from helpers import outbox
from small_org import SmallOrg

DEFAULT_PAGE = 200
MAX_PAGE = 1000


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _emit(db: Session, org: SmallOrg, count: int, workspace_id: str | None = None) -> None:
    """Write `count` investigation.created events to the outbox (organization-wide when no workspace)."""
    for n in range(count):
        emit(db, org.org_id, "investigation.created", {"n": n}, workspace_id=workspace_id)
    db.commit()


def test_the_feed_pages_at_two_hundred_by_default(db, org):
    _emit(db, org, DEFAULT_PAGE + 1, org.ws_id)

    page = org.admin.ok("get", "/v1/events?since=0")

    assert len(page["events"]) == DEFAULT_PAGE


def test_the_feed_pages_at_most_a_thousand(db, org):
    _emit(db, org, MAX_PAGE + 1, org.ws_id)

    page = org.admin.ok("get", "/v1/events", params={"since": 0, "limit": MAX_PAGE * 5})

    assert len(page["events"]) == MAX_PAGE


def test_a_reports_read_client_reads_the_feed_oldest_first(db, org):
    _emit(db, org, 3, org.ws_id)
    headers = org.bearer(org.api_client(["reports:read"]))

    events = org.anon.get("/v1/events?since=0", headers=headers).json()["events"]

    cursors = [e["cursor"] for e in events]
    assert cursors == sorted(cursors) and len(cursors) == len(outbox(db))
    assert set(events[0]) == {"cursor", "type", "urgent", "created_at", "payload"}


def test_the_feed_with_nothing_new_returns_the_cursor_it_was_given(db, org):
    _emit(db, org, 1, org.ws_id)
    last = outbox(db)[-1].id

    page = org.admin.ok("get", f"/v1/events?since={last}")

    assert page == {"events": [], "next": last}


def test_a_workspace_limited_client_sees_its_workspaces_and_organization_wide_events(db, org):
    other = org.workspace("Second team")
    _emit(db, org, 1, org.ws_id)
    _emit(db, org, 1, other)
    _emit(db, org, 1)
    headers = org.bearer(org.api_client(["feed:read"], workspace_ids=[other]))

    events = org.anon.get("/v1/events?since=0", headers=headers).json()["events"]

    expected = [o.id for o in outbox(db) if o.workspace_id in (other, None)]
    assert [e["cursor"] for e in events] == expected
