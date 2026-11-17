"""A tombstone deletes the evidence's bytes only once it is committed (DEV.md quirk 16): it used
to delete them first, so a commit that then failed left live evidence without its bytes."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from bluemeld import storage
from bluemeld.boards.models import Evidence
from bluemeld.core.models import AuditLog
from bluemeld.storage import LocalStorage

from helpers import new_board
from small_org import SmallOrg


class CommitRefused(Exception):
    """What the failing commit raises."""


@pytest.fixture
def org(app, db):
    return SmallOrg(app, db)


@pytest.fixture
def failing_commits() -> Iterator[None]:
    """Every commit fails until the test ends."""

    def refuse(_session: Session) -> None:
        raise CommitRefused("the database went away")

    event.listen(Session, "before_commit", refuse)
    try:
        yield
    finally:
        event.remove(Session, "before_commit", refuse)


def _evidence(org: SmallOrg, db: Session) -> tuple[str, str, str]:
    """A board with one evidence item; its board id, the item's id and its storage key."""
    board = new_board(org.lead, org.ws_id, complete=False)
    ev = db.get(Evidence, board["evidence"]["id"])
    assert ev is not None and ev.storage_key
    return board["id"], ev.id, ev.storage_key


def _tombstone(org: SmallOrg, ev_id: str) -> Any:
    return org.lead.ok("post", f"/v1/evidence/{ev_id}/tombstone", json={"reason": "wrong host"})


def test_a_tombstone_whose_commit_fails_keeps_the_bytes(org, db, request):
    """Regression: tombstoning deleted the stored bytes before the commit, so when the commit
    failed the evidence stayed live but its download was gone (410)."""
    _, ev_id, key = _evidence(org, db)
    assert org.lead.me  # signed in before commits start failing
    request.getfixturevalue("failing_commits")

    with pytest.raises(CommitRefused):
        org.lead.post(f"/v1/evidence/{ev_id}/tombstone", json={"reason": "wrong host"})

    assert storage.get_storage().exists(key)


def test_a_tombstone_deletes_the_bytes_once_committed(org, db):
    _, ev_id, key = _evidence(org, db)

    assert _tombstone(org, ev_id)["tombstoned"] is True

    assert not storage.get_storage().exists(key)
    db.expire_all()
    [entry] = db.scalars(select(AuditLog).where(AuditLog.action == "evidence.tombstoned")).all()
    assert entry.detail["object_locked"] is False


def test_a_tombstone_whose_delete_fails_can_be_repeated_to_delete_the_bytes(org, db, monkeypatch):
    """The tombstone is committed before the bytes are deleted: when the delete fails, the evidence
    is tombstoned (never served) and its bytes stay; tombstoning it again deletes them."""
    _, ev_id, key = _evidence(org, db)
    store = storage.get_storage()
    assert isinstance(store, LocalStorage)

    def unreachable(_key: str) -> None:
        raise OSError("the store is not answering")

    monkeypatch.setattr(store, "delete", unreachable)
    with pytest.raises(OSError):
        org.lead.post(f"/v1/evidence/{ev_id}/tombstone", json={"reason": "wrong host"})
    assert org.lead.get(f"/v1/evidence/{ev_id}/download").status_code == 410
    assert store.exists(key)

    monkeypatch.undo()
    _tombstone(org, ev_id)

    assert not store.exists(key)
