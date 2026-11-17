"""Audited reads (SPEC 4.21, DEV.md quirk 20): a person's read of a version, a live board or a
published brief is recorded at most once in `READ_AUDIT_WINDOW`. Every refetch (each live update
refetches the page) used to add a row."""

from __future__ import annotations

from collections.abc import Callable
from datetime import timedelta
from typing import Final

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from bluemeld.core.audit import READ_AUDIT_WINDOW
from bluemeld.core.models import AuditLog

from conftest import UserClient
from helpers import new_board, to_management
from small_org import SmallOrg

READS: Final = 3


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


def _version_read(org: SmallOrg) -> tuple[str, str]:
    board = new_board(org.lead, org.ws_id)
    version = to_management(org.lead, org.intel_lead, board["ttp"]["id"])
    return f"/v1/management/versions/{version['id']}", version["id"]


def _live_read(org: SmallOrg) -> tuple[str, str]:
    board = new_board(org.lead, org.ws_id)
    to_management(org.lead, org.intel_lead, board["ttp"]["id"])
    return f"/v1/management/investigations/{board['id']}", board["id"]


def _brief_read(org: SmallOrg) -> tuple[str, str]:
    actor = org.intel_lead.ok("post", "/v1/threat-actors", json={"name": "GHOST FINCH", "kind": "named"})
    brief = {"brief_text": "Lures invoices.", "brief_tlp": "CLEAR"}
    org.intel_lead.ok("put", f"/v1/intel/threat-actors/{actor['id']}/brief", json=brief)
    version = org.intel_lead.ok(
        "post", f"/v1/intel/threat-actors/{actor['id']}/brief/publish", json={"change_note": "First"}
    )
    return f"/v1/actor-brief-versions/{version['id']}", version["id"]


# (audit action, what to read: the route and the audited target's id)
AUDITED_READS: Final[list[tuple[str, Callable[[SmallOrg], tuple[str, str]]]]] = [
    ("version.read", _version_read),
    ("investigation.read_live", _live_read),
    ("actor_brief.read", _brief_read),
]
READ_IDS: Final = [action for action, _ in AUDITED_READS]


def _entries(db: Session, action: str, target_id: str) -> list[AuditLog]:
    db.expire_all()
    stmt = select(AuditLog).where(AuditLog.action == action, AuditLog.target_id == target_id)
    return list(db.scalars(stmt.order_by(AuditLog.id)).all())


def _read(c: UserClient, route: str, times: int = 1) -> None:
    for _ in range(times):
        c.ok("get", route)


@pytest.mark.parametrize(("action", "target"), AUDITED_READS, ids=READ_IDS)
def test_refetching_a_page_audits_the_read_once(org, db, action, target):
    """Regression: every refetch of a Management page wrote another audit row for the same read."""
    route, target_id = target(org)

    _read(org.mgmt, route, READS)

    assert [e.actor_id for e in _entries(db, action, target_id)] == [org.mgmt.me["user"]["id"]]


@pytest.mark.parametrize(("action", "target"), AUDITED_READS, ids=READ_IDS)
def test_a_read_after_the_window_is_audited_again(org, db, action, target):
    route, target_id = target(org)
    _read(org.mgmt, route)
    [entry] = _entries(db, action, target_id)
    entry.created_at -= READ_AUDIT_WINDOW + timedelta(seconds=1)
    db.commit()

    _read(org.mgmt, route)

    assert len(_entries(db, action, target_id)) == 2


def test_each_reader_is_audited(org, db):
    route, target_id = _version_read(org)
    other = org.person("watch@other.test", [{"role": "management"}])

    _read(org.mgmt, route, READS)
    _read(other, route, READS)

    assert len({e.actor_id for e in _entries(db, "version.read", target_id)}) == 2
